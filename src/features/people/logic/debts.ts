// Lo que decide Deudas sin pintar nada: dónde cae cada una en la línea de meses, qué dice su camino y qué se paga después. Las
// fechas y las cifras llegan contadas de `debts.outlook`.
import type { DebtPlan, DebtSide, DebtStatus, Id, IsoDate, Minor } from '../../../core';
import type { TFunction } from '../../../i18n';
import { dayDiff, formatMonthName, formatPeriod, formatShortDate } from '../../../i18n/format';

// ── La línea de meses ────────────────────────────────────────────────────────────────

/** Lo de atrás solo sitúa: un año basta. Lo de delante, hasta ocho; más allá la barra sigue fuera. */
const BACK = 12;
const AHEAD = 96;
/** Sin última fecha, la línea enseña al menos esto. */
const LEAST = 6;

/** Los meses desde el año cero, con el día como fracción. */
const at = (iso: IsoDate): number => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1 + (Number(iso.slice(8, 10)) - 1) / 31;

export interface RoadScale {
  /** Dónde cae un día, de 0 a 1. */
  place(iso: IsoDate): number;
  today: number;
  ticks: Array<{ at: number; label: string }>;
}
/** La escala que comparten todas las barras. Cuatro o cinco marcas: meses si es corta, años si es larga. */
export function roadScale(plans: ReadonlyArray<Pick<DebtPlan, 'startDate' | 'end'>>, today: IsoDate): RoadScale {
  const now = at(today);
  const from = Math.max(Math.min(now, ...plans.map((p) => at(p.startDate))), now - BACK);
  const to = Math.min(Math.max(now + LEAST, ...plans.flatMap((p) => (p.end === null ? [] : [at(p.end)]))), now + AHEAD);
  const place = (n: number) => Math.min(Math.max((n - from) / (to - from), 0), 1);
  const every = [1, 2, 3, 6, 12, 24].find((n) => (to - from) / n <= 5) ?? 24;
  const ticks = [];
  for (let m = Math.ceil(from / every) * every; m <= to; m += every) {
    const [year, month] = [Math.floor(m / 12), (m % 12) + 1];
    ticks.push({ at: place(m), label: month === 1 || every >= 12 ? String(year) : formatMonthName(month).slice(0, 3) });
  }
  // «Hoy» manda: la marca que le cae encima se va, y la del borde derecho no cabe.
  return { place: (iso) => place(at(iso)), today: place(now), ticks: ticks.filter((x) => Math.abs(x.at - place(now)) > 0.1 && x.at < 0.93) };
}

// ── Lo que dice cada una ─────────────────────────────────────────────────────────────

/** «el 5 ene» si es ya; si falta, el mes. */
const zeroAt = (end: IsoDate, today: IsoDate, t: TFunction): string => (dayDiff(end, today) <= 45 ? t('debts.zero.on', { date: formatShortDate(end, today) }) : t('debts.zero.in', { month: formatPeriod(end, 'month') }));

/** Cuándo queda en cero o, si no se sabe, qué falta para saberlo. */
export function endText(p: DebtPlan, today: IsoDate, t: TFunction, money: (minor: Minor) => string): string {
  return p.end !== null ? zeroAt(p.end, today, t) : t(`debts.gap.${p.why!}`, { amount: money(p.shortMinor) });
}
/** Lo mismo poniendo más. Con interés, la fecha es la más tardía: bajando la deuda, baja él también. */
export function payoffText(p: DebtPlan, end: IsoDate, fewer: number, today: IsoDate, t: TFunction): string {
  const when = zeroAt(end, today, t);
  if (fewer === 0) return when;
  return t(p.interestMinor === 0 ? 'debts.more.fewer' : 'debts.more.fewerAtMost', { when, n: fewer });
}
/** «Cuota 7 de 28». Sin saber cuántas son, las que van. */
export function countText(p: Pick<DebtPlan, 'done' | 'total'>, t: TFunction): string {
  return p.total !== null ? t('debts.count', { n: Math.min(p.done + 1, p.total), total: p.total }) : t('debts.count.done', { n: p.done });
}
export function nextText(p: DebtPlan, today: IsoDate, t: TFunction, money: (minor: Minor) => string): string | null {
  if (p.late > 0) return t('debts.late', { n: p.late });
  return p.next === null ? null : p.next === today ? t('debts.next.today', { amount: money(p.quotaMinor) }) : t('debts.next', { amount: money(p.quotaMinor), date: formatShortDate(p.next, today) });
}

// ── Qué toca ─────────────────────────────────────────────────────────────────────────

export interface Coming {
  debtId: Id;
  contactId: Id | null;
  name: string;
  side: DebtSide;
  date: IsoDate;
  minor: Minor;
  late: boolean;
  /** Es una cuota: la cifra es la de una, no la deuda. */
  installment: boolean;
}
/** Lo próximo de cada una, por su día. Lo que no tiene fecha no está. */
export function comingOf(plans: readonly DebtPlan[], loose: readonly DebtStatus[], today: IsoDate): Coming[] {
  return [
    ...plans.flatMap((p): Coming[] => (p.next === null ? [] : [{ debtId: p.debtId, contactId: p.contactId, name: p.name, side: p.side, date: p.next, minor: Math.min(p.quotaMinor, p.balanceMinor), late: p.next < today, installment: true }])),
    ...loose.flatMap((d): Coming[] => (d.nextDueDate === null ? [] : [{ debtId: d.id, contactId: d.contactId, name: d.name, side: d.side, date: d.nextDueDate, minor: d.balanceMinor, late: d.nextDueDate < today, installment: false }])),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.minor - a.minor));
}

/** Qué se mira: un lado, y de él lo que va en cuotas o lo suelto. */
export type DebtView = 'plans' | 'loose' | null;
export const VIEWS = { plans: 'cuotas', loose: 'sueltas' } as const;
export const viewOf = (raw: string | null): DebtView => (raw === VIEWS.plans ? 'plans' : raw === VIEWS.loose ? 'loose' : null);
