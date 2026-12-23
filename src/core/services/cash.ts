// Arqueo de caja (docs/PLAN-0.2.md §3): lo que se contó frente a lo que dice el libro. La diferencia queda anotada
// siempre; el ajuste es opcional y es un movimiento de verdad, en la misma unidad de trabajo.
import { addDays, toIsoDate } from '../dates';
import { denominationsOf, piecesTotal, type Denomination } from '../denominations';
import { DomainError } from '../errors';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, toCurrency, type AccountRecord, type CashCountRecord } from '../sql/rows';
import { normalizeSearch } from '../text';
import type { CashCount, FieldValues, Id, IsoDate, Minor, Mutation, TxKind } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import { accountMoney, signedSql } from './balances';
import { insertMovements, type TxDraft } from './transactions';
import { assertMaxLength, loadWorkspaceContext, MAX_NOTES_LENGTH, type WorkspaceContext } from './validation';
import { requireWorkspace } from './workspaces';

/** Descripción del ajuste si no se da otra. */
export const ADJUSTMENT_DESCRIPTION = 'Ajuste de arqueo';
export const DAY_SALES_DESCRIPTION = 'Venta del día';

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
  /**
   * `day_sales`: lo que sobra es lo vendido. Se anota como entrada en Ventas y la caja queda contada sin diferencia.
   * Si falta dinero no se inventa una venta: es un conteo como los demás.
   */
  mode?: 'check' | 'day_sales';
  /** Lo vendido que no pasó por la caja: entra hoy en esa otra cuenta. Solo con `day_sales`. */
  otherSales?: { accountId: Id; amountMinor: Minor };
}

/** Ventas ya anotadas, fiado cobrado, otras entradas, salidas y lo llevado a otra cuenta. */
export type CashDayPart = 'sold' | 'collected' | 'other' | 'out' | 'moved';

/**
 * La venta del día por diferencia, con todo lo que entra en la cuenta. Los montos van sin signo y suman:
 * inició + ventas ya anotadas + fiado cobrado + otras entradas − salidas − llevado a otra cuenta = lo que dice el libro.
 */
export interface CashDay {
  /** Días que cubre: desde el día siguiente al último conteo, o solo hoy. */
  from: IsoDate;
  through: IsoDate;
  /** Lo que sobra, que es lo vendido y sin anotar. */
  saleMinor: Minor;
  /** Con lo que ya estaba anotado. */
  totalSaleMinor: Minor;
  startedMinor: Minor;
  soldMinor: Minor;
  soldCount: number;
  collectedMinor: Minor;
  otherInMinor: Minor;
  outMinor: Minor;
  movedMinor: Minor;
  /** Los movimientos que suman cada parte. null: no hay o son demasiados para llevarlos en un enlace. */
  ids: Record<CashDayPart, Id[] | null>;
  /** Aquí no se anota cada venta: así se cerró la última vez, o en un mes no hay ninguna anotada. */
  usual: boolean;
}
export interface CashComparison {
  accountId: Id;
  expectedMinor: Minor;
  countedMinor: Minor;
  /** contado − esperado. */
  differenceMinor: Minor;
  /** null: no sobra dinero o el espacio no lleva ventas. */
  day: CashDay | null;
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
  /** Lo que se acaba de contar. */
  countedMinor: Minor;
  /** El fondo que quedó la última vez que se llevó dinero. null: aún no se sabe cuánto se deja. */
  keptMinor: Minor | null;
}

/** El conteo guardado y los movimientos que creó: anularlos es deshacer su ajuste. */
export type CashCounted = Mutation<CashCount> & { movementIds: Id[] };

export interface CashService {
  expected(accountId: Id): Promise<CashExpectation>;
  /** Lo contado frente al libro, sin guardar nada. */
  compare(accountId: Id, countedMinor: Minor): Promise<CashComparison>;
  get(id: Id): Promise<CashCount>;
  /** Dónde buscar una diferencia (contado − esperado) antes de ajustarla. */
  explain(accountId: Id, differenceMinor: Minor): Promise<CashExplanation>;
  /** Tras contar, a dónde llevar lo que sobra del fondo. null: no hay banco, no se ha contado o ya se llevó. */
  deposit(accountId: Id): Promise<CashDeposit | null>;
  /** La diferencia se calcula con el saldo del momento de guardar, no con el que se vio al abrir la pantalla. */
  count(input: CashCountInput): Promise<CashCounted>;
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
    mode: r.adjustment_transaction_id !== null && r.counted_minor === r.expected_minor ? 'day_sales' : 'check',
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
    const total = piecesTotal(pieces.map(([valueMinor, quantity]) => ({ valueMinor, quantity })));
    if (counted !== undefined && counted !== total) {
      throw new DomainError('invalid_amount', { field: 'countedMinor', reason: 'breakdown_mismatch', countedMinor: counted, breakdownMinor: total });
    }
    counted = total;
  }
  if (!Money.isValidAmount(counted)) throw new DomainError('invalid_amount', { field: 'countedMinor' });
  return { counted, pieces };
}

/** La categoría de lo que se vende: la de la plantilla o, si no, una que se llame así. */
function salesOptionOf(ws: WorkspaceContext): { fieldId: Id; optionId: Id } | null {
  const own = [...ws.options.values()].filter((o) => o.deactivated_at === null && o.applies_to !== 'out' && ws.fields.get(o.field_id)?.role === 'category' && ws.fields.get(o.field_id)?.deactivated_at === null);
  const option = own.find((o) => o.key === 'ventas') ?? own.find((o) => /^ventas?\b/.test(normalizeSearch(o.label)));
  return option === undefined ? null : { fieldId: option.field_id, optionId: option.id };
}

const CLUE_ORDER = ['repeated', 'opposite', 'same'] as const;
const MAX_RECENT = 50;
/** Cuántos movimientos caben en el enlace de una cifra. */
const MAX_LINKED = 100;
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

  /** Qué pasó en la caja desde el último conteo y cuánto se vendió para que haya `sale` de más. */
  async function dayOf(tx: SqlExecutor, accountId: Id, sales: Id, expected: Minor, sale: Minor): Promise<CashDay> {
    const today = deps.clock.today();
    const before = await last(tx, accountId);
    const flows = await tx.all<{ what: CashDayPart; n: number; total: number; ids: string }>(
      `SELECT CASE WHEN t.kind = 'transfer' AND t.direction = 'out' THEN 'moved' WHEN t.direction = 'out' THEN 'out'
           WHEN EXISTS (SELECT 1 FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.transaction_id = t.id AND e.voided_at IS NULL AND d.side = 'owed') THEN 'collected'
           WHEN t.kind = 'income' AND EXISTS (SELECT 1 FROM transaction_field_values v WHERE v.transaction_id = t.id AND v.value_option_id = ?) THEN 'sold'
           ELSE 'other' END AS what, COUNT(*) AS n, SUM(t.amount_minor) AS total, CASE WHEN COUNT(*) <= ${MAX_LINKED} THEN GROUP_CONCAT(t.id) ELSE '' END AS ids
       FROM transactions t WHERE t.account_id = ? AND t.status = 'active' AND t.kind <> 'opening' AND t.date <= ? AND ${before === null ? 't.date >= ?' : 't.recorded_at > ?'} GROUP BY 1`,
      [sales, accountId, today, before === null ? today : before.createdAt],
    );
    const of = (what: CashDayPart) => Number(flows.find((f) => f.what === what)?.total ?? 0);
    const idsOf = (what: CashDayPart) => flows.find((f) => f.what === what)?.ids.split(',').filter(Boolean) ?? [];
    const linked = (what: CashDayPart) => (idsOf(what).length === 0 ? null : idsOf(what));
    const [soldMinor, collectedMinor, otherInMinor, outMinor, movedMinor] = [of('sold'), of('collected'), of('other'), of('out'), of('moved')];
    const recorded = await tx.get(
      `SELECT 1 AS x FROM transactions t JOIN transaction_field_values v ON v.transaction_id = t.id AND v.value_option_id = ?
       WHERE t.account_id = ? AND t.status = 'active' AND t.kind = 'income' AND t.date >= ? LIMIT 1`,
      [sales, accountId, addDays(today, -FIRST_COUNT_DAYS)],
    );
    const next = before === null ? today : addDays(before.date, 1);
    return {
      from: next < today ? next : today,
      through: today,
      saleMinor: sale,
      totalSaleMinor: sale + soldMinor,
      startedMinor: expected - soldMinor - collectedMinor - otherInMinor + outMinor + movedMinor,
      soldMinor,
      soldCount: Number(flows.find((f) => f.what === 'sold')?.n ?? 0),
      collectedMinor,
      otherInMinor,
      outMinor,
      movedMinor,
      ids: { sold: linked('sold'), collected: linked('collected'), other: linked('other'), out: linked('out'), moved: linked('moved') },
      usual: before?.mode === 'day_sales' || recorded === undefined,
    };
  }

  return {
    compare: (accountId, countedMinor) =>
      readTx(deps, async (tx) => {
        const { counted } = readCount({ accountId, countedMinor });
        const account = await accountOf(tx, accountId);
        const expectedMinor = await balance(tx, accountId);
        const differenceMinor = counted - expectedMinor;
        const sales = differenceMinor > 0 ? salesOptionOf(await loadWorkspaceContext(tx, account.workspace_id)) : null;
        return { accountId, expectedMinor, countedMinor: counted, differenceMinor, day: sales === null ? null : await dayOf(tx, accountId, sales.optionId, expectedMinor, differenceMinor) };
      }),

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
          const keptMinor = Math.max(0, Number(trip.counted) - Number(trip.amount));
          return now.countedMinor > keptMinor ? { toAccountId: trip.to_id, countedMinor: now.countedMinor, keptMinor } : null;
        }
        const bank = await tx.get<{ id: string }>(
          "SELECT id FROM accounts WHERE workspace_id = ? AND type IN ('bank', 'savings') AND archived_at IS NULL AND held_for IS NULL ORDER BY type, sort_order, id LIMIT 1", [workspaceId]);
        return bank === undefined || now.countedMinor === 0 ? null : { toAccountId: bank.id, countedMinor: now.countedMinor, keptMinor: null };
      }),

    async count(input) {
      const { counted, pieces } = readCount(input);
      const note = (input.note ?? '').trim();
      assertMaxLength(note, MAX_NOTES_LENGTH, 'notes');
      const workspaceId = (await accountOf(deps.driver, input.accountId)).workspace_id;
      let movementIds: Id[] = [];
      const done = await mutate(deps, workspaceId, 'cash.count', async (ctx) => {
        const account = await accountOf(ctx.tx, input.accountId);
        const ws = await requireWorkspace(ctx.tx, workspaceId);
        if (ws.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
        if (account.archived_at !== null) throw new DomainError('account_archived', { accountId: account.id });
        const inBook = await balance(ctx.tx, account.id);
        const difference = counted - inBook;
        const today = ctx.clock.today();
        const context = await loadWorkspaceContext(ctx.tx, workspaceId);
        const sold = input.mode === 'day_sales' && difference > 0;
        const other = input.mode === 'day_sales' && input.otherSales !== undefined && input.otherSales.amountMinor !== 0 ? input.otherSales : null;
        const sales = sold || other !== null ? salesOptionOf(context) : null;
        if ((sold || other !== null) && sales === null) throw new DomainError('not_found', { entity: 'option', key: 'ventas' });
        if (other?.accountId === account.id) throw new DomainError('invalid_amount', { field: 'otherSales', reason: 'same_account' });
        const saleOf = (accountId: Id, amountMinor: Minor): TxDraft => ({
          accountId, kind: 'income', amountMinor, date: today, description: DAY_SALES_DESCRIPTION, values: { [sales!.fieldId]: { type: 'list', optionId: sales!.optionId } },
        });
        const drafts: TxDraft[] = sold
          ? [{ ...saleOf(account.id, difference), notes: note }]
          : input.adjustment === undefined || difference === 0
            ? []
            : [{
                accountId: account.id,
                kind: difference > 0 ? 'income' : 'expense',
                amountMinor: Math.abs(difference),
                date: today,
                description: input.adjustment.description ?? ADJUSTMENT_DESCRIPTION,
                notes: note,
                values: input.adjustment.values ?? {},
              }];
        const written = drafts.length > 0 || other !== null ? await insertMovements(ctx, context, [...drafts, ...(other === null ? [] : [saleOf(other.accountId, other.amountMinor)])]) : null;
        const adjusted = drafts.length > 0 ? (written?.items[0]?.[0] ?? null) : null;
        // Vendido lo que sobraba, la caja y el libro dicen lo mismo.
        const expected = sold ? counted : inBook;
        const record: CashCountRecord = {
          id: ctx.ids.next(),
          workspace_id: workspaceId,
          account_id: account.id,
          date: today,
          expected_minor: expected,
          counted_minor: counted,
          breakdown: pieces === null ? null : JSON.stringify(pieces),
          note,
          adjustment_transaction_id: adjusted?.id ?? null,
          created_at: ctx.clock.now().toISOString(),
        };
        await ctx.tx.run(insertSql('cash_counts'), recordValues('cash_counts', record));
        movementIds = written?.items.flatMap((item) => item.slice(0, 1).map((m) => m.id)) ?? [];
        const result = toCashCount(record);
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'count',
          entityType: 'cash_count',
          entityId: record.id,
          accountId: account.id,
          batchId: null,
          message: sold ? 'audit.cash.sold' : difference === 0 ? 'audit.cash.match' : adjusted === null ? 'audit.cash.count' : 'audit.cash.adjusted',
          params: {
            name: account.name, expectedMinor: expected, countedMinor: counted, differenceMinor: counted - expected,
            ...(sold ? { saleMinor: difference } : {}),
            ...(adjusted === null ? {} : { seq: adjusted.seq }),
          },
          // Copia entera de la fila: verificar la compara, para que nadie borre un faltante por fuera.
          changes: [{ entityId: record.id, path: '*', new: record }, ...(written?.changes ?? [])],
        });
        ctx.touch('cash_counts');
        return result;
      });
      return { ...done, movementIds };
    },

    list: (workspaceId, opts = {}) =>
      opts.accountId === undefined
        ? find(deps.driver, 'workspace_id = ?', [workspaceId], opts.limit ?? 200)
        : find(deps.driver, 'workspace_id = ? AND account_id = ?', [workspaceId, opts.accountId], opts.limit ?? 200),
    last: (accountId) => last(deps.driver, accountId),
  };
}
