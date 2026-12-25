// Las reglas de la partida doble (docs/PLAN-0.2.md §9.1), en un solo sitio y sin base de datos.
//
// Un «hecho» es lo que se anotó: un movimiento, una línea de deuda sin movimiento, el cierre de una deuda o un asiento.
// Cada regla lo convierte en apuntes: a qué va (Ref) y cuánto, con signo (+ debe, − haber). Todas suman cero.
//
// Son lineales en los montos. Por eso la misma función sirve para un movimiento suelto (diario, mayor) y para la suma
// de miles iguales que da un GROUP BY (balanza, estados): no hay dos versiones que puedan decir cosas distintas.
import type { DebtSide, Direction, Id, Minor, TxKind } from '../types';
import type { EngineKey } from './catalog';

/** A qué va un apunte. El catálogo decide después qué cuenta es (chart.ts). */
export type Ref =
  | { to: 'money'; id: Id } // cuenta de dinero
  | { to: 'option'; id: Id; direction: Direction } // categoría
  | { to: 'tax'; id: Id; direction: Direction }
  | { to: 'system'; key: EngineKey }
  | { to: 'ledger'; id: Id }; // directamente una cuenta del catálogo (asientos)

export interface Posting {
  ref: Ref;
  /** Positivo, debe; negativo, haber. Nunca cero. */
  minor: Minor;
}

export type DebtEntryKind = 'charge' | 'payment';

/** La mitad de un movimiento que no es la cuenta de dinero. */
export interface ContraFact {
  kind: TxKind;
  direction: Direction;
  categoryId: Id | null;
  /** Es el ajuste de un arqueo. */
  counted: boolean;
  /** La línea de deuda a la que está ligado, solo si cuenta para ella. */
  debt: { side: DebtSide; kind: DebtEntryKind } | null;
  /** Lo que se movió de verdad: el total, ya sin lo que se retuvo. */
  amountMinor: Minor;
  /** Parte que va a la deuda. Lo retenido también la salda. */
  principalMinor: Minor;
  /** ITBIS dentro del total. El de un abono cuyo cargo ya lo llevaba no cuenta: facts.ts lo deja en cero. */
  vatMinor: Minor;
  /** Retenido: forma parte del precio y no pasó por la cuenta. */
  withheldMinor: Minor;
}
export interface MovementFact extends ContraFact {
  accountId: Id;
}

export type TaxKind = 'vat' | 'withholding';
export interface TaxFact {
  taxId: Id;
  kind: TaxKind;
  amountMinor: Minor;
}

export interface DebtFact {
  side: DebtSide;
  kind: DebtEntryKind;
  /** La de la factura si el cargo salió de una; si no, la del cargo. */
  categoryId: Id | null;
  /** Lo que se debe de verdad: con ITBIS y ya sin lo que se retuvo. */
  amountMinor: Minor;
  /** ITBIS dentro del cargo: el de su factura o el anotado en él. */
  vatMinor: Minor;
  withheldMinor: Minor;
}

export interface SettlementFact {
  side: DebtSide;
  as: 'paid' | 'forgiven';
  /** Lo que quedaba al cerrarla. Negativo: se abonó de más. */
  balanceMinor: Minor;
}

const system = (key: EngineKey): Ref => ({ to: 'system', key });
const controlOf = (side: DebtSide): Ref => system(side === 'owed' ? 'receivable' : 'payable');
const unclassified = (direction: Direction): Ref => system(direction === 'in' ? 'unclassified_in' : 'unclassified_out');
export const categoryRef = (id: Id | null, direction: Direction): Ref => (id === null ? unclassified(direction) : { to: 'option', id, direction });
const signOf = (direction: Direction): 1 | -1 => (direction === 'in' ? 1 : -1);
const isFlow = (kind: TxKind): boolean => kind === 'income' || kind === 'expense';

/** Quita los ceros, que no son apuntes. */
const nonZero = (list: Posting[]): Posting[] => list.filter((p) => p.minor !== 0);

/** Todo menos los impuestos, que van por `postTaxes` (en las sumas se agrupan por impuesto, no por categoría). */
export const postMovement = (f: MovementFact): Posting[] => [...postMoney(f), ...postContra(f)];

export const postMoney = (f: Pick<MovementFact, 'accountId' | 'direction' | 'amountMinor'>): Posting[] =>
  nonZero([{ ref: { to: 'money', id: f.accountId }, minor: signOf(f.direction) * f.amountMinor }]);

export function postContra(f: ContraFact): Posting[] {
  const s = signOf(f.direction);
  const out: Posting[] = [];
  if (f.kind === 'opening') out.push({ ref: system('opening_equity'), minor: -s * f.amountMinor });
  // Una transferencia son dos movimientos: cada uno pone su lado.
  else if (isFlow(f.kind)) {
    const price = f.amountMinor + f.withheldMinor - f.vatMinor; // lo que costó sin ITBIS
    if (f.debt !== null) {
      out.push({ ref: controlOf(f.debt.side), minor: -s * f.principalMinor });
      // Lo que pasa de la deuda: su categoría, o intereses si es un abono.
      if (f.categoryId !== null || f.debt.kind === 'charge') {
        out.push({ ref: categoryRef(f.categoryId, f.direction), minor: -s * (price - f.principalMinor) });
      } else {
        out.push({ ref: system(f.direction === 'in' ? 'interest_income' : 'interest_expense'), minor: -s * (f.amountMinor + f.withheldMinor - f.principalMinor) });
        // ITBIS que nadie anotó en el cargo: sale de lo que se registró entonces.
        out.push({ ref: unclassified(f.direction), minor: s * f.vatMinor });
      }
    } else out.push({ ref: f.counted ? system('cash_over_short') : categoryRef(f.categoryId, f.direction), minor: -s * price });
  }
  return nonZero(out);
}

/** ITBIS y retenciones de un movimiento. */
export function postTaxes(f: Pick<MovementFact, 'kind' | 'direction'>, taxes: readonly TaxFact[]): Posting[] {
  if (!isFlow(f.kind)) return [];
  const s = signOf(f.direction);
  return nonZero(taxes.map((x) => ({ ref: { to: 'tax', id: x.taxId, direction: f.direction }, minor: (x.kind === 'vat' ? -s : s) * x.amountMinor })));
}

/** +1 si la línea aumenta lo que me deben o reduce lo que debo. */
const debtSign = (side: DebtSide, kind: DebtEntryKind): 1 | -1 => ((side === 'owed') === (kind === 'charge') ? 1 : -1);
/** Un fiado que me deben es una venta; lo que compro a crédito, un gasto. */
const debtDirection = (side: DebtSide): Direction => (side === 'owed' ? 'in' : 'out');

export function postDebt(f: DebtFact): Posting[] {
  const r = debtSign(f.side, f.kind);
  return nonZero([
    { ref: controlOf(f.side), minor: r * f.amountMinor },
    { ref: categoryRef(f.categoryId, debtDirection(f.side)), minor: -r * (f.amountMinor + f.withheldMinor - f.vatMinor) },
  ]);
}

/** ITBIS y retenciones de un cargo sin movimiento: los de su factura o los anotados en él. */
export function postDebtTaxes(f: Pick<DebtFact, 'side' | 'kind'>, taxes: readonly TaxFact[]): Posting[] {
  const r = debtSign(f.side, f.kind);
  return nonZero(taxes.map((x) => ({ ref: { to: 'tax', id: x.taxId, direction: debtDirection(f.side) }, minor: (x.kind === 'vat' ? -r : r) * x.amountMinor })));
}

/** Cerrar una deuda con saldo la deja en cero contra algo. Reabrirla quita el hecho, y con él sus apuntes. */
export function postSettlement(f: SettlementFact): Posting[] {
  const owed = f.side === 'owed';
  const against: EngineKey =
    f.balanceMinor < 0
      ? owed ? 'interest_income' : 'interest_expense' // se abonó de más y se dio por buena
      : f.as === 'forgiven'
        ? owed ? 'bad_debts' : 'other_income'
        : owed ? 'unclassified_in' : 'unclassified_out'; // «saldada» con saldo: nadie dijo qué pasó con el resto
  const minor = owed ? -f.balanceMinor : f.balanceMinor;
  return nonZero([
    { ref: controlOf(f.side), minor },
    { ref: system(against), minor: -minor },
  ]);
}

export function postJournal(lines: ReadonlyArray<{ ledgerAccountId: Id; debitMinor: Minor; creditMinor: Minor }>): Posting[] {
  return nonZero(
    lines.flatMap((l) => [
      { ref: { to: 'ledger', id: l.ledgerAccountId } as const, minor: l.debitMinor },
      { ref: { to: 'ledger', id: l.ledgerAccountId } as const, minor: -l.creditMinor },
    ]),
  );
}
