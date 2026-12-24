// Presupuesto: cómo se lee cada categoría y qué movimientos hay detrás de su cifra.
import { monthRange, paceOf, type AgendaItem, type BudgetMonth, type BudgetProposal, type BudgetRow, type BudgetSide, type FieldOption, type Id, type PeriodRules, type ScheduleView, type TxFilter, type UnbudgetedRow } from '../../../core';

/** Qué parte del tope se fue y qué parte ya tiene dueño. */
export function shareOf(r: Pick<BudgetRow, 'amountMinor' | 'usedMinor' | 'committedMinor'>): { value: number; pending: number } {
  if (r.amountMinor <= 0) return { value: 0, pending: 0 };
  return { value: Math.max(0, r.usedMinor) / r.amountMinor, pending: Math.max(0, r.committedMinor) / r.amountMinor };
}

export const toneOf = (r: Pick<BudgetRow, 'state'>): 'ok' | 'warn' | 'over' => (r.state === 'over' ? 'over' : r.state === 'committed_over' || r.state === 'at_risk' ? 'warn' : 'ok');

/** Lo que más pide mirarse, primero: lo pasado, lo que no alcanza, lo que va justo. */
const RANK = ['over', 'committed_over', 'at_risk', 'behind', 'on_track', 'reached'];
export const byNeed = (rows: readonly BudgetRow[]): BudgetRow[] => [...rows].sort((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state) || shareOf(b).value - shareOf(a).value);

type Barred = Pick<BudgetRow, 'amountMinor' | 'usedMinor' | 'committedMinor' | 'evenMinor'> & Partial<Pick<BudgetRow, 'state'>>;
export interface BarPart {
  from: number;
  to: number;
  /** Lo gastado va lleno; lo que está por salir, rayado. */
  kind: 'used' | 'committed';
  over: boolean;
  /** Se adelantó: es lo gastado de más para el día que es, en una que no va a alcanzar. */
  ahead?: true;
}
export interface Bar {
  parts: BarPart[];
  /** Dónde cae el tope: 1 si no se pasa; menos, si la barra tiene que seguir. */
  cap: number;
  /** Hasta dónde llegaría hoy yendo justo. */
  even: number | null;
}
/**
 * La barra de una categoría, en partes de 0 a 1. Lo que se pasa del tope se ve pasado: la barra encoge para que quepa. Si no va
 * a alcanzar, lo que se adelantó al ritmo va aparte.
 */
export function barOf(r: Barred): Bar {
  if (r.amountMinor <= 0) return { parts: [], cap: 1, even: null };
  const used = Math.max(0, r.usedMinor);
  const sure = used + Math.max(0, r.committedMinor);
  const whole = Math.max(r.amountMinor, sure);
  const even = r.evenMinor === null ? null : Math.min(whole, Math.max(0, r.evenMinor));
  const late = r.state !== undefined && toneOf({ state: r.state }) === 'warn' && even !== null && even < r.amountMinor ? even : null;
  const cut = (from: number, to: number, kind: BarPart['kind']): BarPart[] => {
    const stops = [from, ...[late, r.amountMinor].filter((x) => x !== null && x > from && x < to), to] as number[];
    return stops.slice(1).flatMap((end, i) => {
      const start = stops[i]!;
      const over = start >= r.amountMinor;
      return end > start ? [{ from: start / whole, to: end / whole, kind, over, ...(late !== null && start >= late && !over ? { ahead: true as const } : {}) }] : [];
    });
  };
  return { parts: [...cut(0, used, 'used'), ...cut(used, sure, 'committed')], cap: r.amountMinor / whole, even: even === null ? null : even / whole };
}

/** Los días que se marcan bajo la barra del mes, además de hoy. */
const RULER = [1, 8, 15, 22];
/** Más cerca de hoy que esto, el número estorba. */
const NEAR_TODAY = 0.055;
/**
 * El mes como regla, bajo la barra: a qué altura del tope cae cada día yendo justo. Lo fijo cuenta desde el principio, así que
 * el día 1 no cae en cero. El último día es el tope.
 */
export function dayMarks(side: Pick<BudgetSide, 'amountMinor' | 'usedMinor' | 'committedMinor' | 'evenMinor'>, day: number | null, days: number): { day: number; at: number; today: boolean }[] {
  const { even, cap } = barOf(side);
  if (day === null || even === null) return [];
  if (day >= days) return [{ day, at: cap, today: true }];
  // De hoy al tope hay `days - day` días: con eso sale lo que vale cada uno.
  const each = (cap - even) / (days - day);
  const all = [...RULER, days].filter((d) => d !== day).map((d) => ({ day: d, at: even + (d - day) * each, today: false }));
  return [...all.filter((m) => m.at >= 0 && Math.abs(m.at - even) >= NEAR_TODAY), { day, at: even, today: true }].sort((a, b) => a.day - b.day);
}

/** Lo que le falta a una categoría para acabar el mes sin pasarse; 0, nada. */
export const shortOf = (r: Pick<BudgetRow, 'direction' | 'amountMinor' | 'usedMinor' | 'committedMinor' | 'projectedMinor'>): number =>
  r.direction === 'in' ? 0 : Math.max(0, Math.max(r.usedMinor + r.committedMinor, r.projectedMinor ?? 0) - r.amountMinor);

/** Lo que sale de una cuenta a futuro no se dice al centavo: tres cifras y lo demás en cero. «6,200», no «6,199.17». */
export function roughly(minor: number, minorDigits: number): number {
  const whole = Math.abs(minor) / 10 ** minorDigits;
  if (whole < 1) return minor;
  const unit = 10 ** (Math.max(0, Math.floor(Math.log10(whole)) - 2) + minorDigits);
  return Math.round(minor / unit) * unit;
}

/** Lo que se puede gastar al día: dos cifras y hacia abajo, para que quien se atenga a eso no se pase. «2,500», no «2,552.50». */
export function aDay(minor: number, minorDigits: number): number {
  const whole = minor / 10 ** minorDigits;
  if (whole < 1) return Math.max(0, minor);
  const unit = 10 ** (Math.max(0, Math.floor(Math.log10(whole)) - 1) + minorDigits);
  return Math.floor(minor / unit) * unit;
}

/** Los fijos que faltan por salir del mes en las categorías con tope, de más a menos. Lo anotado con fecha por venir ya es un movimiento. */
export function stillDue(items: readonly AgendaItem[], schedules: readonly Pick<ScheduleView, 'id' | 'values'>[], b: Pick<BudgetMonth, 'field' | 'out'>): AgendaItem[] {
  const field = b.field;
  if (field === null) return [];
  const capped = new Set(b.out.rows.map((r) => r.optionId));
  const values = new Map(schedules.map((s) => [s.id, s.values[field.id]]));
  return items
    .filter((i) => {
      const value = i.scheduleId === null ? undefined : values.get(i.scheduleId);
      return i.source === 'schedule' && i.kind === 'expense' && value?.type === 'list' && capped.has(value.optionId);
    })
    .sort((a, z) => z.amountMinor - a.amountMinor);
}

export interface Lender {
  row: BudgetRow;
  /** Lo que le sobraría a este paso. */
  spareMinor: number;
  /** Lo que puede poner de lo que falta. */
  giveMinor: number;
}
/** De dónde sacar lo que falta: las que acabarían con más de sobra, primero las que lo cubren enteras. `unit`: se pide en redondo. */
export function lenders(rows: readonly BudgetRow[], to: BudgetRow, unit: number, most = 3): Lender[] {
  const need = Math.ceil(shortOf(to) / unit) * unit;
  if (need === 0) return [];
  return rows
    .filter((r) => r.direction === 'out' && r.optionId !== to.optionId && r.active && r.state === 'on_track')
    .map((row) => ({ row, spareMinor: row.amountMinor - Math.max(row.usedMinor + row.committedMinor, row.projectedMinor ?? 0) }))
    .filter((l) => l.spareMinor >= unit)
    .map((l) => ({ ...l, giveMinor: Math.min(need, Math.floor(l.spareMinor / unit) * unit) }))
    .sort((a, b) => b.giveMinor - a.giveMinor || b.spareMinor - a.spareMinor)
    .slice(0, most);
}

/**
 * Los topes propuestos, dichos como si ya estuvieran puestos: las mismas filas y la misma cuenta que después de ponerlos.
 * `caps` es lo retocado. Sin ritmo: eso lo dice el mes cuando el tope existe.
 */
export function proposedRows(b: Pick<BudgetMonth, 'month' | 'out'>, items: BudgetProposal['items'], caps: Readonly<Record<Id, number>>): BudgetRow[] {
  const spent = new Map(b.out.unbudgeted.map((r) => [r.optionId, r]));
  return items.map(({ optionId, label, direction, amountMinor: proposed }) => {
    const r = spent.get(optionId);
    const amountMinor = caps[optionId] ?? proposed;
    const usedMinor = r?.usedMinor ?? 0;
    const committedMinor = r?.committedMinor ?? 0;
    const pace = paceOf({ direction, amountMinor, usedMinor, committedMinor, looseMinor: 0, looseCount: 0, dayOfMonth: null, daysInMonth: 30 });
    return { ...pace, optionId, label, direction, amountMinor, usedMinor, committedMinor, color: r?.color ?? null, active: true, fromMonth: b.month, remainingMinor: amountMinor - usedMinor - committedMinor };
  });
}

/** Las categorías de gasto que no salen en ninguna lista del mes: sin esto, solo se le pondría tope a lo ya gastado. */
export function untouched(options: readonly FieldOption[], shown: readonly { optionId: Id | null }[]): UnbudgetedRow[] {
  const has = new Set(shown.map((r) => r.optionId));
  return options
    .filter((o) => o.active && o.appliesTo !== 'in' && !has.has(o.id))
    .map((o) => ({ optionId: o.id, label: o.label, color: o.color, active: true, usedMinor: 0, committedMinor: 0 }));
}

/** Los movimientos que suman lo gastado: los del mes hasta hoy, que es lo que cuenta `usedMinor`. */
export function spentFilter(b: Pick<BudgetMonth, 'month' | 'today' | 'field'>, optionId: Id | null, rules: PeriodRules): TxFilter {
  const { from, to } = monthRange(b.month, rules);
  const upTo = from <= b.today && b.today < to ? b.today : to;
  return {
    period: { from, to: upTo },
    kinds: ['income', 'expense'],
    ...(b.field === null ? {} : { fields: [optionId === null ? { fieldId: b.field.id, op: 'empty' as const } : { fieldId: b.field.id, op: 'any_of' as const, optionIds: [optionId] }] }),
  };
}
