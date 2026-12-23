// Partir una cuenta con alguien (docs/PLAN-0.2.md §9.4). Usa lo que ya hay: dividir y deudas.
//
// - Pagué yo: es una compra dividida. Mi parte es mi gasto, con su categoría; la de cada quien es un cargo en lo que me
//   debe. Del bolsillo sale el total, una vez.
// - Pagó otra persona: mi parte es un cargo sin dinero en lo que le debo. Mis cuentas no se mueven hasta que le pague.
// - Con la misma persona se suma a la deuda abierta, no se abre otra.
import { DomainError } from '../errors';
import { Money } from '../money';
import { sharesOf } from '../share-bill';
import { insertSql, recordValues } from '../sql/rows';
import type { DebtSide, DebtSummary, FieldValues, Id, IsoDate, Minor, Mutation, Transaction } from '../types';
import { mutate, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { insertDebt, insertDebtEntries, loadDebts, requireDebt, withContact } from './debts';
import { insertMovements } from './transactions';
import { loadWorkspaceContext, type WorkspaceContext } from './validation';

export type Person = { contactId: Id; name?: undefined } | { name: string; contactId?: undefined };
interface Common {
  workspaceId: Id;
  /** Lo que costó todo. */
  amountMinor: Minor;
  date?: IsoDate;
  description: string;
}
export type ShareInput =
  | (Common & {
      paidBy: 'me';
      accountId: Id;
      /** La categoría y demás de mi parte. */
      values?: FieldValues;
      others: ReadonlyArray<Person & { amountMinor: Minor }>;
    })
  | (Common & { paidBy: Person; mineMinor: Minor; categoryOptionId?: Id | null });

export interface ShareResult {
  mineMinor: Minor;
  /** Lo anotado en mis cuentas: mi parte primero. Vacío si pagó otra persona. */
  movements: Transaction[];
  /** Cómo queda la cuenta con cada quien. */
  debts: DebtSummary[];
}
export interface ShareService {
  split(input: ShareInput): Promise<Mutation<ShareResult>>;
}

/** La deuda abierta con esa persona, o una nueva. */
async function debtWith(ctx: UowCtx, ws: WorkspaceContext, side: DebtSide, person: Person): Promise<{ debt: DebtSummary; changes: AuditRecordInput['changes'] }> {
  const open = await loadDebts(ctx.tx, { workspaceId: ws.workspace.id, includeSettled: false, side });
  const same = (d: DebtSummary) =>
    person.contactId !== undefined ? d.contactId === person.contactId : d.contactId === null && d.name.toLocaleLowerCase('es') === person.name.trim().toLocaleLowerCase('es');
  // Un préstamo con fecha es otra cosa: esto va a la cuenta corriente entre los dos.
  const found = open.find((d) => same(d) && d.dueDate === null) ?? open.find(same);
  return found ? { debt: found, changes: [] } : insertDebt(ctx, ws, { side, ...(person.contactId !== undefined ? { contactId: person.contactId } : { name: person.name }) });
}

export function createShareService(deps: CoreDeps): ShareService {
  return {
    split: (input) =>
      mutate(deps, input.workspaceId, 'share.split', async (ctx) => {
        const ws = await loadWorkspaceContext(ctx.tx, input.workspaceId);
        if (ws.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId: input.workspaceId });
        if (!Money.isValidAmount(input.amountMinor) || input.amountMinor === 0) throw new DomainError('invalid_amount', { amount: input.amountMinor });
        const date = input.date ?? ctx.clock.today();
        const changes: AuditRecordInput['changes'] = [];
        const record = (message: 'audit.share.mine' | 'audit.share.theirs', names: string[], entityId: Id, accountId: Id | null) =>
          ctx.audit.record(ctx.tx, {
            workspaceId: input.workspaceId, action: 'create', entityType: 'debt', entityId, accountId, batchId: null, message,
            params: { description: input.description, names: names.join(', '), amountMinor: input.amountMinor }, changes,
          });

        if (input.paidBy !== 'me') {
          if (!Money.isValidAmount(input.mineMinor) || input.mineMinor === 0 || input.mineMinor > input.amountMinor) throw new DomainError('share_invalid', { mineMinor: input.mineMinor });
          const { debt, changes: opened } = await debtWith(ctx, ws, 'owe', input.paidBy);
          const added = await insertDebtEntries(ctx, [{ debtId: debt.id, kind: 'charge', amountMinor: input.mineMinor, date, note: input.description.trim(), transactionId: null, categoryOptionId: input.categoryOptionId ?? null }]);
          changes.push(...opened, ...added.changes);
          await record('audit.share.theirs', [debt.name], debt.id, null);
          return { mineMinor: input.mineMinor, movements: [], debts: [await requireDebt(ctx.tx, debt.id)] };
        }

        const shares = sharesOf(input.amountMinor, input.others.map((o) => o.amountMinor));
        if (shares === null) throw new DomainError('share_invalid', { amountMinor: input.amountMinor });
        const debts: DebtSummary[] = [];
        for (const person of input.others) {
          const { debt, changes: opened } = await debtWith(ctx, ws, 'owed', person);
          debts.push(debt);
          changes.push(...opened);
        }
        const draft = { accountId: input.accountId, kind: 'expense' as const, date, description: input.description };
        const { items, changes: written } = await insertMovements(ctx, ws, [
          ...(shares.mineMinor > 0 ? [{ ...draft, amountMinor: shares.mineMinor, ...(input.values === undefined ? {} : { values: input.values }) }] : []),
          ...shares.others.map((amountMinor, i) => {
            const values = withContact(ws, debts[i]!.contactId, undefined);
            return { ...draft, amountMinor, ...(values === undefined ? {} : { values }) };
          }),
        ]);
        const movements = items.map((it) => it[0]!);
        const lent = movements.slice(shares.mineMinor > 0 ? 1 : 0);
        if (movements.length > 1) {
          const groupId = ctx.ids.next();
          const at = ctx.clock.now().toISOString();
          await ctx.tx.runMany(insertSql('transaction_groups'), movements.map((t) => recordValues('transaction_groups', { transaction_id: t.id, group_id: groupId, created_at: at })));
          ctx.touch('transaction_groups');
        }
        const added = await insertDebtEntries(ctx, lent.map((t, i) => ({ debtId: debts[i]!.id, kind: 'charge' as const, amountMinor: null, date, note: '', transactionId: t.id })));
        changes.push(...written, ...added.changes);
        await record('audit.share.mine', debts.map((d) => d.name), debts[0]!.id, input.accountId);
        return { mineMinor: shares.mineMinor, movements, debts: await Promise.all([...new Set(debts.map((d) => d.id))].map((id) => requireDebt(ctx.tx, id))) };
      }),
  };
}
