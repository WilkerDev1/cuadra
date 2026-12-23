// El impuesto por pagar con una transferencia a otra persona (la tasa y sus fechas, en core/fiscal/do/rates.ts). Es una línea
// aparte porque así sale en el estado de cuenta. Entre cuentas propias no hay impuesto: eso es una transferencia, no un pago.
import { transferTax } from '../fiscal/do/rates';
import type { Mutation, Transaction } from '../types';
import { mutate, type CoreDeps } from '../uow';
import { workspaceOfAccount } from './validation';
import { insertMovements, type TxDraft } from './transactions';
import { loadWorkspaceContext } from './validation';

export interface TransferTaxService {
  /** Anota el pago y, detrás, su impuesto: las dos cosas o ninguna. `tax` null si a esa fecha no hay nada que cobrar. */
  pay(draft: TxDraft, line: { description: string }): Promise<Mutation<{ payment: Transaction; tax: Transaction | null }>>;
}

export function createTransferTaxService(deps: CoreDeps): TransferTaxService {
  return {
    async pay(draft, line) {
      const workspaceId = await workspaceOfAccount(deps.driver, draft.accountId);
      return mutate(deps, workspaceId, 'transferTax.pay', async (ctx) => {
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        const amountMinor = draft.kind === 'expense' ? transferTax({ kind: 'third_party', amountMinor: draft.amountMinor, date: draft.date }).amountMinor : 0;
        const { items, changes } = await insertMovements(ctx, ws, [
          draft,
          ...(amountMinor === 0 ? [] : [{ accountId: draft.accountId, kind: 'expense' as const, amountMinor, date: draft.date, description: line.description }]),
        ]);
        const payment = items[0]![0]!;
        await ctx.audit.record(ctx.tx, {
          workspaceId, action: 'create', entityType: 'transaction', entityId: payment.id, accountId: payment.accountId, batchId: null, message: 'audit.transferTax',
          params: { description: payment.description, amountMinor: payment.amountMinor, taxMinor: amountMinor }, changes,
        });
        return { payment, tax: items[1]?.[0] ?? null };
      });
    },
  };
}
