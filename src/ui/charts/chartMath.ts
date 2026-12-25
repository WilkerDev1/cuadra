// Geometría pura de las gráficas SVG hechas a mano. Los montos entran en unidad menor (enteros);
// las coordenadas son flotantes de pantalla, nunca dinero.
import type { IsoDate, Minor } from '../../core/types';

export interface Point {
  x: number;
  y: number;
}

/** Tope «bonito» ≥ v: 1, 2, 2.5 o 5 por potencia de 10. */
export function niceCeil(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.floor(Math.log10(v));
  const base = 10 ** exp;
  for (const m of [1, 2, 2.5, 5, 10]) if (m * base >= v) return m * base;
  return 10 * base;
}

export interface DayFlow {
  date: IsoDate;
  inMinor: Minor;
  outMinor: Minor;
}
export interface LadderDay extends DayFlow {
  net: Minor;
  /** Saldo al cierre del día. */
  balance: Minor;
}

/** Serie de la Escalera: flujo diario y saldo acumulado al cierre. */
export function ladderSeries(days: readonly DayFlow[], openingMinor: Minor): LadderDay[] {
  let balance = openingMinor;
  return days.map((d) => {
    const net = d.inMinor - d.outMinor;
    balance += net;
    return { ...d, net, balance };
  });
}

const r = (n: number) => Math.round(n * 100) / 100;

/** Línea escalonada step-after hasta `endX`. */
export function stepPath(points: readonly Point[], endX: number): string {
  if (points.length === 0) return '';
  let d = '';
  points.forEach((p, i) => {
    if (i === 0) d += `M${r(p.x)} ${r(p.y)}`;
    else d += `H${r(p.x)}V${r(p.y)}`;
  });
  return `${d}H${r(endX)}`;
}

export function linePath(points: readonly Point[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${r(p.x)} ${r(p.y)}`).join('');
}

/** Valores → puntos en una caja de w×h con margen vertical `pad`. */
export function sparkPoints(values: readonly number[], w: number, h: number, pad = 2): Point[] {
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  return values.map((v, i) => ({ x: r(i * step), y: r(h - pad - ((v - min) / span) * (h - pad * 2)) }));
}

/**
 * Un saldo en una caja de 100×100, con el cero siempre dentro. `at`: dónde cae cada punto a lo ancho, de 0 a 1.
 * `area` baja hasta el cero, que solo está al pie si nada queda por debajo.
 */
export function trendShape(points: ReadonlyArray<{ at: number; minor: Minor }>, step: boolean): { line: string; area: string; dots: Point[] } {
  if (points.length === 0) return { line: '', area: '', dots: [] };
  const top = Math.max(0, ...points.map((p) => p.minor));
  const bottom = Math.min(0, ...points.map((p) => p.minor));
  const y = (minor: number) => r(((top - minor) / (top - bottom || 1)) * 100);
  const dots = points.map((p) => ({ x: r(p.at * 100), y: y(p.minor) }));
  const line = step ? stepPath(dots, 100) : linePath(dots);
  return { line, area: `${line}V${y(0)}H${dots[0]!.x}Z`, dots };
}

export interface BalanceScale {
  /** Lo que marca el borde de arriba y el de abajo. El cero siempre está dentro: cuánto falta para quedarse sin nada. */
  top: Minor;
  bottom: Minor;
  y(minor: Minor): number;
}

/** Escala de un saldo que puede bajar de cero, en `height` px con margen arriba y abajo. */
export function balanceScale(values: readonly Minor[], height: number, pad = 8): BalanceScale {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const top = max === 0 ? 0 : niceCeil(max);
  const bottom = min === 0 ? 0 : -niceCeil(-min);
  const span = top - bottom || 1;
  return { top, bottom, y: (minor) => r(pad + ((top - minor) / span) * (height - pad * 2)) };
}

/** Los días en los que el saldo cambia, con el primero, el último y los que se pidan: lo que cuenta la tabla. */
export function turningPoints<T extends { date: IsoDate; balanceMinor: Minor }>(points: readonly T[], keep: readonly IsoDate[] = []): T[] {
  return points.filter((p, i) => i === 0 || i === points.length - 1 || p.balanceMinor !== points[i - 1]!.balanceMinor || keep.includes(p.date));
}

/** Las marcas que caben sin pisarse: manda la que más pesa. En el orden en que se leen. */
export function spreadMarks<T extends { x: number; weight: number }>(marks: readonly T[], gap: number, max: number): T[] {
  const kept: T[] = [];
  for (const m of [...marks].sort((a, b) => b.weight - a.weight)) if (kept.length < max && kept.every((k) => Math.abs(k.x - m.x) >= gap)) kept.push(m);
  return kept.sort((a, b) => a.x - b.x);
}

// ── Cintas: lo que va de una columna a su renglón ───────────────────────────────────────

/** Una franja entre dos orillas, con la misma suavidad en las dos: de `x1` a `x2`, centro y grueso en cada una. */
export function ribbonPath(x1: number, y1: number, h1: number, x2: number, y2: number, h2: number): string {
  const m = (x1 + x2) / 2;
  const [a, b, c, d] = [y1 - h1 / 2, y1 + h1 / 2, y2 - h2 / 2, y2 + h2 / 2].map((n) => Math.round(n * 10) / 10);
  return `M${x1} ${a}C${m} ${a} ${m} ${c} ${x2} ${c}L${x2} ${d}C${m} ${d} ${m} ${b} ${x1} ${b}Z`;
}

/** Dónde va cada renglón para quedar lo más cerca posible de lo suyo sin pisar a otro ni salirse. `wanted`: de arriba abajo. Devuelve centros. */
export function settleRows(wanted: readonly number[], row: number, height: number): number[] {
  const out: number[] = [];
  wanted.forEach((y, i) => out.push(Math.max(y, i === 0 ? row / 2 : out[i - 1]! + row)));
  let floor = height - row / 2;
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i]! <= floor) break;
    out[i] = floor;
    floor -= row;
  }
  return out;
}

/** El grueso con que llega cada cinta a su renglón: el suyo, sin tocar la de al lado. */
export function landing(centers: readonly number[], thick: readonly number[], height: number, gap = 4): number[] {
  return centers.map((c, i) => {
    const up = i === 0 ? c : (c - centers[i - 1]!) / 2 - gap / 2;
    const down = i === centers.length - 1 ? height - c : (centers[i + 1]! - c) / 2 - gap / 2;
    return Math.max(2, Math.min(thick[i]!, up * 2, down * 2));
  });
}
