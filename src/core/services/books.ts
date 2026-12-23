// Los libros (docs/ARCHITECTURE.md 3.11): partida doble DERIVADA de movimientos, deudas, facturas y asientos de ajuste.
// Nada de lo que se lee aquí está guardado salvo el catálogo, sus enlaces y los asientos. Las reglas están en
// core/books/rules.ts y el SQL en core/books/facts.ts; este archivo valida, escribe y arma los documentos.
import { canonicalOf } from '../canonical';
import { addDays, addMonths, isIsoDate, monthKey, monthRange, sameDaysBefore } from '../dates';
import { CLASS_DIGIT, DEFAULT_PREFIX, isEngineKey, isLedgerCode, isResultClass, nextCode } from '../books/catalog';
import { isArchivable, type BookAccount, type Chart, type LinkedRef } from '../books/chart';
import { checkBooks } from '../books/check';
import { loadBooks, type Books } from '../books/context';
import { FIRST_DAY, readFlowCells, readJournal, type HeadType, type JournalRow, type Place } from '../books/facts';
import { naturalDirection } from '../books/propose';
import { fiscalYearOf, lastYearRange, type FiscalYear } from '../books/fiscal';
import { readEntries, readLedgerLines, type RawLedgerLine } from '../books/lines';
import { accountRecord, changeLink, storeCatalog, type Changes } from '../books/start';
import { balanceSheet, cashAccountIds, cashFlow, cashPostings, incomeStatement, isDebitNature, refOf, trialBalance, type BalancePoint, type CashPeriod, resultOf } from '../books/statements';
import { addPosting, mergeSums, netOf, slotsFor, sumBook, type AccountSum, type Sums } from '../books/sums';
import type {
  Adjustment, AdjustmentInput, BalanceSheet, BookEntry, BooksCheck, CashFlow, Catalog, CatalogAccount, CompareWith, ComparePeriod,
  IncomeStatement, JournalBook, LedgerBook, LedgerLine, LinkSource, LinkView, TrialBalance,
} from '../books/types';
import { DomainError } from '../errors';
import { issueVerificationCode, trialFigures } from '../integrity/codes';
import { assertOpenDates, closedThrough } from '../integrity/period';
import { MAX_MINOR, Money } from '../money';
import { cashEnd } from '../recipes';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, type JournalEntryRecord } from '../sql/rows';
import type { Id, IsoDate, LedgerClass, Minor, Mutation } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import { cleanName } from './accounts';
import { balancesBefore } from './balances';
import type { ReportsService } from './reports';
import { spaceClock } from './space-clock';
import { assertDate, assertMaxLength, MAX_LABEL_LENGTH, MAX_NOTES_LENGTH } from './validation';

/** Lo que se pide si no se dice cuánto, y lo más que se da de una vez. */
const PAGE = 100;
const MAX_PAGE = 1_000;
const MAX_LINES = 200;
const LEDGER_CLASSES: readonly LedgerClass[] = ['asset', 'liability', 'equity', 'income', 'cost', 'expense'];

/**
 * Sin `from`, desde que empieza el año fiscal de `to`; con null, desde siempre. Sin `to`, hoy. Un periodo que incluye hoy
 * se cuenta hasta hoy, como en toda la app: el documento dice en `to` hasta dónde llegó. Uno que aún no empieza, entero.
 */
export interface BookRange {
  from?: IsoDate | null;
  to?: IsoDate;
}
/** `exact`: `to` al pie de la letra. Es para comprobar un código, que ya guarda hasta dónde contaba y no depende del día. */
export type ExactRange = BookRange & { exact?: boolean };
/**
 * Una fecha de cierre: `asOf`, o hoy si aún no ha llegado. Con `from`, el cierre del periodo que empieza ahí: si todavía no
 * empieza, se cuenta entero, como en `BookRange`.
 */
export interface ClosingDate {
  from?: IsoDate | null;
  asOf?: IsoDate;
}
/** `asked`: el fin que se pidió. Dice de qué periodo son esos días, y con cuál se comparan. */
interface Counted {
  from: IsoDate | null;
  to: IsoDate;
  asked: IsoDate;
}
export type JournalSource = 'movements' | 'debts' | 'adjustments';

export interface BooksPack {
  trialBalance: TrialBalance;
  incomeStatement: IncomeStatement;
  balanceSheet: BalanceSheet;
  cashFlow: CashFlow;
  journal: JournalBook;
  /** El mayor de cada cuenta con saldo o movimiento, por código. */
  ledgers: LedgerBook[];
}

export interface BooksService {
  // ── Catálogo ──
  catalog(workspaceId: Id): Promise<Catalog>;
  /** Sin código, el siguiente libre de su clase. */
  createAccount(input: { workspaceId: Id; class: LedgerClass; name: string; code?: string }): Promise<Mutation<CatalogAccount>>;
  updateAccount(workspaceId: Id, id: Id, patch: { code?: string; name?: string }): Promise<Mutation<CatalogAccount>>;
  archiveAccount(workspaceId: Id, id: Id): Promise<Mutation<CatalogAccount>>;
  unarchiveAccount(workspaceId: Id, id: Id): Promise<Mutation<CatalogAccount>>;
  /** El siguiente código libre junto a una cuenta, o de una clase. */
  suggestCode(workspaceId: Id, near: { class: LedgerClass } | { accountId: Id }): Promise<string>;
  /** Todo lo que se puede enlazar y a dónde va hoy. */
  links(workspaceId: Id): Promise<LinkView[]>;
  /** Con null vuelve a la propuesta. */
  link(input: { workspaceId: Id; source: LinkSource; sourceId: Id; ledgerAccountId: Id | null }): Promise<Mutation<LinkView>>;

  // ── Libros ──
  journal(workspaceId: Id, opts?: BookRange & { limit?: number; cursor?: string; sources?: JournalSource[] }): Promise<JournalBook>;
  /** Mayor de una cuenta, o de varias juntas. `cashOnly` y `loans` son los que trae el flujo de efectivo en `open`. */
  ledger(workspaceId: Id, opts: BookRange & { accountIds: Id[]; limit?: number; cursor?: string; cashOnly?: boolean; loans?: boolean }): Promise<LedgerBook>;
  trialBalance(workspaceId: Id, opts?: ExactRange): Promise<TrialBalance>;
  incomeStatement(workspaceId: Id, opts?: BookRange & { compare?: CompareWith }): Promise<IncomeStatement>;
  /** Al cierre de un periodo, con las mismas fechas que los demás libros. `compareTo`: otra fecha, o el mismo día del año pasado. */
  balanceSheet(workspaceId: Id, opts?: ClosingDate & { compareTo?: IsoDate | 'last_year' }): Promise<BalanceSheet>;
  cashFlow(workspaceId: Id, opts?: { from?: IsoDate; to?: IsoDate; compare?: CompareWith }): Promise<CashFlow>;
  /** El año fiscal de una fecha (hoy) y el anterior. El mes en que empieza es el ajuste `books.fiscalYearStart`. */
  fiscalYear(workspaceId: Id, date?: IsoDate): Promise<{ startMonth: number; current: FiscalYear; previous: FiscalYear }>;
  /** Todo lo anterior de una vez, leído del mismo instante. Para exportar (core/export/books.ts). */
  pack(workspaceId: Id, opts?: BookRange & { compare?: CompareWith }): Promise<BooksPack>;
  /** Código de verificación de los libros de unas fechas: basta su balanza. Los mismos libros sin cambios dan el mismo código. */
  issueCode(workspaceId: Id, of: Pick<BooksPack, 'trialBalance'>, title: string): Promise<{ code: string; display: string }>;
  check(workspaceId: Id, opts?: ClosingDate): Promise<BooksCheck>;

  // ── Asientos de ajuste ──
  /** Lo que no mueve dinero: depreciación, provisiones, reclasificaciones. */
  adjust(input: AdjustmentInput): Promise<Mutation<Adjustment>>;
  voidAdjustment(id: Id, reason: string): Promise<Mutation<Adjustment>>;
  /** El más reciente primero. Por defecto, sin los anulados. */
  adjustments(workspaceId: Id, opts?: { from?: IsoDate; to?: IsoDate; includeVoided?: boolean; limit?: number }): Promise<Adjustment[]>;
  adjustment(id: Id): Promise<Adjustment>;
  /** Borrador listo para `adjust`: el mismo asiento un mes después, o al revés el día 1 del mes siguiente. No guarda nada. */
  draftFrom(id: Id, as: 'repeat' | 'reverse'): Promise<AdjustmentInput>;
}

// ── Cursor ───────────────────────────────────────────────────────────────────────────

function encodeCursor(signature: string, values: readonly (string | number)[]): string {
  return btoa(JSON.stringify({ s: signature, k: values })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeCursor(cursor: string | undefined, signature: string, shape: string): Array<string | number> | null {
  if (cursor === undefined || cursor === '') return null;
  try {
    const { s, k } = JSON.parse(atob(cursor.replace(/-/g, '+').replace(/_/g, '/'))) as { s?: unknown; k?: unknown };
    if (s === signature && Array.isArray(k) && k.map((v) => (typeof v === 'string' ? 's' : typeof v === 'number' ? 'n' : '?')).join('') === shape) return k as Array<string | number>;
  } catch {
    // cae al error de abajo
  }
  throw new DomainError('invalid_recipe', { path: 'cursor' });
}

const pageSize = (limit: number | undefined, fallback: number): number =>
  limit === undefined || !Number.isInteger(limit) ? fallback : Math.min(MAX_PAGE, Math.max(1, limit));

function checkDate(value: unknown, field: string): IsoDate {
  if (!isIsoDate(value)) throw new DomainError('invalid_date', { [field]: value });
  return value;
}

const requireAccount = (chart: Chart, id: Id): BookAccount => {
  const account = chart.byId.get(id);
  if (account === undefined) throw new DomainError('not_found', { entity: 'ledger_account', id });
  return account;
};

function checkLines(chart: Chart, input: AdjustmentInput['lines']): { lines: JournalRow['lines']; totalMinor: Minor } {
  if (!Array.isArray(input) || input.length < 2 || input.length > MAX_LINES) throw new DomainError('journal_unbalanced', { reason: 'line_count', min: 2, max: MAX_LINES });
  let debit = 0;
  let credit = 0;
  const lines = input.map((l, i) => {
    const account = requireAccount(chart, l.ledgerAccountId);
    if (account.moneyAccountIds.length > 0) throw new DomainError('ledger_account_locked', { ledgerAccountId: account.id, line: i });
    if (account.archivedAt !== null) throw new DomainError('account_archived', { ledgerAccountId: account.id, line: i });
    const debitMinor = l.debitMinor ?? 0;
    const creditMinor = l.creditMinor ?? 0;
    if (!Money.isValidAmount(debitMinor) || !Money.isValidAmount(creditMinor) || (debitMinor === 0) === (creditMinor === 0)) {
      throw new DomainError('invalid_amount', { line: i, debitMinor, creditMinor });
    }
    debit += debitMinor;
    credit += creditMinor;
    if (debit > MAX_MINOR || credit > MAX_MINOR) throw new DomainError('invalid_amount', { line: i, reason: 'total_too_large', max: MAX_MINOR });
    const note = (l.note ?? '').trim();
    assertMaxLength(note, MAX_NOTES_LENGTH, 'notes');
    return { ledgerAccountId: account.id, debitMinor, creditMinor, note };
  });
  if (debit !== credit) throw new DomainError('journal_unbalanced', { differenceMinor: debit - credit });
  return { lines, totalMinor: debit };
}

/** Lo que tiene que cumplir un asiento de ajuste, sin guardar nada. */
export function checkEntry(chart: Chart, closed: IsoDate | null, input: Omit<AdjustmentInput, 'workspaceId'>): { memo: string; lines: JournalRow['lines']; totalMinor: Minor } {
  assertDate(input.date);
  const memo = typeof input.memo === 'string' ? input.memo.trim() : '';
  if (memo === '') throw new DomainError('description_required', { field: 'memo' });
  assertMaxLength(memo, MAX_NOTES_LENGTH, 'notes');
  const checked = checkLines(chart, input.lines);
  assertOpenDates(closed, [input.date]);
  return { memo, ...checked };
}

/** Escribe un asiento ya comprobado y devuelve la copia que guarda el historial: verificar la compara con las filas. */
export async function insertEntry(ctx: UowCtx, workspaceId: Id, id: Id, date: IsoDate, { memo, lines, totalMinor }: ReturnType<typeof checkEntry>) {
  const last = await ctx.tx.get<{ n: number | null }>('SELECT MAX(number) AS n FROM journal_entries WHERE workspace_id = ?', [workspaceId]);
  const record: JournalEntryRecord = {
    id, workspace_id: workspaceId, number: Number(last?.n ?? 0) + 1, date, memo, total_minor: totalMinor, voided_at: null, void_reason: null, created_at: ctx.clock.now().toISOString(),
  };
  await ctx.tx.run(insertSql('journal_entries'), recordValues('journal_entries', record));
  const rows = lines.map((l, ord) => ({ entry_id: id, ord, ledger_account_id: l.ledgerAccountId, debit_minor: l.debitMinor, credit_minor: l.creditMinor, note: l.note }));
  await ctx.tx.runMany(insertSql('journal_lines'), rows.map((r) => recordValues('journal_lines', r)));
  ctx.touch('journal_entries', 'journal_lines');
  return { ...record, lines: rows.map((r) => [r.ord, r.ledger_account_id, r.debit_minor, r.credit_minor, r.note]) };
}

export function createBooksService(deps: CoreDeps, reports: Pick<ReportsService, 'build' | 'preset'>): BooksService {
  const read = <T>(workspaceId: Id, fn: (tx: SqlExecutor, books: Books) => Promise<T>): Promise<T> => readTx(deps, async (tx) => fn(tx, await loadBooks(tx, workspaceId)));

  function rangeOf(books: Books, opts: ExactRange): Counted {
    const asked = opts.to === undefined ? deps.clock.today() : checkDate(opts.to, 'to');
    const from = opts.from === undefined ? fiscalYearOf(asked, books.fiscalYearStart).from : opts.from === null ? null : checkDate(opts.from, 'from');
    if (from !== null && from > asked) throw new DomainError('invalid_date', { from, to: asked, reason: 'range' });
    return { from, to: opts.exact === true ? asked : cashEnd({ from, to: asked }, deps.clock.today())!, asked };
  }
  /** El cierre pide lo mismo que un periodo; sin principio, lo de después de hoy todavía no es. */
  const closingOf = (books: Books, { from = null, asOf }: ClosingDate): Counted => rangeOf(books, { from, ...(asOf === undefined ? {} : { to: checkDate(asOf, 'asOf') }) });
  const headerOf = (books: Books) => ({ workspaceId: books.workspace.id, workspaceName: books.workspace.name, currency: books.workspace.currency });
  /** «El anterior» cuenta los meses como el espacio: con el mes desde el 25, antes del 25 nov al 24 dic va del 25 oct al 24 nov. */
  const compareRange = async (tx: SqlExecutor, books: Books, kind: CompareWith | undefined, { from, to, asked }: Counted): Promise<ComparePeriod | null> => {
    if (kind === undefined || from === null) return null;
    // A medias, contra los mismos días de antes; entero, contra otro entero.
    const range = kind === 'last_year' ? lastYearRange(from, to, to < asked) : sameDaysBefore({ from, to: asked }, to, (await spaceClock(tx, deps.clock, books.workspace.id)).rules);
    return { with: kind, ...range };
  };
  /** El mismo cierre, un año antes. */
  const yearBefore = ({ to, asked }: Counted): IsoDate => lastYearRange(to, to, to < asked).to;
  const sumOnce = async (tx: SqlExecutor, books: Books, from: IsoDate | null, to: IsoDate): Promise<Sums> =>
    (await sumBook(tx, books.scope, books.chart, books.settlements, { ...(from === null ? {} : { from }), to })).buckets[0]!;

  // ── Documentos ──

  async function trial(tx: SqlExecutor, books: Books, range: { from: IsoDate | null; to: IsoDate }): Promise<TrialBalance> {
    const { buckets } = await sumBook(tx, books.scope, books.chart, books.settlements, { to: range.to, cuts: range.from === null ? [] : [range.from] });
    const [before, during] = range.from === null ? [new Map() as Sums, buckets[0]!] : [buckets[0]!, buckets[1]!];
    return trialBalance(books.chart, headerOf(books), range, before, during);
  }

  /** Los días pedidos que aún no llegan: lo que hay en ellos se dice aparte. `null` si el periodo entró entero. */
  const laterOf = ({ to, asked }: Counted): { from: IsoDate; to: IsoDate } | null => (to < asked ? { from: addDays(to, 1), to: asked } : null);

  async function income(tx: SqlExecutor, books: Books, range: Counted, compare: CompareWith | undefined): Promise<IncomeStatement> {
    const now = await sumOnce(tx, books, range.from, range.to);
    const other = await compareRange(tx, books, compare, range);
    const later = laterOf(range);
    return {
      ...incomeStatement(books.chart, headerOf(books), range, now, other === null ? null : { ...other, sums: await sumOnce(tx, books, other.from, other.to) }),
      scheduledMinor: later === null ? 0 : resultOf(books.chart, await sumOnce(tx, books, later.from, later.to)),
    };
  }

  async function balance(tx: SqlExecutor, books: Books, asOf: IsoDate, compareTo: IsoDate | null): Promise<BalanceSheet> {
    // Las dos fechas salen de la misma lectura, partida donde empieza cada ejercicio y donde acaba cada fecha.
    const dates = [asOf, ...(compareTo === null ? [] : [compareTo])];
    const years = dates.map((date) => fiscalYearOf(date, books.fiscalYearStart));
    const to = dates.reduce((a, b) => (a > b ? a : b));
    const cuts = [...new Set([...years.map((y) => y.from), ...dates.map((d) => addDays(d, 1))])].filter((d) => d <= to).sort();
    const { buckets } = await sumBook(tx, books.scope, books.chart, books.settlements, {
      to, cuts, documentDate: asOf, accounts: new Set(books.chart.accounts.filter((a) => !isResultClass(a.class)).map((a) => a.id)),
    });
    const point = (i: number): BalancePoint => {
      const [date, fiscalYear] = [dates[i]!, years[i]!];
      const between = (from: IsoDate, until: IsoDate) => mergeSums(buckets.filter((_, n) => (cuts[n - 1] ?? FIRST_DAY) >= from && (cuts[n - 1] ?? FIRST_DAY) < until));
      return { date, fiscalYear, before: between(FIRST_DAY, fiscalYear.from), year: between(fiscalYear.from, addDays(date, 1)) };
    };
    return balanceSheet(books.chart, headerOf(books), point(0), compareTo === null ? null : point(1), (d) => addDays(d, -1));
  }

  async function cash(tx: SqlExecutor, books: Books, range: Counted & { from: IsoDate }, compare: CompareWith | undefined): Promise<CashFlow> {
    const period = async (from: IsoDate, to: IsoDate): Promise<CashPeriod> => {
      const slots = slotsFor(books.chart, { from, to });
      const cells = await readFlowCells(tx, books.scope, { from, to, cuts: slots.cuts });
      const opening = await balancesBefore(tx, books.scope.workspaceId, from);
      const cashIds = new Set(cashAccountIds(books.chart, to));
      return { openingMinor: [...opening].reduce((s, [id, minor]) => (cashIds.has(id) ? s + minor : s), 0), cells, slots };
    };
    const now = await period(range.from, range.to);
    const other = await compareRange(tx, books, compare, range);
    const later = laterOf(range);
    return {
      ...cashFlow(books.chart, headerOf(books), range, now, other === null ? null : { ...other, period: await period(other.from, other.to) }),
      scheduledMinor: later === null ? 0 : cashFlow(books.chart, headerOf(books), later, await period(later.from, later.to), null).net.minor,
    };
  }

  // ── Escritura ──

  const toCatalogAccount = (chart: Chart, a: BookAccount): CatalogAccount => ({ ...a, locked: !isArchivable(chart, a), postable: a.moneyAccountIds.length === 0 && a.archivedAt === null });

  /** Unidad de trabajo sobre el catálogo: lo guarda si aún no lo está, dentro de la misma acción. */
  async function change<T>(workspaceId: Id, reason: string, fn: (ctx: UowCtx, books: Books, store: () => Promise<Changes>) => Promise<T>): Promise<Mutation<T>> {
    return mutate(deps, workspaceId, reason, async (ctx) => {
      const books = await loadBooks(ctx.tx, workspaceId);
      if (books.workspace.archivedAt !== null) throw new DomainError('workspace_archived', { workspaceId });
      return fn(ctx, books, () => storeCatalog(ctx, books.chart));
    });
  }
  const recordConfig = (ctx: UowCtx, workspaceId: Id, entityId: Id, message: string, params: Record<string, unknown>, changes: Changes) =>
    ctx.audit.record(ctx.tx, { workspaceId, action: 'config', entityType: 'ledger_account', entityId, accountId: null, batchId: null, message, params, changes });

  function checkCode(chart: Chart, code: unknown, cls: LedgerClass, self: Id | null): string {
    const text = typeof code === 'string' ? code.trim() : code;
    if (!isLedgerCode(text)) throw new DomainError('ledger_code_invalid', { code, reason: 'format' });
    if (!text.startsWith(CLASS_DIGIT[cls])) throw new DomainError('ledger_code_invalid', { code: text, reason: 'class', digit: CLASS_DIGIT[cls] });
    const taken = chart.accounts.find((a) => a.code === text && a.id !== self);
    if (taken !== undefined) throw new DomainError('ledger_code_used', { code: text, ledgerAccountId: taken.id });
    return text;
  }
  function checkName(name: unknown): string {
    const text = cleanName(name, 'name');
    assertMaxLength(text, MAX_LABEL_LENGTH, 'label');
    return text;
  }

  const setArchived = (workspaceId: Id, id: Id, archived: boolean): Promise<Mutation<CatalogAccount>> =>
    change(workspaceId, archived ? 'books.archive' : 'books.unarchive', async (ctx, { chart }, store) => {
      const account = requireAccount(chart, id);
      if ((account.archivedAt !== null) === archived) return toCatalogAccount(chart, account);
      if (archived) {
        const used = isArchivable(chart, account) ? await ctx.tx.get('SELECT 1 AS used FROM journal_lines WHERE ledger_account_id = ? LIMIT 1', [id]) : { used: 1 };
        if (used !== undefined) throw new DomainError('ledger_account_in_use', { ledgerAccountId: id });
      }
      const changes = await store();
      const now = ctx.clock.now().toISOString();
      const archivedAt = archived ? now : null;
      await ctx.tx.run('UPDATE ledger_accounts SET archived_at = ?, updated_at = ? WHERE id = ?', [archivedAt, now, id]);
      ctx.touch('ledger_accounts');
      await recordConfig(ctx, workspaceId, id, archived ? 'audit.books.archive' : 'audit.books.unarchive', { code: account.code, name: account.name },
        [{ entityId: id, path: 'archived_at', old: account.archivedAt, new: archivedAt }, ...changes]);
      return toCatalogAccount(chart, { ...account, archivedAt, stored: true });
    });

  // ── Enlaces ──

  const LINK_KINDS = { account: 'money', option_in: 'option', option_out: 'option', tax_in: 'tax', tax_out: 'tax' } as const;
  const linkRef = (source: LinkSource, id: Id): LinkedRef => {
    const to = LINK_KINDS[source];
    return to === 'money' ? { to, id } : { to, id, direction: source.endsWith('_in') ? 'in' : 'out' };
  };
  /** El primer día que admite cambios, si algo está cerrado. */
  const openFrom = async (tx: SqlExecutor, workspaceId: Id): Promise<IsoDate | null> => {
    const closed = await closedThrough(tx, workspaceId);
    return closed === null ? null : addDays(closed, 1);
  };
  /** Los enlaces se enseñan como están para lo que se anote ahora: hoy o, si se cerró más allá, el primer día abierto. */
  const linkDate = (open: IsoDate | null): IsoDate => {
    const today = deps.clock.today();
    return open !== null && open > today ? open : today;
  };
  function viewLink(chart: Chart, source: LinkSource, sourceId: Id, date: IsoDate): LinkView {
    const kind = LINK_KINDS[source];
    const { account, how, since } = chart.linkOf(linkRef(source, sourceId), date);
    const label = kind === 'money' ? chart.money.get(sourceId)!.name : kind === 'tax' ? chart.taxes.get(sourceId)!.name : chart.categories.get(sourceId)!.label;
    return { source, sourceId, label, active: kind !== 'option' || chart.categories.get(sourceId)!.active, target: refOf(account), how, since };
  }

  // ── Asientos ──

  const toAdjustment = (chart: Chart, workspaceId: Id, j: JournalRow): Adjustment => ({
    ...j, workspaceId, lines: j.lines.map(({ ledgerAccountId, ...l }) => ({ ...refOf(chart.byId.get(ledgerAccountId)!), ...l })),
  });
  const workspaceOfEntry = async (id: Id): Promise<Id> => {
    const row = await deps.driver.get<{ workspace_id: string }>('SELECT workspace_id FROM journal_entries WHERE id = ?', [id]);
    if (row === undefined) throw new DomainError('not_found', { entity: 'journal_entry', id });
    return row.workspace_id;
  };
  const requireEntry = async (tx: SqlExecutor, id: Id): Promise<JournalRow> => {
    const [entry] = await readJournal(tx, 'j.id = ?', [id]);
    if (entry === undefined) throw new DomainError('not_found', { entity: 'journal_entry', id });
    return entry;
  };

  // ── Mayor ──

  function toLedgerLines(raw: readonly RawLedgerLine[], sign: 1 | -1, running: Minor): { lines: LedgerLine[]; running: Minor } {
    const lines = raw.map((l): LedgerLine => {
      running += sign * l.minor;
      return {
        key: l.key, date: l.date, memo: l.memo, account: refOf(l.account), debitMinor: l.minor > 0 ? l.minor : 0, creditMinor: l.minor < 0 ? -l.minor : 0,
        balanceMinor: running === 0 ? 0 : running, against: l.against, source: l.source,
      };
    });
    return { lines, running };
  }

  return {
    // ── Catálogo ──
    catalog: (workspaceId) =>
      read(workspaceId, async (_tx, { chart }) => ({ workspaceId, kind: chart.kind, started: chart.started, accounts: chart.accounts.map((a) => toCatalogAccount(chart, a)) })),

    createAccount: (input) =>
      change(input.workspaceId, 'books.createAccount', async (ctx, { chart }, store) => {
        if (!LEDGER_CLASSES.includes(input.class)) throw new DomainError('ledger_code_invalid', { class: input.class, reason: 'class' });
        const name = checkName(input.name);
        const code = input.code === undefined ? nextCode(DEFAULT_PREFIX[input.class], chart.accounts.map((a) => a.code)) : checkCode(chart, input.code, input.class, null);
        const changes = await store();
        const account: BookAccount = { id: ctx.ids.next(), workspaceId: input.workspaceId, code, name, class: input.class, systemKey: null, archivedAt: null, stored: true, moneyAccountIds: [] };
        const record = accountRecord(account, ctx.clock.now().toISOString());
        await ctx.tx.run(insertSql('ledger_accounts'), recordValues('ledger_accounts', record));
        ctx.touch('ledger_accounts');
        await recordConfig(ctx, input.workspaceId, account.id, 'audit.books.create', { code, name }, [{ entityId: account.id, path: '*', new: record }, ...changes]);
        return { ...account, locked: false, postable: true };
      }),

    updateAccount: (workspaceId, id, patch) =>
      change(workspaceId, 'books.updateAccount', async (ctx, { chart }, store) => {
        const account = requireAccount(chart, id);
        const next = {
          ...account,
          ...(patch.code === undefined ? {} : { code: checkCode(chart, patch.code, account.class, id) }),
          ...(patch.name === undefined ? {} : { name: checkName(patch.name) }),
        };
        if (next.code === account.code && next.name === account.name) return toCatalogAccount(chart, account);
        const changes = await store();
        await ctx.tx.run('UPDATE ledger_accounts SET code = ?, name = ?, updated_at = ? WHERE id = ?', [next.code, next.name, ctx.clock.now().toISOString(), id]);
        ctx.touch('ledger_accounts');
        await recordConfig(ctx, workspaceId, id, 'audit.books.edit', { code: next.code, name: next.name }, [
          ...(['code', 'name'] as const).filter((k) => next[k] !== account[k]).map((k) => ({ entityId: id, path: k, old: account[k], new: next[k] })), ...changes,
        ]);
        return toCatalogAccount(chart, { ...next, stored: true });
      }),

    archiveAccount: (workspaceId, id) => setArchived(workspaceId, id, true),
    unarchiveAccount: (workspaceId, id) => setArchived(workspaceId, id, false),

    suggestCode: (workspaceId, near) =>
      read(workspaceId, async (_tx, { chart }) => {
        const codes = chart.accounts.map((a) => a.code);
        if ('class' in near) return nextCode(DEFAULT_PREFIX[near.class], codes);
        const { code } = requireAccount(chart, near.accountId);
        return nextCode(code.includes('.') ? code.slice(0, code.lastIndexOf('.')) : code, codes);
      }),

    links: (workspaceId) =>
      read(workspaceId, async (tx, { chart }) => {
        const date = linkDate(await openFrom(tx, workspaceId));
        const sides = (appliesTo: 'both' | 'in' | 'out') => (appliesTo === 'both' ? (['in', 'out'] as const) : [appliesTo]);
        return [
          ...[...chart.money.keys()].map((id) => viewLink(chart, 'account', id, date)),
          ...[...chart.categories.values()].filter((c) => c.mergedIntoId === null).flatMap((c) => sides(c.appliesTo).map((d) => viewLink(chart, `option_${d}`, c.id, date))),
          ...[...chart.taxes.keys()].flatMap((id) => sides('both').map((d) => viewLink(chart, `tax_${d}`, id, date))),
        ];
      }),

    link: ({ workspaceId, source: asked, sourceId: given, ledgerAccountId }) =>
      change(workspaceId, 'books.link', async (ctx, { chart }, store) => {
        const kind = LINK_KINDS[asked];
        if (kind === undefined) throw new DomainError('not_found', { entity: 'link_source', id: asked });
        const sourceId = kind === 'option' ? canonicalOf(chart.categories, given) : given;
        const known = kind === 'money' ? chart.money : kind === 'tax' ? chart.taxes : chart.categories;
        if (!known.has(sourceId)) throw new DomainError('not_found', { entity: kind === 'money' ? 'account' : kind === 'tax' ? 'tax' : 'category', id: sourceId });
        // Una categoría de un solo sentido tiene un solo enlace: sus devoluciones van a la misma cuenta.
        const natural = kind === 'option' ? naturalDirection(chart.categories.get(sourceId)!) : null;
        const source: LinkSource = natural === null ? asked : `option_${natural}`;
        const open = await openFrom(ctx.tx, workspaceId);
        const date = linkDate(open);
        const before = viewLink(chart, source, sourceId, date);
        if (ledgerAccountId === null ? before.how !== 'explicit' : before.how === 'explicit' && before.target.accountId === ledgerAccountId) return before;
        if (ledgerAccountId !== null) {
          const target = requireAccount(chart, ledgerAccountId);
          if (target.archivedAt !== null) throw new DomainError('account_archived', { ledgerAccountId });
          if (kind === 'money') {
            const expected = chart.money.get(sourceId)!.type === 'card' ? 'liability' : 'asset';
            if (target.class !== expected) throw new DomainError('ledger_class_mismatch', { ledgerAccountId, expected, class: target.class });
            // Una cuenta de dinero solo recibe dinero: así su saldo es el de la caja o el banco.
            if (target.moneyAccountIds.length === 0) {
              const posted = isEngineKey(target.systemKey) || !isArchivable(chart, target) ? { n: 1 } : await ctx.tx.get('SELECT 1 AS n FROM journal_lines WHERE ledger_account_id = ? LIMIT 1', [target.id]);
              if (posted !== undefined) throw new DomainError('ledger_account_in_use', { ledgerAccountId });
            }
          } else if (target.moneyAccountIds.length > 0) throw new DomainError('ledger_account_locked', { ledgerAccountId });
        }
        const changes = await store();
        await changeLink(ctx, chart, source, linkRef(source, sourceId), ledgerAccountId, open);
        const after = viewLink((await loadBooks(ctx.tx, workspaceId)).chart, source, sourceId, date);
        await recordConfig(ctx, workspaceId, after.target.accountId, 'audit.books.link', { label: after.label, code: after.target.code, name: after.target.name }, [
          { entityId: sourceId, path: `link:${source}`, old: before.how === 'explicit' ? before.target.accountId : null, new: ledgerAccountId },
          ...(after.since === null ? [] : [{ entityId: sourceId, path: `link:${source}:from`, new: after.since }]), ...changes,
        ]);
        return after;
      }),

    // ── Libros ──
    journal: (workspaceId, opts = {}) =>
      read(workspaceId, async (tx, books) => {
        const { from, to } = rangeOf(books, opts);
        const sources = [...new Set(opts.sources ?? (['movements', 'debts', 'adjustments'] as const))].sort();
        const types = new Set<HeadType>(sources.flatMap((s): HeadType[] => (s === 'movements' ? ['movement'] : s === 'debts' ? ['debt', 'settlement'] : ['journal'])));
        const signature = `journal|${workspaceId}|${from ?? ''}|${to}|${sources.join(',')}`;
        const at = decodeCursor(opts.cursor, signature, 'sssn');
        const position = at === null ? 0 : (at[3] as number);
        const { entries, after } = await readEntries(tx, books, {
          from: from ?? FIRST_DAY, to, after: at === null ? null : (at.slice(0, 3) as unknown as Place), position, limit: pageSize(opts.limit, PAGE), types,
        });
        return { ...headerOf(books), basis: 'accrual', from, to, entries, nextCursor: after === null ? null : encodeCursor(signature, [...after, position + entries.length]) };
      }),

    ledger: (workspaceId, opts) =>
      read(workspaceId, async (tx, books) => {
        const { chart, scope, settlements } = books;
        const { from, to } = rangeOf(books, opts);
        const accounts = [...new Set(opts.accountIds)].map((id) => requireAccount(chart, id));
        const target = new Set(accounts.map((a) => a.id));
        const debitNature = accounts[0] === undefined ? true : isDebitNature(accounts[0]);
        const sign = debitNature ? 1 : -1;
        const cashIds = opts.cashOnly ? new Set(cashAccountIds(chart, to)) : null;
        const loans = opts.loans ?? null;
        const signature = `ledger|${workspaceId}|${from ?? ''}|${to}|${[...target].sort().join(',')}|${cashIds !== null}|${loans}`;
        const at = decodeCursor(opts.cursor, signature, 'sssnnnn');

        // El saldo inicial y los totales se suman una vez; las páginas siguientes los traen en el cursor.
        let opening: Minor;
        let moved: AccountSum;
        if (at !== null) {
          opening = at[4] as number;
          moved = { debitMinor: at[5] as number, creditMinor: at[6] as number };
        } else {
          const total: Sums = new Map();
          if (cashIds === null) {
            const { buckets } = await sumBook(tx, scope, chart, settlements, { to, cuts: from === null ? [] : [from], accounts: target });
            opening = from === null ? 0 : accounts.reduce((s, a) => s + netOf(buckets[0]!.get(a.id)), 0) * sign;
            for (const a of accounts) {
              const sum = buckets.at(-1)!.get(a.id);
              if (sum?.debitMinor) addPosting(total, { id: 'all' }, sum.debitMinor);
              if (sum?.creditMinor) addPosting(total, { id: 'all' }, -sum.creditMinor);
            }
          } else {
            opening = 0;
            const slots = slotsFor(chart, { from: from ?? FIRST_DAY, to });
            const cells = await readFlowCells(tx, scope, { from: from ?? FIRST_DAY, to, cuts: slots.cuts });
            for (const p of cashPostings(chart, { cells, slots }, cashIds, to)) {
              if (target.has(p.account.id) && (loans === null || p.loan === null || p.loan === loans)) addPosting(total, { id: 'all' }, p.minor);
            }
          }
          moved = total.get('all') ?? { debitMinor: 0, creditMinor: 0 };
        }
        const page = await readLedgerLines(tx, books, {
          accountIds: target, from: from ?? FIRST_DAY, to, after: at === null ? null : (at.slice(0, 3) as unknown as Place), limit: pageSize(opts.limit, PAGE), cash: cashIds, loans,
        });
        const { lines, running } = toLedgerLines(page.lines, sign, at === null ? opening : (at[3] as number));
        const net = sign * netOf(moved);
        const closing = opening + net;
        return {
          ...headerOf(books), basis: cashIds === null ? 'accrual' : 'cash', from, to, accounts: accounts.map((a) => ({ ...refOf(a), class: a.class })), debitNature,
          openingMinor: opening === 0 ? 0 : opening, ...moved, netMinor: net === 0 ? 0 : net, closingMinor: closing === 0 ? 0 : closing, lines,
          nextCursor: page.after === null ? null : encodeCursor(signature, [...page.after, running, opening, moved.debitMinor, moved.creditMinor]),
        };
      }),

    trialBalance: (workspaceId, opts = {}) => read(workspaceId, (tx, books) => trial(tx, books, rangeOf(books, opts))),
    incomeStatement: (workspaceId, opts = {}) => read(workspaceId, (tx, books) => income(tx, books, rangeOf(books, opts), opts.compare)),
    balanceSheet: (workspaceId, opts = {}) =>
      read(workspaceId, (tx, books) => {
        const range = closingOf(books, opts);
        return balance(tx, books, range.to, opts.compareTo === undefined ? null : opts.compareTo === 'last_year' ? yearBefore(range) : checkDate(opts.compareTo, 'compareTo'));
      }),
    cashFlow: (workspaceId, opts = {}) =>
      read(workspaceId, (tx, books) => {
        const range = rangeOf(books, opts);
        return cash(tx, books, { ...range, from: range.from ?? FIRST_DAY }, opts.compare);
      }),
    fiscalYear: (workspaceId, date) =>
      read(workspaceId, async (_tx, { fiscalYearStart: startMonth }) => {
        const current = fiscalYearOf(date === undefined ? deps.clock.today() : checkDate(date, 'date'), startMonth);
        return { startMonth, current, previous: fiscalYearOf(addDays(current.from, -1), startMonth) };
      }),

    pack: (workspaceId, opts = {}) =>
      read(workspaceId, async (tx, books) => {
        const range = rangeOf(books, opts);
        const from = range.from ?? FIRST_DAY;
        const { to } = range;
        const balanceTrial = await trial(tx, books, { from, to });
        const entries: BookEntry[] = [];
        for (let after: Place | null = null; ; ) {
          const page = await readEntries(tx, books, { from, to, after, position: entries.length, limit: MAX_PAGE, types: new Set<HeadType>(['movement', 'debt', 'settlement', 'journal']) });
          for (const e of page.entries) entries.push(e); // sin spread: pueden ser muchas
          after = page.after;
          if (after === null) break;
        }
        // El mayor sale del diario ya leído: volver a la base por cada cuenta costaría una pasada por cuenta.
        const ledgers = new Map<Id, { sign: 1 | -1; book: LedgerBook }>();
        for (const row of balanceTrial.rows) {
          const account = books.chart.byId.get(row.accountId)!;
          const sign = isDebitNature(account) ? 1 : -1;
          const opening = sign * (row.openingDebitMinor - row.openingCreditMinor);
          const closing = sign * (row.closingDebitMinor - row.closingCreditMinor);
          ledgers.set(account.id, {
            sign,
            book: {
              ...headerOf(books), basis: 'accrual', from, to, accounts: [{ ...refOf(account), class: account.class }], debitNature: sign === 1, openingMinor: opening === 0 ? 0 : opening,
              debitMinor: row.debitMinor, creditMinor: row.creditMinor, netMinor: closing - opening, closingMinor: closing === 0 ? 0 : closing, lines: [], nextCursor: null,
            },
          });
        }
        for (const e of entries) {
          e.lines.forEach((l, i) => {
            const { book, sign } = ledgers.get(l.accountId)!;
            const against = e.lines.filter((o) => o.debitMinor > 0 !== l.debitMinor > 0).map(({ accountId, code, name }) => ({ accountId, code, name }));
            book.lines.push({
              key: `${e.key}:${i}`, date: e.date, memo: l.note === '' ? e.memo : `${e.memo}: ${l.note}`, account: { accountId: l.accountId, code: l.code, name: l.name },
              debitMinor: l.debitMinor, creditMinor: l.creditMinor, balanceMinor: (book.lines.at(-1)?.balanceMinor ?? book.openingMinor) + sign * (l.debitMinor - l.creditMinor),
              against: [...new Map(against.map((a) => [a.accountId, a])).values()], source: l.source,
            });
          });
        }
        return {
          trialBalance: balanceTrial,
          incomeStatement: await income(tx, books, { ...range, from }, opts.compare),
          balanceSheet: await balance(tx, books, to, opts.compare === undefined ? null : yearBefore(range)),
          cashFlow: await cash(tx, books, { ...range, from }, opts.compare),
          journal: { ...headerOf(books), basis: 'accrual', from, to, entries, nextCursor: null },
          ledgers: [...ledgers.values()].map((l) => l.book),
        };
      }),

    async issueCode(workspaceId, { trialBalance: { from: start, to, rows } }, title) {
      const from = start ?? FIRST_DAY;
      const recipe = reports.preset('summary', { from, to });
      const { totals, statement } = await reports.build(workspaceId, recipe, { exact: true });
      return issueVerificationCode(deps, { workspaceId, kind: 'report', title, content: { recipe, totals, statement, books: { from, to, accounts: trialFigures(rows) } } });
    },

    check: (workspaceId, opts = {}) => read(workspaceId, (tx, books) => checkBooks(tx, books, closingOf(books, opts).to)),

    // ── Asientos de ajuste ──
    adjust: (input) =>
      change(input.workspaceId, 'books.adjust', async (ctx, { chart }, store) => {
        const { workspaceId } = input;
        const entry = checkEntry(chart, await closedThrough(ctx.tx, workspaceId), input);
        const catalog = await store();
        const copy = await insertEntry(ctx, workspaceId, ctx.ids.next(), input.date, entry);
        await ctx.audit.record(ctx.tx, {
          workspaceId, action: 'journal', entityType: 'journal_entry', entityId: copy.id, accountId: null, batchId: null, message: 'audit.books.entry',
          params: { number: copy.number, memo: copy.memo, date: copy.date, totalMinor: copy.total_minor }, changes: [{ entityId: copy.id, path: '*', new: copy }, ...catalog],
        });
        return toAdjustment(chart, workspaceId, await requireEntry(ctx.tx, copy.id));
      }),

    async voidAdjustment(id, reason) {
      const text = typeof reason === 'string' ? reason.trim() : '';
      if (text === '') throw new DomainError('reason_required');
      assertMaxLength(text, MAX_NOTES_LENGTH, 'notes');
      const workspaceId = await workspaceOfEntry(id);
      return change(workspaceId, 'books.voidAdjustment', async (ctx, { chart }) => {
        const entry = await requireEntry(ctx.tx, id);
        if (entry.voidedAt !== null) throw new DomainError('already_voided', { id });
        assertOpenDates(await closedThrough(ctx.tx, workspaceId), [entry.date]);
        const at = ctx.clock.now().toISOString();
        await ctx.tx.run('UPDATE journal_entries SET voided_at = ?, void_reason = ? WHERE id = ?', [at, text, id]);
        ctx.touch('journal_entries');
        await ctx.audit.record(ctx.tx, {
          workspaceId, action: 'journal', entityType: 'journal_entry', entityId: id, accountId: null, batchId: null, message: 'audit.books.void',
          params: { number: entry.number, memo: entry.memo, reason: text }, changes: [{ entityId: id, path: 'voided', old: null, new: { voided_at: at, void_reason: text } }],
        });
        return toAdjustment(chart, workspaceId, { ...entry, voidedAt: at, voidReason: text });
      });
    },

    adjustments: (workspaceId, opts = {}) =>
      read(workspaceId, async (tx, { chart }) => {
        const rows = await readJournal(tx, `j.workspace_id = ? AND j.date BETWEEN ? AND ? ${opts.includeVoided ? '' : 'AND j.voided_at IS NULL'} ORDER BY j.date DESC, j.number DESC LIMIT ?`, [
          workspaceId, opts.from === undefined ? FIRST_DAY : checkDate(opts.from, 'from'), opts.to === undefined ? '9999-12-31' : checkDate(opts.to, 'to'), pageSize(opts.limit, 200),
        ]);
        return rows.map((r) => toAdjustment(chart, workspaceId, r));
      }),
    async adjustment(id) {
      const workspaceId = await workspaceOfEntry(id);
      return read(workspaceId, async (tx, { chart }) => toAdjustment(chart, workspaceId, await requireEntry(tx, id)));
    },
    async draftFrom(id, as) {
      const workspaceId = await workspaceOfEntry(id);
      const entry = await requireEntry(deps.driver, id);
      const next = addMonths(entry.date, 1);
      const endOfMonth = monthRange(monthKey(entry.date)).to === entry.date;
      const reverse = as === 'reverse';
      return {
        workspaceId,
        // Un asiento de fin de mes se repite a fin de mes, aunque el siguiente sea más corto o más largo.
        date: reverse ? monthRange(monthKey(next)).from : endOfMonth ? monthRange(monthKey(next)).to : next,
        memo: reverse ? `Reverso del asiento ${entry.number}: ${entry.memo}` : entry.memo,
        lines: entry.lines.map((l) => ({ ledgerAccountId: l.ledgerAccountId, debitMinor: reverse ? l.creditMinor : l.debitMinor, creditMinor: reverse ? l.debitMinor : l.creditMinor, note: l.note })),
      };
    },
  };
}
