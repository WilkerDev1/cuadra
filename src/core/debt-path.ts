// El camino a cero de una deuda con cuotas (ARCHITECTURE.md 3.14): por cuál vas, cuándo cae la última y qué pasa si pones más.
// Puro; lo trae `debts.outlook`. Lo que no se sabe no se inventa: sin base para la fecha final, `end` es null y `why` dice qué falta.
import { Money } from './money';
import { middle } from './people';
import type { DebtSide, Id, IsoDate, Minor } from './types';

/** El interés de cada cuota sale de las últimas que se pagaron. */
const BASIS = 3;
/** Más allá, una fecha no dice nada. */
export const MAX_STEPS = 600;

/** Una cuota ya pagada. `principalMinor`: lo que bajó la deuda; el resto fueron intereses. */
export interface PaidInstallment {
  date: IsoDate;
  totalMinor: Minor;
  principalMinor: Minor;
}
export interface PlanInput {
  debtId: Id;
  name: string;
  side: DebtSide;
  contactId: Id | null;
  /** Los fijos que la pagan y siguen vivos. */
  schedules: ReadonlyArray<{ id: Id; amountMinor: Minor; paused: boolean }>;
  chargedMinor: Minor;
  paidMinor: Minor;
  balanceMinor: Minor;
  startDate: IsoDate;
  /** Las que se pagaron con su cuota, de la más vieja a la más nueva. */
  installments: readonly PaidInstallment[];
  /** Las fechas sin pagar en orden, las atrasadas primero. Hasta `MAX_STEPS` + 1. */
  dates: readonly IsoDate[];
  /** Las fechas se acaban solas (un número de cuotas o un día final). */
  finite: boolean;
}

/** `unpaid`: sin ninguna cuota pagada no se sabe cuánto baja cada una. `short`: las que quedan no alcanzan. `interest`: la cuota no llega a bajarla. */
export type PlanGap = 'paused' | 'several' | 'unpaid' | 'short' | 'interest' | 'far';

export interface DebtPlan extends Pick<PlanInput, 'debtId' | 'name' | 'side' | 'contactId' | 'chargedMinor' | 'paidMinor' | 'balanceMinor' | 'startDate'> {
  scheduleId: Id;
  /** Lo que se paga cada vez. */
  quotaMinor: Minor;
  /** De eso, lo que se va en intereses. null: no se sabe. */
  interestMinor: Minor | null;
  /** Cuántas van pagadas y cuántas serán en total. */
  done: number;
  total: number | null;
  /** La que toca: si ya pasó su fecha, la atrasada más vieja. */
  next: IsoDate | null;
  /** Cuántas ya debían estar pagadas. */
  late: number;
  /** El día en que queda en cero. */
  end: IsoDate | null;
  why: PlanGap | null;
  /** Con `short`: lo que faltaría al menos después de la última. */
  shortMinor: Minor;
  /** Las que faltan hasta el cero, una por fecha. Vacío si no se sabe. */
  ahead: readonly IsoDate[];
}

const steps = (balance: Minor, each: Minor): number => Math.ceil(balance / each);

export function debtPlan(d: PlanInput, today: IsoDate): DebtPlan {
  const [schedule] = d.schedules;
  const quota = schedule!.amountMinor;
  const left = d.dates.length;
  // El que baja al avanzar el préstamo: con el de en medio de las últimas, la fecha puede adelantarse pero no se queda corta.
  const interest = d.installments.length === 0 ? null : middle(d.installments.slice(-BASIS).map((p) => Money.sub(p.totalMinor, p.principalMinor)));
  const out = (count: number, known: Minor | null, why: PlanGap | null, shortMinor: Minor = 0): DebtPlan => {
    const ahead = d.dates.slice(0, count);
    const last = ahead.at(-1);
    return {
      debtId: d.debtId, name: d.name, side: d.side, contactId: d.contactId, scheduleId: schedule!.id,
      chargedMinor: d.chargedMinor, paidMinor: d.paidMinor, balanceMinor: d.balanceMinor, startDate: d.startDate,
      quotaMinor: quota, interestMinor: known, done: d.installments.length, total: why === null ? d.installments.length + count : null,
      next: d.dates[0] ?? null, late: d.dates.filter((x) => x < today).length,
      end: last === undefined ? null : last < today ? today : last, why, shortMinor, ahead,
    };
  };
  // Con la lista cortada no se sabe cuántas quedan: ni «no alcanza» ni «acaba con la última acordada».
  const finite = d.finite && left <= MAX_STEPS;
  if (d.schedules.length > 1) return out(0, interest, 'several');
  if (schedule!.paused) return out(0, interest, 'paused');
  // Como mucho 601 cuotas de las que caben: el producto es exacto.
  const reach = left * quota - d.balanceMinor;
  if (finite && reach < 0) return out(0, interest, 'short', -reach);
  if (interest === null) {
    if (!finite) return out(0, null, 'unpaid');
    // Si las cuotas suman la deuda, no llevan interés; si suman más, la última es la que se acordó.
    return reach < quota ? out(steps(d.balanceMinor, quota), 0, null) : out(left, null, null);
  }
  const each = Money.sub(quota, interest);
  if (each <= 0) return finite ? out(left, null, null) : out(0, interest, 'interest');
  const need = steps(d.balanceMinor, each);
  if (need <= left && need <= MAX_STEPS) return out(need, interest, null);
  // Al ritmo de ahora no daría, pero las acordadas sí la cubren: manda lo acordado.
  return finite ? out(left, null, null) : out(0, interest, 'far');
}

export interface Payoff {
  end: IsoDate;
  /** Cuántas cuotas quedan y cuántas se ahorran. */
  left: number;
  fewer: number;
}
/**
 * Poniendo `extraMinor` más en cada cuota. Todo lo de más baja la deuda, y el interés se deja como está aunque bajaría con
 * ella: la fecha puede ser antes, nunca después. null si no se sabe cuánto baja cada cuota.
 */
export function payoffWith(p: DebtPlan, extraMinor: Minor, today: IsoDate): Payoff | null {
  if (p.interestMinor === null || p.ahead.length === 0) return null;
  const left = steps(p.balanceMinor, Money.add(Money.sub(p.quotaMinor, p.interestMinor), extraMinor));
  const date = p.ahead[left - 1]!;
  return { end: date < today ? today : date, left, fewer: p.ahead.length - left };
}

/** De cuánto en cuánto se prueba y hasta dónde: pasos redondos, hasta otra cuota entera. null si más no cambia nada. */
export function extraScale(p: DebtPlan): { stepMinor: Minor; maxMinor: Minor } | null {
  if (p.interestMinor === null || p.ahead.length < 2) return null;
  const most = Math.min(p.quotaMinor, Money.sub(p.balanceMinor, Money.sub(p.quotaMinor, p.interestMinor)));
  const raw = most / 20;
  const ten = 10 ** Math.floor(Math.log10(Math.max(raw, 100)));
  const stepMinor = [1, 2, 5, 10].map((n) => n * ten).find((n) => n >= raw)!;
  return { stepMinor, maxMinor: Math.ceil(most / stepMinor) * stepMinor };
}

export interface DebtSideOutlook {
  /** Lo que falta, y de eso lo que va en cuotas, lo suelto y lo vencido. */
  pendingMinor: Minor;
  plannedMinor: Minor;
  looseMinor: Minor;
  overdueMinor: Minor;
  /** Cuándo cae la última cuota de todas. null si de alguna no se sabe, o no hay. */
  until: IsoDate | null;
  /** De todas, también las cerradas: lo que eran, lo abonado y lo que queda. */
  chargedMinor: Minor;
  paidMinor: Minor;
}
export interface DebtOutlook {
  date: IsoDate;
  /** Las que van en cuotas, por lo que toca antes. */
  plans: DebtPlan[];
  owe: DebtSideOutlook;
  owed: DebtSideOutlook;
}

export function debtOutlook(
  debts: ReadonlyArray<{ id: Id; side: DebtSide; open: boolean; chargedMinor: Minor; paidMinor: Minor; balanceMinor: Minor; overdueMinor: Minor }>,
  plans: readonly DebtPlan[],
  today: IsoDate,
): DebtOutlook {
  const planned = new Set(plans.map((p) => p.debtId));
  const of = (side: DebtSide): DebtSideOutlook => {
    const own = debts.filter((d) => d.side === side);
    const open = own.filter((d) => d.open && d.balanceMinor > 0);
    const left = (list: typeof own): Minor => Money.sum(list.map((d) => d.balanceMinor));
    const ends = plans.filter((p) => p.side === side).map((p) => p.end);
    return {
      pendingMinor: left(open), plannedMinor: left(open.filter((d) => planned.has(d.id))), looseMinor: left(open.filter((d) => !planned.has(d.id))),
      overdueMinor: Money.sum(open.map((d) => d.overdueMinor)),
      until: ends.length === 0 || ends.includes(null) ? null : (ends as IsoDate[]).reduce((a, b) => (a > b ? a : b)),
      chargedMinor: Money.sum(own.map((d) => d.chargedMinor)), paidMinor: Money.sum(own.map((d) => d.paidMinor)),
    };
  };
  const first = (p: DebtPlan): string => p.next ?? '9999';
  return { date: today, plans: [...plans].sort((a, b) => (first(a) < first(b) ? -1 : first(a) > first(b) ? 1 : 0)), owe: of('owe'), owed: of('owed') };
}
