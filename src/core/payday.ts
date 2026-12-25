// «Hasta que cobres» (docs/PLAN-0.2.md §9.4): lo que queda para gastar hasta el próximo ingreso fijo. Módulo puro; es la
// misma cuenta que enseña «Repartir» cuando el sueldo acaba de llegar.
//
// - Dinero de gastar es el disponible de las cuentas de diario: ni la tarjeta (es deuda), ni el ahorro, ni un san.
// - Se resta lo que sale ANTES del día de cobro, con lo atrasado. Lo del mismo día ya se paga con lo que entra.
// - Lo que está por entrar no se suma: ni una deuda que me pagarán ni un sueldo que ya tocaba y nadie ha anotado.
// - Sin un ingreso fijo no hay fecha, y sin fecha no hay cifra: se enseña el saldo.
import { diffDays } from './dates';
import { Money } from './money';
import type { AccountType, AgendaItem, Id, IsoDate, Minor } from './types';

export interface PaydayAccount {
  id: Id;
  type: AccountType;
  /** null en una tarjeta. */
  availableMinor: Minor | null;
  /** Guarda dinero que no está a mano (un san). */
  apart?: boolean;
}
export type PaydayItem = Pick<AgendaItem, 'key' | 'date' | 'kind' | 'amountMinor' | 'amountIsEstimate' | 'description' | 'accountId' | 'toAccountId' | 'scheduleId'> & {
  source: AgendaItem['source'];
  reason: string | null;
};

export interface Payday<T extends PaydayItem = PaydayItem> {
  /** El próximo ingreso fijo. null: no hay ninguno anotado. */
  next: T | null;
  /** Ingresos fijos que ya tocaban y siguen sin anotar. No están contados. */
  waiting: T[];
  /** Hasta cuándo se cuenta lo que sale: el día de cobro o, sin él, el que se pidió. null: ninguno de los dos. */
  until: IsoDate | null;
  /** Días que hay que cubrir: hoy cuenta, el de cobro no. */
  days: number | null;
  /** Lo que hay hoy para gastar. */
  availableMinor: Minor;
  /** Lo que sale antes de cobrar. */
  outs: T[];
  outMinor: Minor;
  /** Lo que queda. Negativo: no alcanza. */
  leftMinor: Minor | null;
  /** Hacia abajo: gastarlo todos los días nunca pasa de lo que queda. */
  perDayMinor: Minor | null;
  /** Algo de lo que sale es una estimación. */
  approximate: boolean;
}

export const isSpendable = (a: Pick<PaydayAccount, 'type' | 'apart'>): boolean => a.type !== 'card' && a.type !== 'savings' && a.apart !== true;

/**
 * Si esa línea de la agenda saca dinero de las cuentas de gastar (`pool`). Pagar la tarjeta, pasar a ahorros o aportar a
 * un san sale; lo que se carga a la tarjeta no, hasta que se paga; lo que se mueve entre cuentas de gastar, tampoco.
 */
export function leavesSpendable(i: Pick<PaydayItem, 'kind' | 'accountId' | 'toAccountId'>, pool: ReadonlySet<Id>): boolean {
  // Sin cuenta decidida (una deuda, el pago de la tarjeta), saldrá de una de estas.
  const fromPool = i.kind !== 'income' && (i.accountId === null || pool.has(i.accountId));
  return fromPool && !(i.kind === 'transfer' && i.toAccountId !== null && pool.has(i.toAccountId));
}

/** `otherwise`: hasta cuándo mirar lo que sale si no hay ningún ingreso fijo por delante. */
export function untilPayday<T extends PaydayItem>(input: { today: IsoDate; accounts: readonly PaydayAccount[]; agenda: readonly T[]; otherwise?: IsoDate }): Payday<T> {
  const { today } = input;
  const pool = new Set(input.accounts.filter(isSpendable).map((a) => a.id));
  const availableMinor = Money.sum(input.accounts.filter(isSpendable).map((a) => a.availableMinor ?? 0));
  const live = input.agenda.filter((i) => i.reason !== 'paused');
  const incomes = live.filter((i) => i.source === 'schedule' && i.kind === 'income').sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : 1));
  const waiting = incomes.filter((i) => i.date <= today);
  const next = incomes.find((i) => i.date > today) ?? null;
  const until = next?.date ?? input.otherwise ?? null;
  const outs = until === null ? [] : live.filter((i) => i.date < until && leavesSpendable(i, pool));
  const outMinor = Money.sum(outs.map((i) => i.amountMinor));
  const days = next === null ? null : diffDays(today, next.date);
  const leftMinor = next === null ? null : availableMinor - outMinor;
  return {
    next,
    waiting,
    until,
    days,
    availableMinor,
    outs,
    outMinor,
    leftMinor,
    perDayMinor: days === null || leftMinor === null ? null : Math.floor(Math.max(0, leftMinor) / days),
    approximate: outs.some((i) => i.amountIsEstimate),
  };
}

/** Lo que queda de `baseMinor` tras apartar y pasar a ahorros. Negativo: se está repartiendo más de lo que hay. */
export const afterSharing = (baseMinor: Minor, amounts: readonly Minor[]): Minor => baseMinor - Money.sum(amounts);
