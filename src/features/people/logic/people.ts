// Lo que decide la zona Personas sin pintar nada: en qué grupo va cada quien, qué dice su fila, y los mensajes que se
// preparan para enviar. El dinero llega sumado del núcleo; aquí no se suma ni se resta.
import { addDays, lastDueDate, Money, nextOccurrence, type ContactBalance, type ContactStatementLine, type ContactSummary, type DebtLine, type DebtSide, type DebtStatus, type IsoDate, type Minor, type ScheduleRule, type SideBalance } from '../../../core';
import type { TFunction } from '../../../i18n';
import { dayDiff, formatRelativeDay, formatShortDate } from '../../../i18n/format';
import { dueText } from '../../../app/data/dueText';

export { dueText };

export type Standing = 'overdue' | 'pending' | 'clear';

export interface Position {
  side: DebtSide;
  /** Lo que falta de ese lado. */
  minor: Minor;
  overdue: boolean;
}

/** La cifra de una fila. Quien debe y a quien se le debe a la vez enseña primero lo que debe. */
export function positionOf(c: ContactBalance, side: DebtSide | null = null): Position | null {
  const of = (s: DebtSide): Position => (s === 'owed' ? { side: s, minor: c.owedMinor, overdue: c.owedOverdueMinor > 0 } : { side: s, minor: c.oweMinor, overdue: c.oweOverdueMinor > 0 });
  if (side !== null) return of(side).minor > 0 ? of(side) : null;
  return c.owedMinor > 0 ? of('owed') : c.oweMinor > 0 ? of('owe') : null;
}

export function standingOf(c: ContactBalance): Standing {
  if (c.owedOverdueMinor > 0 || c.oweOverdueMinor > 0) return 'overdue';
  return c.owedMinor > 0 || c.oweMinor > 0 ? 'pending' : 'clear';
}

/** Lo pagado de más, dicho: a favor de quien lo pagó. `amount` llega ya escrito. */
export const creditText = (side: DebtSide, amount: string, t: TFunction): string => t(side === 'owed' ? 'contacts.credit' : 'contacts.credit.mine', { amount });

/** Lo que una persona tiene a su favor y lo que tienes tú con ella. */
export const creditTexts = (c: ContactBalance, money: (minor: Minor) => string, t: TFunction): string[] => [
  ...(c.owedCreditMinor > 0 ? [creditText('owed', money(c.owedCreditMinor), t)] : []),
  ...(c.oweCreditMinor > 0 ? [creditText('owe', money(c.oweCreditMinor), t)] : []),
];

/** Bajo «Te deben» y «Debes»: cuánto de eso ya venció. */
export function overdueMeta(b: ContactBalance, money: (minor: Minor) => string, t: TFunction): { inMeta?: string; outMeta?: string } {
  return {
    ...(b.owedOverdueMinor > 0 ? { inMeta: t('contacts.overdue', { amount: money(b.owedOverdueMinor) }) } : {}),
    ...(b.oweOverdueMinor > 0 ? { outMeta: t('contacts.overdue', { amount: money(b.oweOverdueMinor) }) } : {}),
  };
}

/**
 * Cuánto hay en Personas: `blank`, nadie con cuenta ni con nada anotado (las fichas que trae la plantilla no cuentan);
 * `few`, tan pocos con algo pendiente que cada uno va en su pieza.
 */
export function crowdOf(everyone: readonly ContactSummary[], unnamed: ContactBalance, few: number): 'blank' | 'few' | 'many' {
  const loose = positionOf(unnamed) !== null;
  const open = everyone.filter((c) => positionOf(c) !== null).length;
  if (open === 0) return !loose && everyone.every((c) => c.movementCount === 0 && c.owedCreditMinor === 0 && c.oweCreditMinor === 0) ? 'blank' : 'many';
  return !loose && open <= few ? 'few' : 'many';
}

export interface PeopleGroup {
  id: Standing;
  items: ContactSummary[];
}

/** En el orden que trae el núcleo (vencido, monto, última vez), partido en grupos. Los vacíos no salen. */
export function groupPeople(items: readonly ContactSummary[]): PeopleGroup[] {
  return (['overdue', 'pending', 'clear'] as const).map((id) => ({ id, items: items.filter((c) => standingOf(c) === id) })).filter((g) => g.items.length > 0);
}

/** Lo mismo bajo un título que ya dice «Vence»: solo la fecha, y lo atrasado con sus días. */
export function dueCell(due: IsoDate | null, today: IsoDate, t: TFunction): string {
  if (due === null) return '';
  return due < today ? dueText(due, today, t)! : due === today ? t('ui.date.today') : formatShortDate(due, today);
}

/** Una línea de la cuenta. Lo que escribió la persona («Arroz y aceite») dice más que «Cargo». */
export function statementLabel(l: Pick<ContactStatementLine, 'what' | 'number' | 'note'>, t: TFunction): string {
  const label = t(`contacts.statement.${l.what}`, { number: l.number ?? '' }).trim();
  return l.note === '' ? label : l.what === 'charge' ? l.note : `${label} · ${l.note}`;
}

/** Una línea de una deuda: lo que se escribió y, si no, qué fue. */
export function debtLineLabel(l: Pick<DebtLine, 'kind' | 'note' | 'invoice' | 'movement'>, t: TFunction): string {
  if (l.invoice !== null) return t('invoices.numbered', { kind: t(`invoices.kind.${l.invoice.kind}`), number: l.invoice.number ?? '' });
  return l.note !== '' ? l.note : l.movement !== null && l.movement.description !== '' ? l.movement.description : t(`contacts.statement.${l.kind}`);
}

// ── Deudas ───────────────────────────────────────────────────────────────────────────

export type DebtGroupId = Standing | 'closed';
export function debtStanding(d: Pick<DebtStatus, 'settledAt' | 'balanceMinor' | 'overdueMinor'>): DebtGroupId {
  if (d.settledAt !== null) return 'closed';
  if (d.balanceMinor <= 0) return 'clear';
  return d.overdueMinor > 0 ? 'overdue' : 'pending';
}
/** Cuándo vence o cómo quedó: lo que dice su fila y su pieza. */
export function debtWhen(d: Pick<DebtStatus, 'side' | 'settledAt' | 'settledAs' | 'balanceMinor' | 'overdueMinor' | 'nextDueDate' | 'lastEntryDate'>, today: IsoDate, t: TFunction, money: (minor: Minor) => string): string {
  const standing = debtStanding(d);
  if (standing === 'closed') return t(`debts.as.${d.settledAs ?? 'paid'}`);
  if (standing === 'clear') return d.balanceMinor < 0 ? creditText(d.side, money(-d.balanceMinor), t) : t('debts.zero');
  return dueText(d.nextDueDate, today, t) ?? (d.lastEntryDate === null ? '' : t('contacts.last', { date: formatShortDate(d.lastEntryDate, today) }));
}
/** Con alguna línea que cuente. La que se abrió y se deshizo no se enseña. */
export const isRealDebt = (d: Pick<DebtStatus, 'chargedMinor' | 'paidMinor'>): boolean => d.chargedMinor > 0 || d.paidMinor > 0;

/** Lo vencido, lo pendiente, lo que ya está en cero y lo cerrado. Dentro, primero lo que vence antes. */
export function groupDebts(items: readonly DebtStatus[]): { id: DebtGroupId; items: DebtStatus[] }[] {
  const real = items.filter(isRealDebt);
  return (['overdue', 'pending', 'clear', 'closed'] as const).map((id) => ({ id, items: real.filter((d) => debtStanding(d) === id) })).filter((g) => g.items.length > 0);
}

export type PlanEvery = 'week' | 'fortnight' | 'month';
export const MAX_INSTALLMENTS = 120;
/** De cuánto sale cada cuota. Si no da exacto, la última es la que baja. */
export function installmentsOf(balanceMinor: Minor, count: number): { eachMinor: Minor; lastMinor: Minor } {
  const each = Money.allocate(balanceMinor, Array.from({ length: count }, () => 1))[0]!;
  return { eachMinor: each, lastMinor: Math.max(Money.sub(balanceMinor, Money.sum(Array.from({ length: count - 1 }, () => each))), 0) };
}
/** Cada cuándo, desde la primera fecha. «Quincena» es el 15 y el último día, como se cobra aquí. */
export function planRule(every: PlanEvery, startDate: IsoDate, count: number | null): ScheduleRule {
  const base = { every: 1, startDate, endDate: null, maxTimes: count, weekend: 'keep' as const };
  return every === 'fortnight' ? { ...base, freq: 'month', days: [15, 31] } : { ...base, freq: every, days: null };
}
/** La primera cuota que se propone: la que toca después de hoy. */
export const firstDate = (every: PlanEvery, today: IsoDate): IsoDate => nextOccurrence(planRule(every, today, null), addDays(today, 1))?.dueDate ?? today;
/** Cuándo cae la última. */
export const lastDate = (every: PlanEvery, startDate: IsoDate, count: number): IsoDate => lastDueDate(planRule(every, startDate, count)) ?? startDate;

// ── Escribirle ───────────────────────────────────────────────────────────────────────

/** El teléfono como lo pide wa.me: con el código del país y sin signos. null: le falta el código de área. */
export function whatsAppNumber(phone: string): string | null {
  const digits = phone.replace(/\D/g, '').replace(/^00/, '');
  if (digits.length === 10) return `1${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
}

/** Abre WhatsApp con el mensaje escrito. Quien lo envía es la persona. Sin número, se elige a quién dentro de WhatsApp. */
export function whatsAppUrl(phone: string, message: string): string {
  return `https://wa.me/${whatsAppNumber(phone) ?? ''}?text=${encodeURIComponent(message)}`;
}

/** Cuánto hace que se le recordó. null: nunca, o hace tanto que ya no importa. */
export function remindedText(at: string | undefined, today: IsoDate, t: TFunction): string | null {
  if (at === undefined) return null;
  const local = new Date(at);
  const iso = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
  const days = -dayDiff(iso, today);
  return days > 60 ? null : t('contacts.reminded', { n: Math.max(days, 0) });
}

// ── Límite ───────────────────────────────────────────────────────────────────────────

export type LimitState = { limitMinor: Minor; over: boolean } | null;
/** Lo de un lado en una sola cifra: lo que falta o, si no falta nada, lo pagado de más en negativo. */
export const netPending = (pendingMinor: Minor, creditMinor: Minor): Minor => (pendingMinor > 0 ? pendingMinor : Money.sub(0, creditMinor));
/** En cuánto queda si se cobra esto: no baja de cero. Al fiar depende de la libreta (`afterCharge`, en el núcleo). */
export const balanceAfter = (pendingMinor: Minor, minor: Minor): Minor => Money.sub(pendingMinor, Math.min(minor, pendingMinor));
/** Lo de un lado, dicho con lo que falta y, si además tiene algo pagado de más en otra libreta, con eso aparte. */
export function afterText(side: DebtSide, next: SideBalance, money: (minor: Minor) => string, t: TFunction): string {
  const credit = next.creditMinor > 0 ? creditText(side, money(next.creditMinor), t) : null;
  if (credit !== null && next.pendingMinor > 0) return t('contacts.after.apart', { amount: money(next.pendingMinor), credit });
  return t('contacts.after', { amount: credit ?? money(next.pendingMinor) });
}
/** Cuándo fue la última vez, como se dice: «Hoy», «Hace 3 días» y, pasado un mes, «12 oct». */
export function lastText(date: IsoDate | null, today: IsoDate): string | null {
  if (date === null) return null;
  const text = dayDiff(today, date) > 30 ? formatShortDate(date, today) : formatRelativeDay(date, today);
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

export function limitState(c: { creditLimitMinor: Minor | null; owedMinor: Minor }): LimitState {
  return c.creditLimitMinor === null ? null : { limitMinor: c.creditLimitMinor, over: c.owedMinor > c.creditLimitMinor };
}
