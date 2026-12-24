// Definiciones puras de las consultas compartidas: clave, tablas de las que dependen y llamada al núcleo.
// Los hooks (hooks.ts) las pasan a useCuadraQuery; las pruebas las ejecutan contra una fachada falsa.
// Convención de clave: [nombre, workspaceId | undefined, ...parámetros]. El segundo elemento lo lee la invalidación
// por eventos (CuadraProvider.isAffected): `undefined` = consulta global, la afecta cualquier espacio.
import type {
  Cuadra,
  DateRange,
  EntityRef,
  GroupBy,
  Id,
  Profile,
  IsoDate,
  SearchInput,
  SearchRef,
  TableName,
  TryingChange,
  TxFilter,
  TxKind,
  TxSort,
  ViewRecipe,
  Actor,
  AuditAction,
  DashboardOptions,
} from '../../core';
import { dueNow } from './agendaBlock';
import { profileOf } from './spaceProfile';
import type { PagedQueryDef, QueryDef } from './useCuadraQuery';

export type { PagedQueryDef, QueryDef } from './useCuadraQuery';

export const def = <T>(key: readonly unknown[], tables: TableName[], fn: (c: Cuadra) => Promise<T>): QueryDef<T> => ({ key, tables, fn });

/**
 * Deja pasar antes a las consultas que se piden en el mismo pintado. SQLite atiende de una en una, y la lista de
 * espacios (selector y paleta) suma el libro entero: sin esto, el saldo del Inicio esperaba detrás de ella.
 */
const yieldTurn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

// Las tablas de las que sale cada consulta, por temas. `queryTables.test.ts` las ejecuta todas y compara: la que se
// lea y no se declare deja su pantalla con lo de antes.

/** Junta grupos sin repetir. */
export const tablesOf = (...groups: ReadonlyArray<TableName | readonly TableName[]>): TableName[] => [...new Set(groups.flat())];

/** Los campos del espacio y sus opciones: lo que da nombre a lo anotado. */
export const FIELD_TABLES: readonly TableName[] = ['fields', 'field_options'];
/** El impuesto de cada línea. */
export const TAX_TABLES: readonly TableName[] = ['taxes', 'transaction_taxes'];
const INVOICE_TABLES: readonly TableName[] = ['invoices', 'invoice_payments'];
/** Un cierre y el código con que se comprueba su papel. */
export const CLOSING_TABLES: TableName[] = ['period_closings', 'verification_codes', 'accounts'];
/** Un movimiento suelto, como lo pinta su ficha: sus valores, su compra dividida, su impuesto y si ya se concilió. */
export const TX_ONE_TABLES: TableName[] = ['transactions', 'transaction_field_values', 'transaction_groups', 'transaction_taxes', 'statements', 'statement_items'];

/** Lo que cambia el contenido de un listado o total de movimientos, con cualquier filtro. */
export const TX_TABLES: TableName[] = tablesOf(
  TX_ONE_TABLES, 'accounts', FIELD_TABLES, TAX_TABLES, 'batches',
  'workspaces', 'settings', // la moneda, y en qué día empiezan el mes y la semana
);
/** Con qué puede estar ligado un movimiento además de lo suyo: un comprobante, una deuda, un cobro, un arqueo, un fijo. */
export const LINKED_TABLES: readonly TableName[] = ['vouchers', 'voucher_links', 'debt_entries', 'invoice_payments', 'cash_counts', 'schedule_occurrences'];

/** Lo que además mira cada criterio. Sin él puesto, no cambia lo que sale, y declararlo haría releer de más. */
const CRITERIA_TABLES: Partial<Record<keyof TxFilter, readonly TableName[]>> = {
  hasAttachment: ['attachments'],
  text: ['contacts'], // lo escrito se busca también en el nombre legal y el documento de cada persona
  receiptMissing: ['vouchers', 'voucher_links', 'option_fiscal', 'debt_entries'],
  incomplete: ['cash_counts', 'debt_entries'],
  debtId: ['debt_entries'],
  invoiceId: ['invoice_payments', 'debt_entries'],
  scheduleId: ['schedule_occurrences'],
};
/** Las tablas de un listado o total con este filtro. */
export const filteredTables = (filter: TxFilter): TableName[] =>
  tablesOf(TX_TABLES, ...(Object.entries(CRITERIA_TABLES) as Array<[keyof TxFilter, readonly TableName[]]>).map(([key, tables]) => (filter[key] === undefined ? [] : tables)));

/** Lo que cambia lo apartado y, con ello, el disponible de las cuentas. */
export const GOAL_TABLES: TableName[] = ['goals', 'goal_moves'];

/** Lo que mueve la agenda y lo que sale de ella. */
export const UPCOMING_TABLES: TableName[] = tablesOf(
  'transactions', 'transaction_groups', 'accounts', 'schedules', 'schedule_field_values', 'schedule_occurrences', 'debts', 'debt_entries', 'card_terms', GOAL_TABLES, 'settings', 'workspaces',
  FIELD_TABLES, TAX_TABLES, INVOICE_TABLES,
  'period_closings', // lo cerrado deja de poderse registrar
);
/** Un conteo y con qué se compara. */
const CASH_TABLES: TableName[] = ['cash_counts', 'transactions', 'accounts'];
/** Una conciliación: lo del banco, lo del libro y lo que el libro propone para lo que falta. */
const STATEMENT_TABLES: TableName[] = tablesOf(
  'statements', 'statement_lines', 'statement_items', 'transactions', 'transaction_field_values', 'transaction_groups', 'accounts', 'schedules', 'schedule_field_values', 'schedule_occurrences', 'debts', 'debt_entries',
  FIELD_TABLES, TAX_TABLES, INVOICE_TABLES, 'period_closings', 'workspaces',
);
/** Lo que puede aparecer en «Relacionado» de cualquier cosa, o impedirle un cambio. */
const RELATED_TABLES: TableName[] = tablesOf(
  'transactions', 'transaction_groups', 'transaction_field_values', 'accounts', 'batches', 'schedules', 'schedule_occurrences', 'schedule_field_values', 'debts', 'debt_entries',
  INVOICE_TABLES, 'invoice_lines', TAX_TABLES, 'statements', 'statement_items', 'cash_counts', 'period_closings', 'goals', 'contacts', 'field_options', 'vouchers', 'voucher_links',
  // De qué cuenta vino o a cuál pasó.
  'audit_log',
);
/** De lo que sale un mes fiscal: casi todo lo que se anota. */
export const FISCAL_TABLES: TableName[] = tablesOf(
  TX_TABLES, 'fiscal_profiles', 'period_closings', 'vouchers', 'voucher_links', 'filings', 'fiscal_sequences', 'option_fiscal', 'contacts', 'debts', 'debt_entries', 'debt_entry_taxes', 'invoices', 'invoice_lines', 'invoice_payments',
);
/** Lo que mueve una deuda, una factura o la ficha de alguien. */
export const PEOPLE_TABLES: TableName[] = tablesOf(
  'contacts', FIELD_TABLES, 'debts', 'debt_entries', 'debt_entry_taxes', 'transactions', TAX_TABLES, 'transaction_field_values', 'transaction_groups', 'accounts',
  INVOICE_TABLES, 'invoice_lines', 'schedules', 'schedule_field_values', 'schedule_occurrences', 'statements', 'statement_items', 'period_closings', 'fiscal_profiles', 'workspaces', 'settings',
);
const SAN_TABLES: TableName[] = ['sans', 'san_members', 'san_payments', 'schedules', 'schedule_field_values', 'schedule_occurrences', 'transactions', 'accounts'];
/** De todo esto depende lo pendiente: fijos, deudas, facturas, saldos, lotes, cierres y revisiones. */
const ATTENTION_TABLES: TableName[] = tablesOf(
  TX_TABLES, LINKED_TABLES, GOAL_TABLES, 'schedules', 'schedule_field_values', 'debts', 'card_terms', 'invoices', 'period_closings', 'signal_reviews', 'questions', 'question_items',
  'fiscal_profiles', 'filings', 'agent_proposals',
  'audit_log', // con qué suma se aceptó un lote descuadrado de antes
);

/** Todo lo que puede cambiar un resultado de Buscar. */
export const SEARCH_TABLES: TableName[] = tablesOf(
  'transactions', 'transaction_field_values', 'transaction_groups', 'accounts', FIELD_TABLES, TAX_TABLES, 'contacts', 'batches', INVOICE_TABLES, 'invoice_lines',
  'debts', 'debt_entries', 'schedules', 'schedule_field_values', 'schedule_occurrences', 'subscriptions', 'goals', 'goal_moves', 'sans', 'san_members', 'san_payments',
  'saved_views', 'statements', 'statement_items', 'vouchers', 'voucher_links', 'workspaces', 'settings',
);

export interface TxPage {
  limit?: number;
  cursor?: string;
  sort?: TxSort;
}

/** El tipo de la mayoría de lo último anotado; empatado, salida. Así un cobro suelto no cambia con qué se abre mañana. */
export const usualKind = (recent: readonly TxKind[]): 'income' | 'expense' => (recent.filter((k) => k === 'income').length * 2 > recent.length ? 'income' : 'expense');

export const queryDefs = {
  workspaces: (opts?: { includeArchived?: boolean }) =>
    def(['workspaces.list', undefined, opts?.includeArchived ?? false], ['workspaces', 'accounts', 'transactions'], async (c) => {
      await yieldTurn();
      return c.workspaces.list(opts);
    }),
  /** Los libros de ejemplo que aún están por llegar (services/demo.ts). */
  demoPending: () => def(['demo.pending', undefined], ['settings'], (c) => c.demo.pending()),
  workspace: (id: Id) => def(['workspaces.get', id], ['workspaces'], (c) => c.workspaces.get(id)),
  /** Lo que el espacio y su plantilla deciden sobre el marco: módulos, orden, barra del móvil y tarjetas de Inicio. */
  spaceProfile: (ws: Id) =>
    def(['space.profile', ws], ['workspaces', 'settings'], async (c) =>
      profileOf(await c.workspaces.get(ws), c.templates.list(), await c.settings.allWs(ws)),
    ),
  accounts: (ws: Id, opts?: { includeArchived?: boolean; asOf?: IsoDate }) =>
    def(['accounts.list', ws, opts?.includeArchived ?? false, opts?.asOf ?? null], ['accounts', 'transactions', ...GOAL_TABLES, 'workspaces'], (c) =>
      c.accounts.list(ws, opts),
    ),
  /** Las cuentas con lo que hay que saber de cada una: qué queda disponible, si alcanza y cuándo se contó o se concilió. */
  accountsOverview: (ws: Id) => def(['accounts.overview', ws], [...UPCOMING_TABLES, 'cash_counts', 'statements'], (c) => c.accounts.overview(ws)),
  archiveCheck: (ws: Id, accountId: Id) => def(['accounts.archiveCheck', ws, accountId], [...UPCOMING_TABLES, 'statements'], (c) => c.accounts.archiveCheck(accountId)),
  cashExpected: (ws: Id, accountId: Id) => def(['cash.expected', ws, accountId], tablesOf(CASH_TABLES, GOAL_TABLES, 'workspaces'), (c) => c.cash.expected(accountId)),
  /** Lo contado frente al libro, sin guardar. */
  cashCompare: (ws: Id, accountId: Id, countedMinor: number) => def(['cash.compare', ws, accountId, countedMinor], tablesOf(CASH_TABLES, GOAL_TABLES, FIELD_TABLES, 'transaction_field_values', 'debts', 'debt_entries', 'taxes', 'period_closings', 'workspaces'), (c) => c.cash.compare(accountId, countedMinor)),
  cashExplain: (ws: Id, accountId: Id, differenceMinor: number) => def(['cash.explain', ws, accountId, differenceMinor], CASH_TABLES, (c) => c.cash.explain(accountId, differenceMinor)),
  cashDeposit: (ws: Id, accountId: Id) => def(['cash.deposit', ws, accountId], CASH_TABLES, (c) => c.cash.deposit(accountId)),
  cashCount: (ws: Id, id: Id) => def(['cash.get', ws, id], CASH_TABLES, (c) => c.cash.get(id)),
  cashCounts: (ws: Id, accountId: Id) => def(['cash.list', ws, accountId], CASH_TABLES, (c) => c.cash.list(ws, { accountId })),
  statement: (ws: Id, id: Id) => def(['reconciliation.get', ws, id], STATEMENT_TABLES, (c) => c.reconciliation.get(id)),
  /** Con qué se puede emparejar a mano una línea del banco. */
  statementCandidates: (ws: Id, id: Id, lineId: Id, opts: { text: string; limit: number }) =>
    def(['reconciliation.candidates', ws, id, lineId, opts], tablesOf('statements', 'statement_lines', 'statement_items', 'transactions', 'transaction_field_values', 'accounts', FIELD_TABLES, 'contacts', 'workspaces', 'settings'), (c) => c.reconciliation.candidates(id, lineId, opts)),
  openStatement: (ws: Id, accountId: Id) => def(['reconciliation.current', ws, accountId], STATEMENT_TABLES, (c) => c.reconciliation.current(accountId)),
  statements: (ws: Id, accountId: Id) => def(['reconciliation.history', ws, accountId], ['statements', 'statement_lines', 'statement_items', 'accounts'], (c) => c.reconciliation.history(accountId)),
  /** Lo que tiene alrededor una cosa y lo que no se le puede hacer. */
  relations: (ws: Id, ref: EntityRef) => def(['relations.of', ws, ref.type, ref.id], RELATED_TABLES, (c) => c.relations.of(ref)),
  balances: (ws: Id, opts?: { asOf?: IsoDate }) =>
    def(['queries.balances', ws, opts?.asOf ?? null], ['accounts', 'transactions', ...GOAL_TABLES], (c) => c.queries.balances(ws, opts)),
  balanceSeries: (ws: Id, input: { accountIds?: Id[]; period: DateRange; unit: 'day' | 'month' }) =>
    def(['queries.balanceSeries', ws, input], ['accounts', 'transactions'], (c) => c.queries.balanceSeries(ws, input)),
  fields: (ws: Id, opts?: { includeInactive?: boolean }) =>
    def(['fields.list', ws, opts?.includeInactive ?? false], tablesOf(FIELD_TABLES, 'workspaces'), (c) => c.fields.list(ws, opts)),
  fieldDimensions: (ws: Id) => def(['fields.dimensions', ws], tablesOf(FIELD_TABLES, 'workspaces'), (c) => c.fields.dimensions(ws)),
  formSchema: (ws: Id, kind: 'income' | 'expense' | 'transfer') =>
    def(['fields.formSchema', ws, kind], tablesOf(FIELD_TABLES, 'workspaces'), (c) => c.fields.formSchema(ws, kind)),
  /** Con qué abre Nuevo: lo que el espacio decidió o, si no, lo que más se anota. Y los campos que exige. */
  captureDefaults: (ws: Id) =>
    def(['capture.defaults', ws], TX_TABLES, async (c) => {
      const s = await c.settings.allWs(ws);
      const recent = async () => (await c.queries.listTransactions(ws, { filter: { period: { preset: 'all' }, kinds: ['income', 'expense'] }, sort: { by: 'recorded_at', dir: 'desc' }, limit: 10 })).items;
      return {
        kind: s['capture.kind'] === 'last' ? usualKind((await recent()).map((r) => r.kind)) : s['capture.kind'],
        accountIds: [s['capture.accountId'], s['capture.lastAccountId']],
        required: s['capture.required'],
      };
    }),
  /** Buscar: lo que encuentra lo escrito. Sin espacio no se pide. */
  search: (ws: Id | undefined, input: SearchInput) => def(['search', ws, input], SEARCH_TABLES, (c) => c.search.find(ws!, input)),
  /** Lo último abierto en este aparato, como está ahora. */
  searchRecent: (ws: Id | undefined, refs: readonly SearchRef[]) => def(['search.recent', ws, refs], SEARCH_TABLES, (c) => c.search.lookup(ws!, refs)),
  searchFrequent: (ws: Id | undefined) => def(['search.frequent', ws], SEARCH_TABLES, (c) => c.search.frequent(ws!)),
  /** La fecha de un fijo que Buscar puede dar por hecha de un toque. */
  searchDue: (ws: Id, scheduleId: Id, today: IsoDate) => def(['search.due', ws, scheduleId, today], UPCOMING_TABLES, (c) => dueNow(c, ws, scheduleId, today)),
  namesakes: (ws: Id, input: Parameters<Cuadra['search']['namesakes']>[1]) => def(['search.namesakes', ws, input], TX_TABLES, (c) => c.search.namesakes(ws, input)),
  transactions: (ws: Id, filter: TxFilter, page: TxPage = {}) =>
    def(['transactions.list', ws, filter, page], filteredTables(filter), (c) =>
      c.queries.listTransactions(ws, {
        filter,
        ...(page.sort === undefined ? {} : { sort: page.sort }),
        ...(page.limit === undefined ? {} : { limit: page.limit }),
        ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
      }),
    ),
  /** La misma lista, por páginas que se van pidiendo («cargar más»). */
  transactionsInfinite: (ws: Id, filter: TxFilter, opts: { limit?: number; sort?: TxSort } = {}): PagedQueryDef<Awaited<ReturnType<Cuadra['queries']['listTransactions']>>> => ({
    key: ['transactions.infinite', ws, filter, opts],
    tables: filteredTables(filter),
    fn: (c, cursor) =>
      c.queries.listTransactions(ws, {
        filter,
        ...(opts.sort === undefined ? {} : { sort: opts.sort }),
        ...(opts.limit === undefined ? {} : { limit: opts.limit }),
        ...(cursor === undefined ? {} : { cursor }),
      }),
  }),
  transactionsByDay: (ws: Id, filter: TxFilter, page: Pick<TxPage, 'limit' | 'cursor'> = {}) =>
    def(['transactions.byDay', ws, filter, page], filteredTables(filter), (c) =>
      c.queries.listByDay(ws, {
        filter,
        ...(page.limit === undefined ? {} : { limit: page.limit }),
        ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
      }),
    ),
  transaction: (ws: Id, id: Id) =>
    def(['transactions.get', ws, id], TX_ONE_TABLES, (c) => c.transactions.get(id)),
  /** La compra dividida de la que es parte un movimiento, o null. */
  splitOf: (ws: Id, id: Id) =>
    def(['transactions.splitOf', ws, id], TX_ONE_TABLES, (c) => c.transactions.splitOf(id)),
  /** El comprobante de un movimiento, si tiene. */
  voucherOf: (ws: Id, transactionId: Id) =>
    def(['vouchers.of', ws, transactionId], ['vouchers', 'voucher_links', 'workspaces'], async (c) => ({ voucher: (await c.vouchers.list(ws, { target: { transactionId } }))[0] ?? null })),
  /** Con qué otros va el comprobante de un movimiento. */
  companionsOf: (ws: Id, transactionId: Id) =>
    def(['vouchers.companions', ws, transactionId], ['vouchers', 'voucher_links', 'transactions', 'debt_entries', 'period_closings'], (c) => c.vouchers.companions(transactionId)),
  /** También los que ya no se usan: para leer lo que llevan los movimientos de antes. */
  allTaxes: (ws: Id) => def(['taxes.list', ws, 'all'], ['taxes', 'workspaces'], (c) => c.taxes.list(ws, { includeInactive: true })),
  transactionHistory: (ws: Id, id: Id) =>
    def(['transactions.history', ws, id], ['transactions', 'transaction_field_values', 'audit_log'], (c) =>
      c.transactions.history(id),
    ),
  totals: (ws: Id, filter: TxFilter) =>
    def(['queries.totals', ws, filter], filteredTables(filter), (c) => c.queries.totals(ws, filter)),
  summary: (ws: Id, input: { filter: TxFilter; groupBy: GroupBy; split?: GroupBy }) =>
    def(['queries.summary', ws, input], filteredTables(input.filter), (c) => c.queries.summarize(ws, input)),
  /** Cuánto entró y salió en cada paso del periodo de un filtro, y en qué. */
  rhythm: (ws: Id, filter: TxFilter) => def(['rhythm.of', ws, filter], filteredTables(filter), (c) => c.rhythm.of(ws, filter)),
  rhythmSplit: (ws: Id, filter: TxFilter, groupBy: GroupBy, split?: GroupBy) =>
    def(['rhythm.split', ws, filter, groupBy, split ?? null], filteredTables(filter), (c) => c.rhythm.split(ws, { filter, groupBy, ...(split === undefined ? {} : { split }) })),
  home: (ws: Id, input?: { month?: string }) =>
    def(['queries.home', ws, input?.month ?? null], tablesOf(TX_TABLES, GOAL_TABLES), (c) => c.queries.home(ws, input)),
  /** Panel de escritorio completo en una llamada (queries.dashboard). */
  dashboard: (ws: Id, opts?: DashboardOptions) =>
    def(['queries.dashboard', ws, opts ?? null], tablesOf(TX_TABLES, GOAL_TABLES), (c) => c.queries.dashboard(ws, opts)),
  /** Lo pendiente, con lo pospuesto marcado. Una sola lectura por espacio: cada sitio toma su parte con `select` (hooks.useAttention). */
  attention: (ws: Id) =>
    def(['attention', ws], ATTENTION_TABLES, async (c) => {
      await yieldTurn(); // el marco la pide en todas las pantallas: primero, lo que la persona vino a ver
      return c.attention.list(ws, { snoozed: true });
    }),
  /** Cuánto espera en los demás espacios. Solo se pide al abrir Pendientes. Cambia con ellos: su clave no nombra espacio. */
  waiting: (except: Id) => def(['attention.waiting', undefined, except], ATTENTION_TABLES, (c) => c.attention.waiting({ except })),
  budget: (ws: Id, month?: string) =>
    def(['budgets.month', ws, month ?? null], tablesOf(TX_TABLES, 'budget_lines', 'schedules', 'schedule_field_values', 'schedule_occurrences', 'debts', 'debt_entries', 'card_terms', 'invoices', 'invoice_payments', 'period_closings'), (c) =>
      c.budgets.month(ws, month),
    ),
  goals: (ws: Id, opts?: { includeClosed?: boolean; accountId?: Id }) =>
    def(['goals.list', ws, opts ?? null], [...GOAL_TABLES, 'workspaces'], (c) => c.goals.list(ws, opts)),
  budgetProposal: (ws: Id, month: string) =>
    def(['budgets.propose', ws, month], tablesOf(TX_TABLES, 'budget_lines', 'schedule_occurrences', 'period_closings'), (c) => c.budgets.propose(ws, { from: 'median', month, direction: 'out' })),
  goalsOverview: (ws: Id) => def(['goals.overview', ws], [...GOAL_TABLES, 'accounts', 'transactions', 'workspaces'], (c) => c.goals.overview(ws)),
  goal: (ws: Id, id: Id) => def(['goals.get', ws, id], GOAL_TABLES, (c) => c.goals.get(id)),
  /** Fotos y PDF de un movimiento, sin su contenido (ese se pide de uno en uno). */
  attachments: (ws: Id, transactionId: Id) =>
    def(['attachments.list', ws, transactionId], ['attachments', 'transaction_groups', 'transactions'], (c) => c.attachments.list(transactionId)),
  attachmentUsage: () => def(['attachments.usage', undefined], ['attachments'], (c) => c.attachments.usage()),
  /** El contenido de una foto o un PDF. No cambia nunca (quitarlo lo saca de la lista): se lee una vez y no depende de nada. */
  attachmentFile: (ws: Id, id: Id) =>
    def(['attachments.read', ws, id], [], async (c) => {
      const { attachment, bytes } = await c.attachments.read(id);
      return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: attachment.mime });
    }),
  views: <K extends ViewRecipe['kind']>(ws: Id, kind: K) =>
    def(['views.list', ws, kind], tablesOf('saved_views', FIELD_TABLES, 'workspaces'), (c) => c.views.list(ws, kind)),
  audit: (
    ws: Id,
    input: { from?: IsoDate; to?: IsoDate; accountId?: Id; actions?: AuditAction[]; entityType?: string; assisted?: boolean; via?: Actor['via']; group?: Id; limit?: number; cursor?: string },
  ) => def(['audit.list', ws, input], ['audit_log'], (c) => c.audit.list(ws, input)),
  /** Qué pasará al deshacer un grupo, con lo que ya va en algo presentado. */
  undoOutlook: (ws: Id, group: Id) => def(['undo.outlook', ws, group], tablesOf('audit_log', FISCAL_TABLES), (c) => c.undo.outlook(ws, group)),
  /** null si el libro es de este equipo; si no, la marca de copia para revisar. */
  bookCopy: (ws: Id) => def(['reviews.copyOf', ws], ['settings', 'workspaces', 'audit_log'], (c) => c.reviews.copyOf(ws)),
  /** Lo que se devolvería al dueño del libro. */
  reviewDraft: (ws: Id) =>
    def(['reviews.draft', ws], tablesOf(TX_TABLES, 'questions', 'question_items', 'journal_entries', 'period_closings', 'audit_log'), (c) => c.reviews.draft(ws)),
  questionCounts: (ws: Id) => def(['questions.counts', ws], ['questions', 'question_items'], (c) => c.questions.counts(ws)),
  /** ¿Se ha preguntado algo en este libro, aunque ya esté cerrado? De ello depende que salga la pestaña de Preguntas. */
  anyQuestion: (ws: Id) => def(['questions.list', ws, 'any'], ['questions', 'question_items', 'transactions'], async (c) => (await c.questions.list(ws, { state: 'all' })).length > 0),
  /** El último cierre en pie: hasta ahí no se escribe. */
  closing: (ws: Id) => def(['closings.current', ws], CLOSING_TABLES, async (c) => ({ closing: await c.closings.current(ws) })),
  closingSuggestion: (ws: Id) => def(['closings.suggest', ws], ['period_closings', 'transactions', 'workspaces'], (c) => c.closings.suggest(ws)),
  /** Lo guardado de cada módulo («3 facturas»). */
  moduleUsage: (ws: Id) => def(['usage.byModule', ws], ['invoices', 'invoice_lines', 'vouchers', 'journal_entries', 'budget_lines', 'goals', 'subscriptions', 'schedules', 'sans'], (c) => c.usage.byModule(ws)),
  /** Lo contestado en las preguntas del principio; `profile` null si el espacio nació de otra manera. */
  profile: (ws: Id) => def(['profile.get', ws], ['settings'], async (c) => ({ profile: await c.profile.get(ws) })),
  /** Qué cambiaría al contestar esto. `modules`: los puestos, también los que vienen de la plantilla. */
  profilePreview: (ws: Id, next: Profile, modules: readonly string[]) =>
    def(['profile.preview', ws, next, modules], tablesOf('settings', FIELD_TABLES, 'accounts', 'transactions', 'transaction_field_values', 'schedule_field_values', 'budget_lines', 'taxes', 'period_closings', 'workspaces'), (c) => c.profile.preview(ws, next, { modules })),
  /** Lo que queda por poner tras contestarlas. */
  setupTasks: (ws: Id) =>
    def(['profile.tasks', ws], ['settings', 'accounts', 'transactions', 'field_options', 'schedules', 'schedule_field_values', 'subscriptions', 'card_terms', 'sans'], (c) => c.profile.tasks(ws)),
  /** `days`: hasta cuándo mirar si no hay un ingreso fijo por delante. */
  payday: (ws: Id, days?: number) => def(['payday.get', ws, days ?? null], UPCOMING_TABLES, (c) => c.payday.get(ws, days === undefined ? {} : { days })),
  schedules: (ws: Id) => def(['schedules.list', ws], UPCOMING_TABLES, (c) => c.schedules.list(ws, { includeEnded: true })),
  schedule: (ws: Id, id: Id) => def(['schedules.get', ws, id], UPCOMING_TABLES, (c) => c.schedules.get(id)),
  agenda: (ws: Id, range: { from: IsoDate; to: IsoDate }) => def(['schedules.agenda', ws, range], UPCOMING_TABLES, (c) => c.schedules.agenda(ws, range)),
  /** Lo que se repite en lo anotado y todavía no es un fijo. */
  scheduleIdeas: (ws: Id) => def(['schedules.suggest', ws], tablesOf(UPCOMING_TABLES, 'transaction_field_values'), (c) => c.schedules.suggest(ws)),
  /** Fechas pendientes que ya parecen anotadas a mano. */
  noted: (ws: Id) => def(['schedules.noted', ws], UPCOMING_TABLES, (c) => c.schedules.noted(ws)),
  /** Lo ya pagado o cobrado entre dos fechas. */
  settled: (ws: Id, range: { from: IsoDate; to: IsoDate }) =>
    def(['schedules.settled', ws, range], ['transactions', 'transaction_groups', 'accounts', 'schedule_occurrences', 'debts', 'debt_entries'], (c) => c.schedules.settled(ws, range)),
  forecast: (ws: Id, opts: { days: 30 | 60 | 90; trying?: TryingChange }) => def(['forecast.get', ws, opts], UPCOMING_TABLES, (c) => c.forecast.get(ws, opts)),
  monthlyFixed: (ws: Id) => def(['forecast.monthly', ws], UPCOMING_TABLES, (c) => c.forecast.monthly(ws)),
  /** Deudas sin saldar de un lado: las que un fijo puede ir pagando. */
  openDebts: (ws: Id, side: 'owe' | 'owed') => def(['debts.list', ws, side], UPCOMING_TABLES, (c) => c.debts.list(ws, { side })),
  /** Lo que se puede repartir ahora: un ingreso fijo recién llegado, o el que se diga. */
  allocation: (ws: Id, transactionId?: Id) =>
    def(['allocation.propose', ws, transactionId ?? null], UPCOMING_TABLES, (c) => c.allocation.propose(ws, transactionId === undefined ? {} : { transactionId })),
  subscriptions: (ws: Id) => def(['subscriptions.overview', ws], tablesOf(UPCOMING_TABLES, 'subscriptions'), (c) => c.subscriptions.overview(ws)),
  subscriptionIdeas: (ws: Id) => def(['subscriptions.suggest', ws], tablesOf(UPCOMING_TABLES, 'subscriptions', 'transaction_field_values'), (c) => c.subscriptions.suggest(ws)),
  smallSpend: (ws: Id, range: { from: IsoDate; to: IsoDate }, limit?: number) =>
    def(['smallSpend.get', ws, range, limit ?? null], tablesOf(TX_TABLES, 'schedule_occurrences'), (c) => c.smallSpend.get(ws, range, limit === undefined ? {} : { limit })),
  sans: (ws: Id, opts?: { includeClosed?: boolean }) => def(['sans.list', ws, opts?.includeClosed ?? false], SAN_TABLES, (c) => c.sans.list(ws, opts)),
  san: (ws: Id, id: Id) => def(['sans.get', ws, id], SAN_TABLES, (c) => c.sans.get(id)),
  /** Personas con lo que falta entre los dos; `totals` es de todo el espacio aunque se filtre. */
  contacts: (ws: Id, filter: Parameters<Cuadra['contacts']['list']>[1] = {}) => def(['contacts.list', ws, filter], PEOPLE_TABLES, (c) => c.contacts.list(ws, filter)),
  contact: (ws: Id, id: Id) => def(['contacts.get', ws, id], PEOPLE_TABLES, (c) => c.contacts.get(id)),
  contactStatement: (ws: Id, id: Id, opts: NonNullable<Parameters<Cuadra['contacts']['statement']>[1]> = {}) =>
    def(['contacts.statement', ws, id, opts], PEOPLE_TABLES, (c) => c.contacts.statement(id, opts)),
  /** Qué falta, cuándo y de quién: la cabecera de Personas y lo que toca hoy. */
  peopleOutlook: (ws: Id) => def(['contacts.outlook', ws], PEOPLE_TABLES, (c) => c.contacts.outlook(ws)),
  contactHabits: (ws: Id, id: Id) => def(['contacts.habits', ws, id], PEOPLE_TABLES, (c) => c.contacts.habits(id)),
  contactDuplicates: (ws: Id) => def(['contacts.duplicates', ws], PEOPLE_TABLES, (c) => c.contacts.duplicates(ws)),
  /** Cuánto falta para llegar a cero: la cabecera de Deudas, sus plazos y la ficha. */
  debtOutlook: (ws: Id) => def(['debts.outlook', ws], tablesOf(PEOPLE_TABLES, 'schedule_occurrences'), (c) => c.debts.outlook(ws)),
  debts: (ws: Id, opts: NonNullable<Parameters<Cuadra['debts']['list']>[1]> = {}) => def(['debts.list', ws, opts], PEOPLE_TABLES, (c) => c.debts.list(ws, opts)),
  debt: (ws: Id, id: Id) => def(['debts.get', ws, id], PEOPLE_TABLES, (c) => c.debts.get(id)),
  debtTotals: (ws: Id) => def(['debts.totals', ws], PEOPLE_TABLES, (c) => c.debts.totals(ws)),
  invoices: (ws: Id, filter: NonNullable<Parameters<Cuadra['invoices']['list']>[1]> = {}) => def(['invoices.list', ws, filter], PEOPLE_TABLES, (c) => c.invoices.list(ws, filter)),
  invoiceOutlook: (ws: Id, opts: { contactId?: Id } = {}) => def(['invoices.outlook', ws, opts], PEOPLE_TABLES, (c) => c.invoices.outlook(ws, opts)),
  invoice: (ws: Id, id: Id) => def(['invoices.get', ws, id], PEOPLE_TABLES, (c) => c.invoices.get(id)),
  /** El papel: con qué se pinta, se imprime y se hace el PDF. */
  invoiceDocument: (ws: Id, id: Id) => def(['invoices.document', ws, id], PEOPLE_TABLES, (c) => c.invoices.document(id)),
  invoiceDefaults: (ws: Id, input: NonNullable<Parameters<Cuadra['invoices']['defaults']>[1]>) => def(['invoices.defaults', ws, input], tablesOf(PEOPLE_TABLES, 'fiscal_sequences', 'option_taxes'), (c) => c.invoices.defaults(ws, input)),
  invoiceLines: (ws: Id, input: Parameters<Cuadra['invoices']['suggestLines']>[1]) => def(['invoices.suggestLines', ws, input], PEOPLE_TABLES, (c) => c.invoices.suggestLines(ws, input)),
  taxes: (ws: Id) => def(['taxes.list', ws], ['taxes', 'workspaces'], (c) => c.taxes.list(ws)),
  entityHistory: (ws: Id, entityType: string, id: Id) => def(['audit.forEntity', ws, entityType, id], ['audit_log', 'transactions'], (c) => c.audit.forEntity(entityType, id)),
  card: (ws: Id, accountId: Id) => def(['cards.get', ws, accountId], ['card_terms', 'accounts', 'transactions'], (c) => c.cards.get(accountId)),
  setting: <K extends Parameters<Cuadra['settings']['get']>[0]>(key: K) =>
    def(['settings.get', undefined, key], ['settings'], (c) => c.settings.get(key)),
  workspaceSetting: <K extends Parameters<Cuadra['settings']['getWs']>[1]>(ws: Id, key: K) =>
    def(['settings.getWs', ws, key], ['settings'], (c) => c.settings.getWs(ws, key)),
};
