// Señales (docs/PLAN-0.2.md §3): reglas explicables sobre lo ya anotado. Una señal no acusa: dice qué pasó y con
// qué datos, y la persona decide. Más vale callar una duda que llenar la lista de ruido, así que cada umbral deja
// fuera lo cotidiano. Aquí están los umbrales y el cálculo puro; las consultas, en services/signals.ts.
import type { Id, IsoDate, Minor, Signal, SignalRule } from './types';

// ── Umbrales ─────────────────────────────────────────────────────────────────────────

/** Anotado con este retraso. Quien pasa el mes entero a fin de mes, o en la primera quincena del siguiente, no llega. */
export const BACKDATED_DAYS = 45;
/** Tres meses: el periodo ya se habrá informado o declarado. */
export const BACKDATED_HIGH_DAYS = 90;
/** Al estrenar un espacio o una cuenta se pasa lo de antes: durante estos días no se señala. */
export const SETUP_DAYS = 30;

/** Corregir un monto el mismo día es arreglar un error al teclear. */
export const LOWERED_AFTER_HOURS = 24;
/** Una rebaja menor que esta parte del monto es un redondeo o un descuento. */
export const LOWERED_MIN_SHARE = 0.05;

/** Anular en la misma semana es corregir; después, el movimiento ya se contó en algún sitio. */
export const LATE_VOID_DAYS = 7;

/** Tras un arqueo, anotar algo de los días de antes es normal: el recibo que faltaba. De más atrás, no. */
export const COUNT_GRACE_DAYS = 3;

/** Con menos movimientos, una categoría no tiene «lo habitual». */
export const UNUSUAL_MIN_SAMPLES = 12;
/**
 * Desviaciones robustas por encima de la mediana. Se miden en proporción (sobre el logaritmo del monto): en una
 * misma categoría conviven el bombillo y la reparación grande, y contadas en pesos todas las grandes serían raras.
 */
export const UNUSUAL_DEVIATIONS = 4;
/** Suelo de la desviación, en proporción: en cuotas casi fijas la MAD es cero y cualquier cambio parecería raro. */
export const UNUSUAL_MIN_DEVIATION = 0.25;
/** Y nunca menos de este múltiplo de la mediana. */
export const UNUSUAL_MIN_TIMES = 4;
/** Con tantas veces la mediana, lo más probable es un cero de más. */
export const UNUSUAL_HIGH_TIMES = 10;
/**
 * Si en la categoría hay al menos estos otros movimientos de la mitad de su monto o más, ese tamaño ya es conocido:
 * las etapas de una obra, los viajes de trabajo.
 */
export const UNUSUAL_FAMILIAR_OTHERS = 2;
export const UNUSUAL_FAMILIAR_SHARE = 0.5;

/** Mismo monto, cuenta y descripción con esta separación en días. El mismo margen que el aviso al anotar. */
export const DUPLICATE_DAYS = 3;
/** Si la pareja se repite tantas veces no es un descuido: es una compra de casi cada día. */
export const DUPLICATE_ROUTINE_PAIRS = 3;
/** Con fechas distintas, dos ventas del turno con el mismo total son casualidad si se anota algo así más a menudo que esto… */
export const DUPLICATE_ROUTINE_EVERY_DAYS = 12;
/** …y ya se ha visto las veces que hacen falta para decirlo. El mismo día se señala siempre. */
export const DUPLICATE_ROUTINE_MIN_TIMES = 5;

/** Diferencia de arqueo que se deja pasar, como parte de lo esperado: monedas y vueltas. */
export const COUNT_TOLERANCE_SHARE = 0.005;

/** 1/Φ⁻¹(3/4): convierte la MAD en una desviación típica comparable. */
const MAD_TO_SIGMA = 1.4826;

// ── Clave ────────────────────────────────────────────────────────────────────────────

/**
 * regla:sujeto:valores. Lleva los valores que dispararon la señal: si cambian, es otra señal y la revisión vieja
 * no la tapa. Al importar un espacio, el respaldo cambia los ids que haya entre los dos puntos.
 */
export const signalKey = (rule: SignalRule, subject: Id, ...values: Array<string | number>): string => [rule, subject, ...values].join(':');

const RULES: ReadonlySet<string> = new Set<SignalRule>([
  'backdated', 'lowered', 'late_void', 'changed_after_count', 'unusual_amount', 'duplicate', 'count_difference',
]);

/** Regla y sujeto de una clave, o null si no lo es. El sujeto es un arqueo en count_difference; si no, un movimiento. */
export function parseSignalKey(key: string): { rule: SignalRule; subject: Id } | null {
  const [rule = '', subject = ''] = key.split(':');
  return RULES.has(rule) && subject !== '' ? { rule: rule as SignalRule, subject } : null;
}

// ── Cálculo ──────────────────────────────────────────────────────────────────────────

const middle = (sorted: readonly number[]): number => {
  const half = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
};

/** Mediana de unos montos y límite de lo habitual, o null si hay pocas muestras para hablar de costumbre. */
export function usualRange(amounts: readonly Minor[]): { median: number; limit: number; samples: number } | null {
  if (amounts.length < UNUSUAL_MIN_SAMPLES) return null;
  const sorted = [...amounts].sort((a, b) => a - b);
  const median = middle(sorted);
  const mad = middle(sorted.map((a) => Math.abs(Math.log(a / median))).sort((a, b) => a - b));
  const deviation = Math.max(mad * MAD_TO_SIGMA, UNUSUAL_MIN_DEVIATION);
  return { median, limit: median * Math.max(Math.exp(UNUSUAL_DEVIATIONS * deviation), UNUSUAL_MIN_TIMES), samples: amounts.length };
}

/** Montos (mayores que cero) de una categoría que se salen de lo habitual y no tienen otros de su tamaño. */
export function unusualAmounts(amounts: readonly Minor[]): { median: number; samples: number; unusual: Set<Minor> } | null {
  const range = usualRange(amounts);
  if (range === null) return null;
  // Contándose a sí mismo: basta mirar el que ocupa ese puesto por arriba.
  const known = [...amounts].sort((a, b) => b - a)[UNUSUAL_FAMILIAR_OTHERS]!;
  const familiar = (a: Minor) => known >= a * UNUSUAL_FAMILIAR_SHARE;
  const above = new Set(amounts.filter((a) => a > range.limit));
  return { median: range.median, samples: range.samples, unusual: new Set([...above].filter((a) => !familiar(a))) };
}

/** ¿Algo que se anota cada pocos días? `count` veces entre la primera y la última fecha. */
export const isRoutine = (count: number, spanDays: number): boolean =>
  count >= DUPLICATE_ROUTINE_MIN_TIMES && spanDays / (count - 1) < DUPLICATE_ROUTINE_EVERY_DAYS;

export interface DuplicateRow {
  id: Id;
  date: IsoDate;
  recordedAt: string;
  batchId: Id | null;
  /** Lo que tiene que coincidir: cuenta, sentido, monto y descripción normalizada. */
  group: string;
  /** Número de factura o de referencia, si el libro lo lleva. */
  reference: string | null;
}

/**
 * Parejas de posibles duplicados (`later` es la que se anotó después). No cuentan las del mismo lote (quien llena
 * una tabla ve las dos filas), las que llevan referencias distintas ni las compras de rutina.
 */
export function duplicatePairs<T extends DuplicateRow>(rows: readonly T[], daysBetween: (a: IsoDate, b: IsoDate) => number): Array<{ earlier: T; later: T; days: number }> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const list = groups.get(row.group);
    if (list) list.push(row);
    else groups.set(row.group, [row]);
  }
  const out: Array<{ earlier: T; later: T; days: number }> = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.recordedAt < b.recordedAt ? -1 : a.recordedAt > b.recordedAt ? 1 : a.id < b.id ? -1 : 1));
    const pairs: typeof out = [];
    let near = 0;
    for (let i = 1; i < list.length; i++) {
      const [a, b] = [list[i - 1]!, list[i]!];
      const days = daysBetween(a.date, b.date);
      if (days > DUPLICATE_DAYS) continue;
      near += 1;
      if (a.batchId !== null && a.batchId === b.batchId) continue;
      if (a.reference !== null && b.reference !== null && a.reference !== b.reference) continue;
      const inOrder = a.recordedAt <= b.recordedAt;
      pairs.push({ earlier: inOrder ? a : b, later: inOrder ? b : a, days });
    }
    if (near < DUPLICATE_ROUTINE_PAIRS) out.push(...pairs);
  }
  return out;
}

/**
 * Una acción sobre un lote entero es una sola cosa que mirar. Deja la primera señal de cada grupo, con cuántas
 * representa en facts.batchCount.
 */
export function onePerBatch<T extends { signal: Signal; group: string | null }>(found: readonly T[]): Signal[] {
  const first = new Map<string, Signal>();
  const out: Signal[] = [];
  for (const { signal, group } of found) {
    const seen = group === null ? undefined : first.get(group);
    if (seen !== undefined) {
      seen.facts['batchCount'] = Number(seen.facts['batchCount'] ?? 1) + 1;
      continue;
    }
    if (group !== null) first.set(group, signal);
    out.push(signal);
  }
  return out;
}
