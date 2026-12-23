// Arqueo de caja (docs/PLAN-0.2.md §3): lo que se contó frente a lo que dice el libro. La diferencia queda anotada
// siempre; el ajuste es opcional y es un movimiento de verdad, en la misma unidad de trabajo.
import { addDays, toIsoDate } from '../dates';
import { denominationsOf, type Denomination } from '../denominations';
import { DomainError } from '../errors';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, toCurrency, type AccountRecord, type CashCountRecord } from '../sql/rows';
import { normalizeSearch } from '../text';
import type { CashCount, FieldValues, Id, IsoDate, Minor, Mutation, TxKind } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import { accountMoney, signedSql } from './balances';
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

export interface CashMovement {
  id: Id;
  seq: number;
  date: IsoDate;
  kind: TxKind;
  description: string;
  /** Con signo: + entra, − sale. */
  amountMinor: Minor;
}
/**
 * Un movimiento que por sí solo explicaría la diferencia.
 *   repeated  hay otro igual ese día o el de al lado, y quitar este cuadra
 *   opposite  está anotado al revés: era una salida y se puso como entrada, o al contrario
 *   same      vale justo la diferencia
 */
export interface CashClue {
  why: 'repeated' | 'opposite' | 'same';
  movement: CashMovement;
}
export interface CashExplanation {
  /** Día del último conteo. null: nunca se ha contado y se mira el último mes. */
  since: IsoDate | null;
  /** En el último conteo ya faltaba o sobraba esto, y se dejó así. */
  carriedMinor: Minor | null;
  clues: CashClue[];
  /** Lo anotado desde entonces, lo último primero. Como mucho 50; cuántos son, en `recentCount`. */
  recent: CashMovement[];
  recentCount: number;
}
/** Lo que se suele llevar al banco después de contar. */
export interface CashDeposit {
  toAccountId: Id;
  /** Lo contado menos el fondo que quedó la última vez. null: aún no se sabe cuánto se deja. */
  amountMinor: Minor | null;
}

export interface CashService {
  expected(accountId: Id): Promise<CashExpectation>;
  get(id: Id): Promise<CashCount>;
  /** Dónde buscar una diferencia (contado − esperado) antes de ajustarla. */
  explain(accountId: Id, differenceMinor: Minor): Promise<CashExplanation>;
  /** Tras contar, a dónde llevar lo que sobra del fondo. null: no hay banco, no se ha contado o ya se llevó. */
  deposit(accountId: Id): Promise<CashDeposit | null>;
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

const CLUE_ORDER = ['repeated', 'opposite', 'same'] as const;
const MAX_RECENT = 50;
/** Sin conteo anterior, hasta dónde se busca. */
const FIRST_COUNT_DAYS = 30;

/** Qué movimientos explican la diferencia por sí solos. `list`, de lo último a lo primero. */
function cluesOf(list: readonly CashMovement[], differenceMinor: Minor): CashClue[] {
  if (differenceMinor === 0) return [];
  const twinOf = (m: CashMovement) =>
    list.filter((o) => o.id !== m.id && o.amountMinor === m.amountMinor && o.date >= addDays(m.date, -1) && o.date <= addDays(m.date, 1) && normalizeSearch(o.description) === normalizeSearch(m.description));
  const clues = list.flatMap((movement): CashClue[] => {
    if (movement.amountMinor * 2 === -differenceMinor) return [{ why: 'opposite', movement }];
    if (movement.amountMinor !== -differenceMinor) return [];
    const twins = twinOf(movement);
    if (twins.length === 0) return [{ why: 'same', movement }];
    // De dos iguales sobra el segundo; el primero no se señala.
    return twins.some((o) => o.seq < movement.seq) ? [{ why: 'repeated', movement }] : [];
  });
  return CLUE_ORDER.flatMap((why) => clues.filter((c) => c.why === why));
}

export function createCashService(deps: CoreDeps): CashService {
  async function accountOf(tx: SqlExecutor, accountId: Id): Promise<AccountRecord> {
    const account = await tx.get<AccountRecord>(`SELECT ${selectColumns('accounts')} FROM accounts WHERE id = ?`, [accountId]);
    if (account === undefined) throw new DomainError('not_found', { entity: 'account', id: accountId });
    return account;
  }
  const balance = async (tx: SqlExecutor, accountId: Id): Promise<Minor> =>
    (await accountMoney(tx, [accountId], deps.clock.today())).get(accountId)?.balanceMinor ?? 0;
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

    async get(id) {
      const [count] = await find(deps.driver, 'id = ?', [id], 1);
      if (count === undefined) throw new DomainError('not_found', { entity: 'count', id });
      return count;
    },

    explain: (accountId, differenceMinor) =>
      readTx(deps, async (tx) => {
        await accountOf(tx, accountId);
        const today = deps.clock.today();
        const before = await last(tx, accountId);
        const rows = await tx.all<{ id: string; seq: number; date: string; kind: string; description: string; signed: number }>(
          `SELECT t.id, t.seq, t.date, t.kind, t.description, ${signedSql()} AS signed FROM transactions t
           WHERE t.account_id = ? AND t.status = 'active' AND t.kind <> 'opening' AND t.date <= ? AND ${before === null ? 't.date >= ?' : 't.recorded_at > ?'}
           ORDER BY t.seq DESC`,
          [accountId, today, before === null ? addDays(today, -FIRST_COUNT_DAYS) : before.createdAt],
        );
        const list = rows.map((r): CashMovement => ({ id: r.id, seq: Number(r.seq), date: r.date, kind: r.kind as TxKind, description: r.description, amountMinor: Number(r.signed) }));
        return {
          since: before === null ? null : toIsoDate(new Date(before.createdAt)),
          carriedMinor: before === null || before.differenceMinor === 0 || before.adjustmentTransactionId !== null ? null : before.differenceMinor,
          clues: cluesOf(list, differenceMinor),
          recent: list.slice(0, MAX_RECENT),
          recentCount: list.length,
        };
      }),

    deposit: (accountId) =>
      readTx(deps, async (tx) => {
        const now = await last(tx, accountId);
        if (now === null) return null;
        const { workspace_id: workspaceId } = await accountOf(tx, accountId);
        // Lo que salió de esta caja hacia un banco, con lo que se había contado justo antes.
        const trip = await tx.get<{ to_id: string; amount: number; at: string; counted: number }>(
          `SELECT b.id AS to_id, t.amount_minor AS amount, t.recorded_at AS at,
             (SELECT c.counted_minor FROM cash_counts c WHERE c.account_id = t.account_id AND c.created_at <= t.recorded_at ORDER BY c.created_at DESC, c.id DESC LIMIT 1) AS counted
           FROM transactions t JOIN transactions o ON o.transfer_group_id = t.transfer_group_id AND o.id <> t.id JOIN accounts b ON b.id = o.account_id
           WHERE t.account_id = ? AND t.kind = 'transfer' AND t.direction = 'out' AND t.status = 'active' AND b.type IN ('bank', 'savings') AND b.archived_at IS NULL
             AND t.recorded_at >= (SELECT MIN(created_at) FROM cash_counts WHERE account_id = t.account_id)
           ORDER BY t.recorded_at DESC, t.seq DESC LIMIT 1`,
          [accountId],
        );
        if (trip !== undefined) {
          if (trip.at > now.createdAt) return null;
          const amountMinor = now.countedMinor - Math.max(0, Number(trip.counted) - Number(trip.amount));
          return amountMinor > 0 ? { toAccountId: trip.to_id, amountMinor } : null;
        }
        const bank = await tx.get<{ id: string }>(
          "SELECT id FROM accounts WHERE workspace_id = ? AND type IN ('bank', 'savings') AND archived_at IS NULL AND held_for IS NULL ORDER BY type, sort_order, id LIMIT 1", [workspaceId]);
        return bank === undefined || now.countedMinor === 0 ? null : { toAccountId: bank.id, amountMinor: null };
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
