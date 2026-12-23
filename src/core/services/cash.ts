// Arqueo de caja (docs/PLAN-0.2.md §3): lo que se contó frente a lo que dice el libro. La diferencia queda anotada
// siempre; el ajuste es opcional y es un movimiento de verdad, en la misma unidad de trabajo.
import { denominationsOf, type Denomination } from '../denominations';
import { DomainError } from '../errors';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, toCurrency, type AccountRecord, type CashCountRecord } from '../sql/rows';
import type { CashCount, FieldValues, Id, IsoDate, Minor, Mutation } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import { insertMovements } from './transactions';
import { assertMaxLength, loadWorkspaceContext, MAX_NOTES_LENGTH } from './validation';
import { requireWorkspace } from './workspaces';

/** Descripción del ajuste si no se da otra. */
export const ADJUSTMENT_DESCRIPTION = 'Ajuste de arqueo';

export interface CashExpectation {
  accountId: Id;
  /** Hoy. Lo fechado después no cuenta: ese dinero aún no ha entrado ni salido. */
  date: IsoDate;
  expectedMinor: Minor;
  /** null: de esta moneda no hay lista de piezas y solo se pide el total. */
  denominations: Denomination[] | null;
  last: CashCount | null;
}

export interface CashCountInput {
  accountId: Id;
  /** Total contado. Se puede omitir si viene el desglose; si vienen los dos, tienen que coincidir. */
  countedMinor?: Minor;
  breakdown?: Array<{ valueMinor: Minor; quantity: number }>;
  note?: string;
  /** Si hay diferencia, crea hoy una entrada o una salida que deja el libro como la caja. */
  adjustment?: { description?: string; values?: FieldValues };
}

export interface CashService {
  expected(accountId: Id): Promise<CashExpectation>;
  /** La diferencia se calcula con el saldo del momento de guardar, no con el que se vio al abrir la pantalla. */
  count(input: CashCountInput): Promise<Mutation<CashCount>>;
  /** El más reciente primero. */
  list(workspaceId: Id, opts?: { accountId?: Id; limit?: number }): Promise<CashCount[]>;
  last(accountId: Id): Promise<CashCount | null>;
}

function toCashCount(r: CashCountRecord): CashCount {
  const pieces = r.breakdown === null ? null : (JSON.parse(r.breakdown) as Array<[number, number]>);
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    accountId: r.account_id,
    date: r.date,
    expectedMinor: r.expected_minor,
    countedMinor: r.counted_minor,
    differenceMinor: r.counted_minor - r.expected_minor,
    breakdown: pieces?.map(([valueMinor, quantity]) => ({ valueMinor, quantity })) ?? null,
    note: r.note,
    adjustmentTransactionId: r.adjustment_transaction_id,
    createdAt: r.created_at,
  };
}

/** Desglose → total y piezas de mayor a menor, sin ceros ni repetidas. */
function readCount(input: CashCountInput): { counted: Minor; pieces: Array<[Minor, number]> | null } {
  let pieces: Array<[Minor, number]> | null = null;
  let counted = input.countedMinor;
  if (input.breakdown !== undefined) {
    const byValue = new Map<Minor, number>();
    for (const { valueMinor, quantity } of input.breakdown) {
      if (!Money.isValidAmount(valueMinor) || valueMinor === 0 || !Number.isSafeInteger(quantity) || quantity < 0) {
        throw new DomainError('invalid_amount', { field: 'breakdown', valueMinor, quantity });
      }
      if (quantity > 0) byValue.set(valueMinor, (byValue.get(valueMinor) ?? 0) + quantity);
    }
    pieces = [...byValue].sort((a, b) => b[0] - a[0]);
    const total = pieces.reduce((sum, [value, quantity]) => sum + value * quantity, 0);
    if (counted !== undefined && counted !== total) {
      throw new DomainError('invalid_amount', { field: 'countedMinor', reason: 'breakdown_mismatch', countedMinor: counted, breakdownMinor: total });
    }
    counted = total;
  }
  if (!Money.isValidAmount(counted)) throw new DomainError('invalid_amount', { field: 'countedMinor' });
  return { counted, pieces };
}

export function createCashService(deps: CoreDeps): CashService {
  async function accountOf(tx: SqlExecutor, accountId: Id): Promise<AccountRecord> {
    const account = await tx.get<AccountRecord>(`SELECT ${selectColumns('accounts')} FROM accounts WHERE id = ?`, [accountId]);
    if (account === undefined) throw new DomainError('not_found', { entity: 'account', id: accountId });
    return account;
  }
  async function balance(tx: SqlExecutor, accountId: Id): Promise<Minor> {
    const row = await tx.get<{ b: number }>(
      `SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount_minor ELSE -amount_minor END), 0) AS b
       FROM transactions WHERE account_id = ? AND status = 'active' AND date <= ?`,
      [accountId, deps.clock.today()],
    );
    return Number(row?.b ?? 0);
  }
  async function find(tx: SqlExecutor, where: string, params: Array<string | number>, limit: number): Promise<CashCount[]> {
    const rows = await tx.all<CashCountRecord>(
      `SELECT ${selectColumns('cash_counts')} FROM cash_counts WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ?`, [...params, limit]);
    return rows.map(toCashCount);
  }
  const last = async (tx: SqlExecutor, accountId: Id) => (await find(tx, 'account_id = ?', [accountId], 1))[0] ?? null;

  return {
    expected: (accountId) =>
      readTx(deps, async (tx) => {
        const account = await accountOf(tx, accountId);
        const ws = await requireWorkspace(tx, account.workspace_id);
        return {
          accountId,
          date: deps.clock.today(),
          expectedMinor: await balance(tx, accountId),
          denominations: denominationsOf(toCurrency(ws)),
          last: await last(tx, accountId),
        };
      }),

    async count(input) {
      const { counted, pieces } = readCount(input);
      const note = (input.note ?? '').trim();
      assertMaxLength(note, MAX_NOTES_LENGTH, 'notes');
      const workspaceId = (await accountOf(deps.driver, input.accountId)).workspace_id;
      return mutate(deps, workspaceId, 'cash.count', async (ctx) => {
        const account = await accountOf(ctx.tx, input.accountId);
        const ws = await requireWorkspace(ctx.tx, workspaceId);
        if (ws.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
        if (account.archived_at !== null) throw new DomainError('account_archived', { accountId: account.id });
        const expected = await balance(ctx.tx, account.id);
        const difference = counted - expected;
        const today = ctx.clock.today();
        const adjusted =
          input.adjustment === undefined || difference === 0
            ? null
            : await insertMovements(ctx, await loadWorkspaceContext(ctx.tx, workspaceId), [{
                accountId: account.id,
                kind: difference > 0 ? 'income' : 'expense',
                amountMinor: Math.abs(difference),
                date: today,
                description: input.adjustment.description ?? ADJUSTMENT_DESCRIPTION,
                notes: note,
                values: input.adjustment.values ?? {},
              }]);
        const record: CashCountRecord = {
          id: ctx.ids.next(),
          workspace_id: workspaceId,
          account_id: account.id,
          date: today,
          expected_minor: expected,
          counted_minor: counted,
          breakdown: pieces === null ? null : JSON.stringify(pieces),
          note,
          adjustment_transaction_id: adjusted?.items[0]?.[0]?.id ?? null,
          created_at: ctx.clock.now().toISOString(),
        };
        await ctx.tx.run(insertSql('cash_counts'), recordValues('cash_counts', record));
        const result = toCashCount(record);
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'count',
          entityType: 'cash_count',
          entityId: record.id,
          accountId: account.id,
          batchId: null,
          message: difference === 0 ? 'audit.cash.match' : adjusted === null ? 'audit.cash.count' : 'audit.cash.adjusted',
          params: {
            name: account.name, expectedMinor: expected, countedMinor: counted, differenceMinor: difference,
            ...(adjusted === null ? {} : { seq: adjusted.items[0]![0]!.seq }),
          },
          // Copia entera de la fila: verificar la compara, para que nadie borre un faltante por fuera.
          changes: [{ entityId: record.id, path: '*', new: record }, ...(adjusted?.changes ?? [])],
        });
        ctx.touch('cash_counts');
        return result;
      });
    },

    list: (workspaceId, opts = {}) =>
      opts.accountId === undefined
        ? find(deps.driver, 'workspace_id = ?', [workspaceId], opts.limit ?? 200)
        : find(deps.driver, 'workspace_id = ? AND account_id = ?', [workspaceId, opts.accountId], opts.limit ?? 200),
    last: (accountId) => last(deps.driver, accountId),
  };
}
