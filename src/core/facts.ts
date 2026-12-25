// Hechos: umbrales que se cruzan al guardar y que la acción de historial no cuenta por sí sola (la deuda llegó a cero, el
// lote cuadró). Van en el evento de cambio, tras el COMMIT. Puro: cada función recibe la cifra de antes y la de después,
// que el servicio ya tiene, y devuelve null si no se cruzó nada. Lo que ya dice la acción (se cerró el mes, se saldó la
// deuda, se terminó la conciliación) no es un hecho.
import type { DebtSide, Id, Minor } from './types';

export type DomainFact =
  /**
   * Se terminó de pagar; sigue abierta hasta que se cierre. `rest`: a esa persona aún le falta otra del mismo lado, así
   * que `name` es la deuda. `credit`: además quedó saldo a favor de quien pagó de más.
   */
  | { fact: 'debt_cleared'; debtId: Id; name: string; side: DebtSide; rest?: true; credit?: true }
  | { fact: 'invoice_paid'; invoiceId: Id; number: number }
  | { fact: 'statement_balanced'; statementId: Id; accountId: Id } // lista para terminar
  | { fact: 'goal_reached'; goalId: Id; name: string }
  | { fact: 'batch_balanced'; batchId: Id };

type Balance = { balanceMinor: Minor; paidMinor: Minor };

/** Un pago la dejó en cero. Anular un cargo también puede dejarla en cero, pero eso es corregir, no pagar. */
export function debtCleared(debt: { id: Id; name: string; side: DebtSide; settledAt: string | null }, before: Balance, after: Balance): DomainFact | null {
  const crossed = debt.settledAt === null && before.balanceMinor > 0 && after.balanceMinor <= 0 && after.paidMinor > before.paidMinor;
  return crossed ? { fact: 'debt_cleared', debtId: debt.id, name: debt.name, side: debt.side, ...(after.balanceMinor < 0 ? { credit: true } : {}) } : null;
}

/** Con este cobro no le falta nada. Un borrador (sin número) no se cobra. */
export function invoicePaid(invoice: { id: Id; number: number | null }, dueBefore: Minor, dueAfter: Minor): DomainFact | null {
  return invoice.number !== null && dueBefore > 0 && dueAfter <= 0 ? { fact: 'invoice_paid', invoiceId: invoice.id, number: invoice.number } : null;
}

/** Ya cuadra con el banco: sin diferencia y sin líneas por resolver. Sigue abierta hasta que se termine. */
export function statementBalanced(statement: { id: Id; accountId: Id }, readyBefore: boolean, readyAfter: boolean): DomainFact | null {
  return !readyBefore && readyAfter ? { fact: 'statement_balanced', statementId: statement.id, accountId: statement.accountId } : null;
}

/** Lo apartado llegó a la meta. */
export function goalReached(goal: { id: Id; name: string; targetMinor: Minor | null }, savedBefore: Minor, savedAfter: Minor): DomainFact | null {
  const { targetMinor: target } = goal;
  return target !== null && target > 0 && savedBefore < target && savedAfter >= target ? { fact: 'goal_reached', goalId: goal.id, name: goal.name } : null;
}

/** El lote se guardó con total de control, y suma justo eso. */
export function batchBalanced(batchId: Id, sumMinor: Minor, controlTotalMinor: Minor | null): DomainFact | null {
  return controlTotalMinor !== null && sumMinor === controlTotalMinor ? { fact: 'batch_balanced', batchId } : null;
}
