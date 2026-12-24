// Qué enseña el Resumen, sin React: las partes de una cifra, cuánto cambiaron, qué columnas lleva el dibujo y a dónde
// se entra al tocar una. Los montos llegan sumados del núcleo; aquí solo se eligen, se ordenan y se comparan.
import { addDays, diffDays, monthKey, monthRange, periodKey, periodKeyEnd, periodKeyStart, previousRange, shiftMonth } from '../../../core';
import type { Clock, Field, GroupBy, IsoDate, PeriodRules, SummaryGroup, TxFilter } from '../../../core';
import { groupTxFilter, measureOf } from './series';
import { sameGroup, stateFilter, type Measure, type Step, type SummaryState, type TimeUnit } from './state';

export interface Span {
  from: IsoDate;
  to: IsoDate;
}

// ── Por dónde se ha entrado ──────────────────────────────────────────────────────────

/** El filtro con el camino dentro: lo que se está viendo de verdad. */
export function within(s: SummaryState, ctx: { fields: readonly Field[]; clock?: Clock }): TxFilter {
  return s.path.reduce((f, step) => groupTxFilter(f, step.groupBy, step.key, ctx), stateFilter(s));
}

/** Los movimientos que suman esa cifra y no otra: los de su lado. Lo que quedó y el conteo llevan los dos. */
export function sided(filter: TxFilter, measure: Measure): TxFilter {
  const kinds = measure === 'in' ? (['income'] as const) : measure === 'out' ? (['expense'] as const) : (['income', 'expense'] as const);
  const asked = filter.kinds;
  const both = kinds.filter((k) => asked === undefined || asked.length === 0 || asked.includes(k));
  return { ...filter, kinds: both.length === 0 ? [...kinds] : both };
}

type Dim = Pick<Field, 'id' | 'role' | 'active'>;
/** Dentro de una categoría importa quién; dentro de alguien, en qué. Lo que ya se eligió no se vuelve a repartir. */
export function nextGroup(fields: readonly Dim[], path: readonly Step[]): GroupBy | null {
  for (const role of ['category', 'contact'] as const) {
    const f = fields.find((x) => x.role === role && x.active);
    if (f === undefined) continue;
    const by: GroupBy = { by: 'field', fieldId: f.id };
    if (!path.some((p) => sameGroup(p.groupBy, by))) return by;
  }
  return null;
}

export function enter(s: SummaryState, by: GroupBy, key: string | null, fields: readonly Dim[]): Partial<SummaryState> {
  const path = [...s.path, { groupBy: by, key }];
  // De lo que quedó, se entra por el lado de esa parte: quien lo llama dice cuál (`measure`).
  return { path, groupBy: nextGroup(fields, path), split: null };
}
/** Volver a donde se estaba antes del paso `i`. */
export function back(s: SummaryState, i: number): Partial<SummaryState> {
  const step = s.path[i];
  return step === undefined ? {} : { path: s.path.slice(0, i), groupBy: step.groupBy, split: null };
}

// ── Las partes ───────────────────────────────────────────────────────────────────────

export interface Part {
  key: string | null;
  label: string;
  value: number;
  /** Lo mismo en el periodo anterior, hasta el mismo día. `null` si no hay con qué comparar. */
  prev: number | null;
  /** Está entre lo que más cambió: lleva su diferencia escrita. */
  moved: boolean;
  group: SummaryGroup;
}
/** Los que llevan su cambio escrito, y desde cuánto pesa: menos que eso no movió nada. */
const MOVERS = 3;
const WORTH = 0.02;

/** Los grupos de varias columnas, juntos: lo de cada uno en todo el periodo. */
export function gather(columns: ReadonlyArray<readonly SummaryGroup[]>): SummaryGroup[] {
  if (columns.length === 1) return [...columns[0]!];
  const all = new Map<string | null, SummaryGroup>();
  for (const g of columns.flat()) {
    const had = all.get(g.key);
    all.set(g.key, had === undefined ? g : { ...had, inMinor: had.inMinor + g.inMinor, outMinor: had.outMinor + g.outMinor, netMinor: had.netMinor + g.netMinor, count: had.count + g.count });
  }
  return [...all.values()];
}

/** De más a menos. Lo que hubo antes y ahora no, también: es parte de por qué bajó. */
export function partsOf(groups: readonly SummaryGroup[], prev: readonly SummaryGroup[] | null, measure: Measure): Part[] {
  const before = new Map((prev ?? []).map((g) => [g.key, g]));
  const list = [...groups, ...(prev ?? []).filter((p) => !groups.some((g) => g.key === p.key)).map((p) => ({ ...p, inMinor: 0, outMinor: 0, netMinor: 0, count: 0 }))];
  const parts = list
    .map((group) => ({ key: group.key, label: group.label, group, value: measureOf(group, measure), prev: prev === null ? null : before.has(group.key) ? measureOf(before.get(group.key)!, measure) : 0 }))
    .filter((p) => p.value !== 0 || (p.prev ?? 0) !== 0)
    .sort((a, b) => b.value - a.value || (b.prev ?? 0) - (a.prev ?? 0));
  const size = parts.reduce((n, p) => n + Math.max(Math.abs(p.value), Math.abs(p.prev ?? 0)), 0);
  const swing = (p: { value: number; prev: number | null }) => (p.prev === null ? 0 : Math.abs(p.value - p.prev));
  const top = [...parts].sort((a, b) => swing(b) - swing(a)).slice(0, MOVERS).filter((p) => swing(p) > 0 && swing(p) >= size * WORTH);
  return parts.map((p) => ({ ...p, moved: top.includes(p) }));
}

/** A quién se nombra cuando algo cambió: el que más empujó en ese sentido, si de verdad fue él. */
const MAINLY = 0.4;
export function mover(parts: readonly Part[], diff: number): Part | null {
  let best: Part | null = null;
  for (const p of parts) {
    const d = p.prev === null ? 0 : p.value - p.prev;
    if (d !== 0 && d > 0 === diff > 0 && (best === null || Math.abs(d) > Math.abs(best.value - best.prev!))) best = p;
  }
  return best !== null && Math.abs(best.value - best.prev!) >= Math.abs(diff) * MAINLY ? best : null;
}

// ── Las columnas ─────────────────────────────────────────────────────────────────────

export interface Window extends Span {
  unit: TimeUnit;
}
/** Con un periodo corto, cuántos se ven contando los de antes. Y los que caben sin apretarse. */
const HISTORY = 6;
const MOST = 14;

const isWhole = ({ from, to }: Span, rules?: PeriodRules): boolean => monthRange(monthKey(from, rules), rules).from === from && monthRange(monthKey(to, rules), rules).to === to;
const monthsIn = ({ from, to }: Span, rules?: PeriodRules): number => {
  const [a, b] = [monthKey(from, rules), monthKey(to, rules)];
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5)) - Number(a.slice(5)) + 1;
};

/**
 * Qué columnas lleva el dibujo: un mes se ve con los cinco de antes; un año, por meses; más, por trimestres o por años.
 * `unit`: si ya se pidió por qué paso. `today`: lo que no ha llegado no ocupa sitio.
 */
export function windowOf(range: Span, today: IsoDate, rules?: PeriodRules, unit?: TimeUnit): Window {
  const to = range.from <= today && today < range.to ? today : range.to;
  const months = monthsIn({ from: range.from, to }, rules);
  const days = diffDays(range.from, to) + 1;
  const whole = isWhole(range, rules);
  const step = unit ?? (whole && months <= MOST ? 'month' : days <= MOST ? 'day' : days <= 45 ? 'week' : months <= MOST ? 'month' : months <= MOST * 3 ? 'quarter' : 'year');
  // Con dos columnas no se ve un ritmo: las de antes entran detrás, apagadas.
  if (!whole || step !== 'month' || months >= HISTORY) return { unit: step, from: range.from, to };
  return { unit: step, from: monthRange(shiftMonth(monthKey(to, rules), 1 - HISTORY), rules).from, to };
}

/** Las fechas de una columna, sin salirse del dibujo. */
export function columnSpan(key: string, w: Window, rules?: PeriodRules): Span {
  const [a, b] = [periodKeyStart(key, w.unit, rules), periodKeyEnd(key, w.unit, rules)];
  return { from: a < w.from && w.unit !== 'month' ? w.from : a, to: b };
}
export const touches = (a: Span, b: Span): boolean => a.from <= b.to && b.from <= a.to;

/** El de al lado, igual de largo: de noviembre a octubre, de un trimestre al otro. */
export function stepRange(range: Span, way: -1 | 1, rules?: PeriodRules): Span {
  if (way === -1) return previousRange(range.from, range.to, rules)!;
  if (isWhole(range, rules)) {
    const n = monthsIn(range, rules);
    return { from: monthRange(shiftMonth(monthKey(range.from, rules), n), rules).from, to: monthRange(shiftMonth(monthKey(range.to, rules), n), rules).to };
  }
  const days = diffDays(range.from, range.to) + 1;
  return { from: addDays(range.from, days), to: addDays(range.to, days) };
}

export const keyOf = (date: IsoDate, unit: TimeUnit, rules?: PeriodRules): string => periodKey(date, unit, rules);
