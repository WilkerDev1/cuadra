// Posible duplicado: una sola regla para el aviso al anotar, la tabla de captura, importar, las señales e «Inicio».
//
// Son el mismo cobro o pago anotado dos veces si coinciden cuenta, sentido y monto, se llevan 3 días o menos y la
// descripción se parece. Y no se avisa si van en la misma tanda, si llevan números de referencia distintos, si es
// algo que se anota casi cada día o si la persona ya lo revisó.
//
// Aquí está el cálculo puro; las consultas, en services/duplicates.ts.
import { diffDays } from './dates';
import { signalKey } from './signals';
import { editDistance, normalizeSearch } from './text';
import type { Direction, Id, IsoDate, Minor } from './types';

/** Separación máxima en días. */
export const DUPLICATE_DAYS = 3;
/** Si la pareja se repite tantas veces no es un descuido: es una compra de casi cada día. */
export const DUPLICATE_ROUTINE_PAIRS = 3;
/** …contadas a esta distancia de la pareja, antes o después. */
export const DUPLICATE_ROUTINE_WINDOW_DAYS = 400;
/** Con fechas distintas, dos ventas del turno con el mismo total son casualidad si se anota algo así más a menudo que esto… */
export const DUPLICATE_ROUTINE_EVERY_DAYS = 12;
/** …y ya se ha visto las veces que hacen falta para decirlo. El mismo día se señala siempre. */
export const DUPLICATE_ROUTINE_MIN_TIMES = 5;

const numbersIn = (s: string): string => (s.match(/\d+/g) ?? []).join(' ');

/**
 * ¿Dos descripciones se parecen? Sin mayúsculas ni tildes: iguales, una dentro de la otra o con una o dos erratas. Si
 * las dos llevan números y no son los mismos, hablan de cosas distintas («Factura 1023» y «Factura 1024»).
 */
export function similarDescriptions(a: string, b: string): boolean {
  const x = normalizeSearch(a);
  const y = normalizeSearch(b);
  if (x === '' || y === '') return false;
  if (x === y) return true;
  const shorter = Math.min(x.length, y.length);
  const longer = Math.max(x.length, y.length);
  const tolerance = longer >= 8 ? 2 : longer >= 4 ? 1 : 0;
  const close =
    (shorter >= 4 && (x.includes(y) || y.includes(x))) || (tolerance > 0 && longer - shorter <= tolerance && editDistance(x, y) <= tolerance);
  if (!close) return false;
  const [nx, ny] = [numbersIn(x), numbersIn(y)];
  return nx === '' || ny === '' || nx === ny;
}

/** Lo que se compara, esté ya anotado o a medio escribir. */
export interface Charge {
  accountId: Id;
  direction: Direction;
  amountMinor: Minor;
  date: IsoDate;
  description: string;
  batchId: Id | null;
  /** Número de factura o de referencia, por campo, si el libro lo lleva. */
  references: Readonly<Record<Id, string>>;
}
export interface ChargeRow extends Charge {
  id: Id;
  seq: number;
  recordedAt: string;
}

/** Lo que tiene que ser idéntico. */
export const chargeGroup = (c: Pick<Charge, 'accountId' | 'direction' | 'amountMinor'>): string => `${c.accountId}|${c.direction}|${c.amountMinor}`;

/** Mismo grupo, cerca y con una descripción parecida: se llevan `days` días. null si no. */
function nearness(a: Charge, b: Charge): number | null {
  if (a.amountMinor <= 0 || chargeGroup(a) !== chargeGroup(b)) return null;
  const days = Math.abs(diffDays(a.date, b.date));
  return days <= DUPLICATE_DAYS && similarDescriptions(a.description, b.description) ? days : null;
}

/** ¿Llevan el mismo campo de referencia con números distintos? Entonces son dos facturas, por mucho que se parezcan. */
export const differentReference = (a: Pick<Charge, 'references'>, b: Pick<Charge, 'references'>): boolean =>
  Object.entries(a.references).some(([field, value]) => {
    const other = b.references[field];
    return other !== undefined && normalizeSearch(other) !== normalizeSearch(value);
  });

/** ¿Parecen el mismo, sin mirar aún si es costumbre? Días que se llevan, o null. */
export function duplicateDays(a: Charge, b: Charge): number | null {
  if (a.batchId !== null && a.batchId === b.batchId) return null; // quien llena una tabla ve las dos filas
  return differentReference(a, b) ? null : nearness(a, b);
}

/** Una vez que algo igual se repitió a pocos días. */
export interface Repeat {
  date: IsoDate;
  description: string;
}

const byDate = (a: ChargeRow, b: ChargeRow): number =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.recordedAt < b.recordedAt ? -1 : a.recordedAt > b.recordedAt ? 1 : a.id < b.id ? -1 : 1;

/** Filas de un mismo grupo → cada vez que una repite a otra, por el motivo que sea. Es lo que delata una costumbre. */
export function repeatsOf(sorted: readonly ChargeRow[]): Repeat[] {
  const out: Repeat[] = [];
  sorted.forEach((row, i) => {
    for (let j = i - 1; j >= 0; j -= 1) {
      if (diffDays(sorted[j]!.date, row.date) > DUPLICATE_DAYS) break;
      if (nearness(sorted[j]!, row) !== null) {
        out.push({ date: row.date, description: row.description });
        break;
      }
    }
  });
  return out;
}

/** ¿Se repite tanto que es una compra de casi cada día? `extra`: las que aún no están en `repeats`. */
export function isEveryday(repeats: readonly Repeat[], charge: Repeat, extra = 0): boolean {
  let times = extra;
  for (const r of repeats) {
    if (times >= DUPLICATE_ROUTINE_PAIRS) break;
    if (Math.abs(diffDays(r.date, charge.date)) <= DUPLICATE_ROUTINE_WINDOW_DAYS && similarDescriptions(r.description, charge.description)) times += 1;
  }
  return times >= DUPLICATE_ROUTINE_PAIRS;
}

/** ¿Algo que se anota cada pocos días, con el monto que sea? `count` veces entre la primera y la última fecha. */
export const isRoutine = (count: number, spanDays: number): boolean =>
  count >= DUPLICATE_ROUTINE_MIN_TIMES && spanDays / (count - 1) < DUPLICATE_ROUTINE_EVERY_DAYS;

export interface DuplicatePair<T extends ChargeRow = ChargeRow> {
  earlier: T;
  /** El que se anotó después, aunque lleve fecha anterior. */
  later: T;
  days: number;
}

/**
 * Parejas de posibles duplicados, cada fila con la más cercana anterior. `history`: filas de los mismos grupos con las
 * que juzgar la costumbre, si `rows` es solo un tramo.
 */
export function duplicatePairs<T extends ChargeRow>(rows: readonly T[], history: readonly ChargeRow[] = rows): DuplicatePair<T>[] {
  const split = <R extends ChargeRow>(all: readonly R[]) => {
    const groups = new Map<string, R[]>();
    for (const row of all) {
      const key = chargeGroup(row);
      const list = groups.get(key);
      if (list) list.push(row);
      else groups.set(key, [row]);
    }
    for (const list of groups.values()) list.sort(byDate);
    return groups;
  };
  const past = split(history);
  const out: DuplicatePair<T>[] = [];
  for (const [key, list] of split(rows)) {
    const pairs: DuplicatePair<T>[] = [];
    list.forEach((b, i) => {
      for (let j = i - 1; j >= 0; j -= 1) {
        const a = list[j]!;
        if (diffDays(a.date, b.date) > DUPLICATE_DAYS) break;
        const days = duplicateDays(a, b);
        if (days === null) continue;
        const inOrder = a.recordedAt <= b.recordedAt;
        pairs.push({ earlier: inOrder ? a : b, later: inOrder ? b : a, days });
        break;
      }
    });
    if (pairs.length === 0) continue;
    const repeats = repeatsOf(past.get(key) ?? []);
    out.push(...pairs.filter((p) => !isEveryday(repeats, p.later)));
  }
  return out;
}

/** La clave con la que se revisa una pareja, la misma en la lista de señales y en los avisos. */
export const duplicateKey = (later: Pick<ChargeRow, 'id' | 'amountMinor' | 'date'>, earlier: Pick<ChargeRow, 'id' | 'date'>): string =>
  signalKey('duplicate', later.id, earlier.id, later.amountMinor, later.date, earlier.date);
