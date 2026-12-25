// Fachada del núcleo (ARCHITECTURE.md 3.1): la única entrada que usa la UI. Une los servicios sobre un
// SqlDriver inyectado; no sabe qué adaptador hay debajo.
import { createCompose, type Bound, type Compose } from './compose';
import { createUndo, type UndoService } from './undo';
import { systemClock } from './dates';
import { createEventBus, type ChangeEvent } from './events';
import { gateDriver } from './gate';
import { defaultIdGen } from './ids';
import type { Clock, IdGen, SqlDriver, SqlDriverInfo } from './ports';
import { createAccountsService, type AccountsService } from './services/accounts';
import { createAllocationService, type AllocationService } from './services/allocation';
import { createAttachmentsService, type AttachmentsService } from './services/attachments';
import { createAuditService, createAuditWriter, type AuditService } from './services/audit';
import { createAuthService, type AuthService } from './services/auth';
import { createBackupService, type BackupService } from './services/backup';
import { createConnectionsService, type ConnectionsService } from './services/connections';
import { createAgentProposalsService, type AgentProposalsService } from './services/proposals';
import type { CopyStore } from './services/copies';
import { createBooksService, type BooksService } from './services/books';
import { createBatchesService, type BatchesService } from './services/batches';
import { createBulkService, type BulkService } from './services/bulk';
import { createBudgetsService, type BudgetsService } from './services/budgets';
import { createCashService, type CashService } from './services/cash';
import { createClientsService, type ClientsService } from './services/clients';
import { createCardsService, type CardsService } from './services/cards';
import { createClosingsService, type ClosingsService } from './services/closings';
import { createDebtsService, type DebtsService } from './services/debts';
import { createDemoService, type DemoBuilder, type DemoService } from './services/demo';
import { createFieldsService, type FieldsService } from './services/fields';
import { createForecastService, type ForecastService } from './services/forecast';
import { createGoalsService, type GoalsService } from './services/goals';
import { createImportCsvService, type ImportCsvService } from './services/importCsv';
import { createIntegrityService, type IntegrityService } from './services/integrity';
import { createQueriesService, type QueriesService } from './services/queries';
import { createRhythmService, type RhythmService } from './services/rhythm';
import { createReconciliationService, type ReconciliationService } from './services/reconciliation';
import { createMonthCloseService, type MonthCloseService } from './services/month-close';
import { createQuestionsService, type QuestionsService } from './services/questions';
import { createRelationsService, type RelationsService } from './services/relations';
import { createReportsService, type ReportsService } from './services/reports';
import { createReviewsService, type ReviewsService } from './services/reviews';
import { createProfileService, type ProfileService } from './services/profile';
import { createSansService, type SansService } from './services/sans';
import { createSchedulesService, type SchedulesService } from './services/schedules';
import { createSettingsService, type SettingsService } from './services/settings';
import { createPaydayService, type PaydayService } from './services/payday';
import { createShareService, type ShareService } from './services/share';
import { createTransferTaxService, type TransferTaxService } from './services/transfer-tax';
import { createSmallSpendService, type SmallSpendService } from './services/small-spend';
import { createAttentionService, type AttentionService } from './services/attention';
import { createNoticesService, type NoticesService } from './services/notices';
import { createSignalsService, type SignalsService } from './services/signals';
import { createContactsService, type ContactsService } from './services/contacts';
import { createInvoicesService, type InvoicesService } from './services/invoices';
import { createTaxesService, type TaxesService } from './services/taxes';
import { createSplitsService, type SplitsService } from './services/splits';
import { createSubscriptionsService, type SubscriptionsService } from './services/subscriptions';
import { createTemplatesService, type TemplatesService } from './services/templates';
import { createFiscalService, type FiscalService } from './services/fiscal';
import { createVouchersService, type VouchersService } from './services/vouchers';
import { createTransactionsService, type TransactionsService } from './services/transactions';
import { createViewsService, type ViewsService } from './services/views';
import { createSearchService, type SearchService } from './services/search';
import { createUsageService, type UsageService } from './services/usage';
import { createWorkspacesService, type WorkspacesService } from './services/workspaces';
import type { CoreDeps } from './uow';

export interface CuadraDeps {
  driver: SqlDriver;
  clock?: Clock; // por defecto: reloj del sistema
  ids?: IdGen; // por defecto: uuidv7 con crypto.getRandomValues
  locale?: string; // 'es-DO'
  /** Versión de esquema tras migrar (la da migrate() en boot/harness). Por defecto 0 = desconocida. */
  schemaVersion?: number;
  /** Versión de la app que se escribe en los respaldos (la cáscara pasa la de package.json). */
  appVersion?: string;
  /**
   * Arma un libro de ejemplo aparte (en un worker) para meterlo de una vez. Sin él, «Ver un ejemplo» los anota aquí,
   * guardado a guardado, y no vuelve hasta tener los cuatro.
   */
  demoBuilder?: DemoBuilder;
  /**
   * Dónde se guardan las copias que Cuadra hace sola antes de reemplazar el libro. Sin él, en memoria: se pierden al
   * cerrar.
   */
  copies?: CopyStore;
  /**
   * Iteraciones PBKDF2 de la contraseña local y de los respaldos cifrados. Por defecto 600 000 (OWASP);
   * el arnés de pruebas usa 1 000. Nunca bajarlo en producción.
   */
  pbkdf2Iterations?: number;
}

export interface Cuadra {
  readonly workspaces: WorkspacesService;
  readonly accounts: AccountsService;
  /** Movimientos; y las compras divididas: createSplit, split, unsplit, splitOf. */
  readonly transactions: TransactionsService & SplitsService;
  readonly batches: BatchesService;
  /** El mismo cambio a muchos movimientos, en una acción y con vuelta atrás. */
  readonly bulk: BulkService;
  readonly fields: FieldsService;
  readonly queries: QueriesService;
  /** Cualquier cosa del libro, dicha como se dice. */
  readonly search: SearchService;
  readonly rhythm: RhythmService;
  readonly reports: ReportsService;
  readonly views: ViewsService;
  readonly audit: AuditService;
  /** Inicio de sesión local: contraseña opcional, clave de recuperación, bloqueo automático. */
  readonly auth: AuthService;
  /** Qué IA de fuera puede leer, de qué espacios, y qué se llevó. Del aparato: no viaja en un respaldo. */
  readonly connections: ConnectionsService;
  /** Lo que una IA dejó esperando en una tarjeta. */
  readonly agentProposals: AgentProposalsService;
  readonly settings: SettingsService;
  readonly templates: TemplatesService;
  readonly backup: BackupService;
  /** Lo que el contador pregunta sobre un movimiento y lo que le contestan. */
  readonly questions: QuestionsService;
  /** Abrir el libro de un cliente como copia, devolverle propuestas y, en su lado, aceptarlas. */
  readonly reviews: ReviewsService;
  readonly importCsv: ImportCsvService;
  readonly demo: DemoService;
  /** Lo que se repite: fijos, agenda y registro de lo que vence. */
  readonly schedules: SchedulesService;
  /** Fijos de salida que se pagan por estar suscrito. */
  readonly subscriptions: SubscriptionsService;
  /** Las preguntas del principio y lo que queda por poner. */
  readonly profile: ProfileService;
  /** San: turnos, cuotas y manos. */
  readonly sans: SansService;
  /** Corte y límite de las tarjetas. */
  readonly cards: CardsService;
  /** Lo que queda para gastar hasta el próximo ingreso fijo. */
  readonly payday: PaydayService;
  /** Repartir lo que llegó: apartar y pasar a ahorros en una acción. */
  readonly allocation: AllocationService;
  /** Gastos hormiga. */
  readonly smallSpend: SmallSpendService;
  /** Partir una cuenta con alguien. */
  readonly share: ShareService;
  /** El 0.20 % de una transferencia a otra persona. */
  readonly transferTax: TransferTaxService;
  /** Lo que debo y lo que me deben. */
  readonly debts: DebtsService;
  /** ITBIS y retenciones: tasas, lo que se propone y la posición del mes. */
  readonly taxes: TaxesService;
  /** Facturas, cotizaciones y notas de crédito: emitir, cobrar, anular y lo que falta por cobrar. */
  readonly contacts: ContactsService;
  readonly invoices: InvoicesService;
  /** Qué documento respalda qué: NCF recibidos y propios. */
  readonly vouchers: VouchersService;
  /** Lo que se declara a la DGII: perfil, mes, archivos, lo presentado, e-CF y numeración propia. */
  readonly fiscal: FiscalService;
  /** Hacia dónde va el saldo, y cuánto está comprometido al mes. */
  readonly forecast: ForecastService;
  /** Topes por categoría y lo que queda este mes. */
  readonly budgets: BudgetsService;
  /** Apartados: dinero separado dentro de una cuenta sin moverlo. */
  readonly goals: GoalsService;
  /** Fotos y PDF de los movimientos. */
  readonly attachments: AttachmentsService;
  /** Lo que tiene alrededor cada cosa, y qué no se le puede hacer a un movimiento. */
  readonly relations: RelationsService;
  /** Verificación del libro: cadena del historial, sellos de los movimientos y códigos impresos. */
  readonly integrity: IntegrityService;
  readonly closings: ClosingsService;
  /** Qué falta para cerrar un mes, paso a paso. */
  readonly monthClose: MonthCloseService;
  /** Los libros de clientes, por urgencia. */
  readonly clients: ClientsService;
  /** Arqueo de caja. */
  readonly cash: CashService;
  /** Conciliación bancaria: leer el estado de cuenta, emparejarlo y anotar lo que falta. */
  readonly reconciliation: ReconciliationService;
  readonly signals: SignalsService;
  /** Lo pendiente: una sola lista para Inicio, insignias, avisos y cierre. */
  readonly attention: AttentionService;
  readonly notices: NoticesService;
  /** Contabilidad derivada: catálogo, diario, mayor, balanza y estados. */
  readonly books: BooksService;
  /** Cuánto hay guardado de cada módulo del espacio. */
  readonly usage: UsageService;
  /** Varias operaciones como una sola, y ensayarla antes de guardar (compose.ts). */
  readonly compose: Compose<Services>;
  /** Deshacer lo que dice el historial: un cambio a varias cosas, o entero lo que se aceptó junto (undo.ts). */
  readonly undo: UndoService;
  /** Se emite tras cada COMMIT con las tablas tocadas. La UI invalida consultas con esto. */
  subscribe(listener: (e: ChangeEvent) => void): () => void;
  readonly info: { driver: SqlDriverInfo; schemaVersion: number };
}

/** Lo que recibe la función de `compose`: todo menos lo que no es del libro (sesión, conexiones, respaldos) y lo que siembra o sustituye uno entero. */
export type Services = Omit<Cuadra, 'auth' | 'connections' | 'agentProposals' | 'backup' | 'reviews' | 'demo' | 'compose' | 'undo' | 'subscribe' | 'info'>;
export type ComposedCuadra = Bound<Services>;

/** Los servicios sobre un driver: el de verdad, o el atado a la transacción de `compose`. */
function createServices(core: CoreDeps): Services {
  const reports = createReportsService(core);
  const books = createBooksService(core, reports);
  const templates = createTemplatesService(core);
  const signals = createSignalsService(core);
  const queries = createQueriesService(core);
  const transactions = { ...createTransactionsService(core), ...createSplitsService(core) };
  const vouchers = createVouchersService(core, transactions);
  const attention = createAttentionService(core, signals);
  const closings = createClosingsService(core, attention);
  return {
    workspaces: createWorkspacesService(core),
    accounts: createAccountsService(core),
    transactions,
    batches: createBatchesService(core),
    bulk: createBulkService(core),
    fields: createFieldsService(core),
    queries,
    search: createSearchService(core),
    rhythm: createRhythmService(core),
    reports,
    views: createViewsService(core),
    audit: createAuditService(core),
    settings: createSettingsService(core),
    templates,
    questions: createQuestionsService(core),
    importCsv: createImportCsvService(core),
    schedules: createSchedulesService(core),
    subscriptions: createSubscriptionsService(core),
    profile: createProfileService(core, templates),
    sans: createSansService(core),
    cards: createCardsService(core),
    payday: createPaydayService(core),
    allocation: createAllocationService(core),
    smallSpend: createSmallSpendService(core),
    share: createShareService(core),
    transferTax: createTransferTaxService(core),
    debts: createDebtsService(core),
    taxes: createTaxesService(core),
    contacts: createContactsService(core, queries),
    invoices: createInvoicesService(core),
    vouchers,
    fiscal: createFiscalService(core, transactions, vouchers),
    forecast: createForecastService(core),
    budgets: createBudgetsService(core),
    goals: createGoalsService(core),
    attachments: createAttachmentsService(core),
    relations: createRelationsService(core),
    integrity: createIntegrityService(core, reports, books),
    closings,
    monthClose: createMonthCloseService(closings),
    clients: createClientsService(core),
    cash: createCashService(core),
    reconciliation: createReconciliationService(core),
    signals,
    attention,
    notices: createNoticesService(core),
    books,
    usage: createUsageService(core),
  };
}

export function createCuadra(deps: CuadraDeps): Cuadra {
  const clock = deps.clock ?? systemClock;
  const ids = deps.ids ?? defaultIdGen;
  const events = createEventBus();
  const driver = gateDriver(deps.driver);
  const core: CoreDeps = {
    driver,
    onStuck: () => driver.dropWaiting(),
    clock,
    ids,
    events,
    audit: createAuditWriter({ clock, ids }),
    locale: deps.locale ?? 'es-DO',
    ...(deps.demoBuilder === undefined ? {} : { demoBuilder: deps.demoBuilder }),
  };
  const iterations = deps.pbkdf2Iterations;
  const auth = createAuthService(core, iterations === undefined ? {} : { hashIterations: iterations, encryptionIterations: iterations });
  const backup = createBackupService(core, {
    ...(deps.appVersion === undefined ? {} : { appVersion: deps.appVersion }),
    ...(deps.copies === undefined ? {} : { copies: deps.copies }),
    ...(deps.schemaVersion === undefined || deps.schemaVersion === 0 ? {} : { schemaVersion: deps.schemaVersion }),
    ...(iterations === undefined ? {} : { encryption: { iterations } }),
  });
  const compose = createCompose(core, createServices);
  return {
    ...createServices(core),
    auth,
    connections: createConnectionsService(core, auth),
    agentProposals: createAgentProposalsService(core, compose),
    backup,
    reviews: createReviewsService(core, backup, iterations === undefined ? {} : { encryption: { iterations } }),
    demo: createDemoService(core),
    compose,
    undo: createUndo(core, createServices),
    subscribe: (listener) => events.subscribe(listener),
    info: Object.freeze({ driver: deps.driver.info, schemaVersion: deps.schemaVersion ?? 0 }),
  };
}

// ── Tipos y módulos puros públicos ───────────────────────────────────────────────────

export type * from './types';
export type { AgentLink, AgentProgram, AgentRefusal, AgentTerminal, AgentWritten, Clock, IdGen, Row, SqlDriver, SqlDriverInfo, SqlExecutor, SqlParams, SqlStep, SqlValue } from './ports';
export { DomainError, ERROR_CODES, isDomainError, isErrorCode, type ErrorCode } from './errors';
export type { Also, BalanceChange, Compose, ComposeOptions, ComposeResult, Composition, Difference, WrittenMovement } from './compose';
export type { Level, Verdict, Why } from './agent/decide';
export type { AgentEntered, AgentProposal, AgentProposalAccept, AgentProposalPreview, AgentProposalReview, AgentProposalStatus, AgentProposalsService } from './services/proposals';
export { undoOutlook, type GroupUndo, type NoUndo, type UndoLeaves, type UndoOutlook, type UndoReport, type UndoService } from './undo';
export { err, ok, type Result } from './result';
export { MAX_MINOR, Money, type MoneyFormatOptions, type MoneyParseError, type MoneyParseOptions } from './money';
export {
  addDays,
  addMonths,
  CALENDAR,
  dayLabel,
  diffDays,
  enumeratePeriodKeys,
  FixedClock,
  fromIsoDate,
  halfRange,
  isIsoDate,
  LAST_MONTH_START,
  monthKey,
  monthLabel,
  monthRange,
  periodKey,
  periodKeyEnd,
  periodKeyStart,
  periodLabel,
  presetRange,
  previousRange,
  sameDaysBefore,
  shiftMonth,
  systemClock,
  toIsoDate,
  weekRange,
  type PeriodRules,
  type PeriodUnit,
} from './dates';
export { isUuidV7, SeqIdGen, uuidv7 } from './ids';
export { normalizeSearch } from './text';
export { requiredFields } from './required';
export {
  dateWithWeekendRule,
  describeRule,
  onceOn,
  invalidRuleField,
  lastDueDate,
  monthlyEquivalent,
  nextOccurrence,
  occurrencesBetween,
  type RuleDescription,
  type RuleOccurrence,
} from './schedule-rule';
export {
  LINK_DAYS,
  LINK_SPREAD_PERCENT,
  matchSchedules,
  scheduleMismatch,
  type MatchableMovement,
  type PendingDate,
  type ScheduleMatch,
  type ScheduleMismatch,
} from './schedule-match';
export {
  autofill,
  matchExpected,
  taxesOf,
  type ExpectedMatch,
  type FillContext,
  type Filled,
  type FillResult,
  type Habit,
  type PartialDraft,
} from './autofill';
export * from './quicktext';
export {
  attachmentName,
  MAX_ATTACHMENT_BYTES,
  MAX_MOVEMENT_ATTACHMENTS,
  MAX_MOVEMENT_BYTES,
  sniffMime,
  type AttachmentMime,
} from './attachments';
export { shareOut, splitBalance, type SplitBalance } from './split';
export { TABLE_NAMES, type ChangeEvent, type EventAction, type TableName } from './events';
export type { DomainFact } from './facts';
export { PAPER_MODES, paperAccounts, paperGap, paperHint, paperSum, type PaperHint, type PaperHintRow, type PaperItem, type PaperMode, type PaperRule, type PaperSense, type PaperSum } from './paper-sum';
export {
  cashEnd,
  describeFilter,
  FILTER_FLAGS,
  FILTER_LINKS,
  isFiltered,
  parseViewRecipe,
  PERIOD_PRESETS,
  REPORT_SECTIONS,
  resolvePeriod,
  validateRecipe,
  type TemplateKeyMap,
} from './recipes';

export {
  isCryptoAvailable,
  isEncryptedEnvelope,
  isValidRecoveryKey,
  normalizeRecoveryKey,
  type EncryptedEnvelope,
} from './crypto';
export {
  balanceSheetToSheet,
  booksToSheets,
  cashFlowToSheet,
  incomeStatementToSheet,
  journalToSheet,
  ledgersToSheet,
  trialBalanceToSheet,
  type BookSheetOptions,
} from './export/books';
export {
  auditToSheet,
  csvSafeText,
  reportToSheets,
  sheetToRows,
  summaryToSheet,
  transactionsToSheet,
  type Cell as SheetCell,
  type ColumnType,
  type Sheet,
  type SheetColumn,
  type Translate,
} from './export/tabular';
export { formatCode, normalizeCode } from './integrity/codes';
export { denominationsOf, piecesTotal, type Denomination } from './denominations';
export {
  computeTaxes,
  followsRates,
  inForce,
  isVatWithholding,
  readBreakdown,
  rescaleTaxes,
  sameTaxes,
  shareTaxes,
  taxInForce,
  type TaxAnchor,
  type TaxBreakdown,
  type TaxInput,
  type TaxRejection,
  type TaxRule,
  type TaxRules,
  printedTaxes,
} from './tax-math';
export { isCreditNote, looksLikeVoucher, parseVoucher, VOUCHER_TYPES, voucherKey, type Voucher as ParsedVoucher, type VoucherError, type VoucherProblem, type VoucherSupport, type VoucherType } from './fiscal/voucher';
export { checkTaxId, formatTaxId, guessTaxId, normalizeTaxId, type TaxIdProblem, type TaxIdValue } from './fiscal/tax-id';
export {
  AGING_BUCKETS,
  agingBucket,
  collectionOf,
  computeLine,
  invoiceState,
  invoiceTotals,
  MAX_QUANTITY_MILLI,
  type AgingBucket,
  type Collection,
  type InvoiceLineInput,
  type InvoiceState,
  type InvoiceTotals,
} from './invoice-math';
export { extraScale, payoffWith, type DebtOutlook, type DebtPlan, type DebtSideOutlook, type Payoff, type PlanGap } from './debt-path';
export { paidSince, type InvoiceOutlook, type WaitingInvoice } from './invoice-outlook';
export { paperOf, type PaperInput } from './invoice-paper';
export { DUE_WHEN, SOON_DAYS, dueWhen, type ContactHabits, type DuePart, type DueWhen, type HabitMonth, type NextInstallment, type PeopleOutlook, type Rhythm, type SideOutlook, type UsualThing } from './people';
export {
  afterCharge,
  matchesContact,
  statementText,
  type DuplicateReason,
  type ContactStatementData,
  type ContactStatementLine,
  type ContactStatementPending,
  type ContactStatementWhat,
  type SideBalance,
  type StatementTextFormat,
} from './contacts';
export { groupFilter } from './services/queries';
export { SEARCH_KINDS, SEARCH_LIMIT, searchFilter, type Namesake, type SearchGroup, type SearchHit, type SearchInput, type SearchKind, type SearchRef, type SearchResults, type SearchService } from './services/search';
export { mayBeName, readAsName, readQuery, saysName, saysWords, withoutPiece, type QueryPiece } from './search/read';
export type { SpaceClock } from './services/space-clock';
export { serializeTemplate, templateFileName } from '../templates/schema';
export {
  DEMO_MONTHS,
  DEMO_SEED,
  hashPlan,
  type DemoExtraAccount,
  type DemoExtraField,
  type DemoItem,
  type DemoOpening,
  type DemoPlan,
  type DemoRow,
  type DemoStep,
  type DemoTemplateId,
  type DemoValue,
  type DemoValues,
  type DemoView,
} from './demo/plan';
export { DEMO_PROFILES } from './demo/profiles';
export { MAX_DESCRIPTION_LENGTH, MAX_LABEL_LENGTH, MAX_NOTES_LENGTH } from './services/validation';
export {
  AUTH_AUTO_LOCK_CHOICES,
  AUTH_DEFAULT_AUTO_LOCK_MINUTES,
  AUTH_FREE_ATTEMPTS,
  AUTH_MAX_AUTO_LOCK_MINUTES,
  AUTH_MAX_PASSWORD_LENGTH,
  AUTH_MAX_PROFILE_NAME_LENGTH,
  AUTH_MIN_PASSWORD_LENGTH,
  AUTH_PIN_PATTERN,
} from './services/auth';

export type { AccountArchiveCheck, AccountsService, OpeningInput } from './services/accounts';
export type { AccountsOverview, AccountStanding } from './services/account-overview';
export type { Attachment, AttachmentsService, AttachmentUsage, NewAttachment } from './services/attachments';
export type { AuditService } from './services/audit';
export type { AuthErrorCode, AuthService, AuthStatus } from './services/auth';
export { MAX_OUTGOING, type Connection, type ConnectionLevel, type ConnectionsService, type Face, type Grant, type Outgoing } from './services/connections';
export type {
  BackupExport,
  BackupFile,
  BackupInput,
  BackupInspection,
  BackupScope,
  BackupService,
  BackupServiceOptions,
  BackupTable,
  OpenBackup,
  Restored,
} from './services/backup';
export type { CopyReason, CopyStore, SafetyCopy } from './services/copies';
export type { BackupKey, KeySource } from './crypto';
export type { BatchesService, CaptureInput, CaptureResult, CaptureRow, CaptureRowError } from './services/batches';
export type { BatchRepeat, RecurringBatch, RepeatIssue, RepeatRow } from './services/batch-repeat';
export type { BatchCounts, BatchInput, BatchMissing, BatchPreview, BatchRow, BatchRowCheck, BatchRowError, BatchRowProblem, BatchRowState, BatchSaveResult } from './services/batch-save';
export type { BookRange, BooksPack, BooksService, JournalSource } from './services/books';
export type * from './books/types';
export { paceOf } from './services/budgets';
export { arrivalMonth, paceToArrive } from './services/goals';
export type {
  BudgetDue,
  BudgetItemInput,
  BudgetMonth,
  BudgetPace,
  BudgetProposal,
  BudgetRow,
  BudgetSide,
  BudgetSource,
  BudgetsService,
  BudgetState,
  UnbudgetedRow,
} from './services/budgets';
export type { BulkChangeResult, BulkMove, BulkMoveInput, BulkSelection, BulkService, BulkSkip, BulkSkipReason, ReclassifyInput, SimilarMovements } from './services/bulk';
export type { CashClue, CashComparison, CashCounted, CashCountInput, CashDay, CashDayPart, CashDeposit, CashExpectation, CashExplanation, CashMovement, CashService } from './services/cash';
export type { ClosingMonth, ClosingMonthState, ClosingPreview, ClosingsService, ClosingSuggestion, ClosingYear } from './services/closings';
export type {
  DebtChargeInput,
  DebtDetail,
  DebtEntryMovement,
  DebtEntryResult,
  DebtLine,
  DebtLinkInput,
  DebtMovementInput,
  DebtPaymentInput,
  DebtPlainInput,
  DebtsService,
  DebtStatus,
  DebtTotals,
} from './services/debts';
export { MAX_CREDIT_DAYS } from './services/contacts';
export { debtMovementKind } from './services/debts';
export type {
  ContactBalance,
  ContactDetail,
  ContactFilter,
  ContactList,
  ContactOptions,
  ContactPatch,
  ContactsService,
  ContactStatement,
  ContactSummary,
  DuplicatePair,
} from './services/contacts';
export type {
  Aging,
  AgingAmounts,
  AgingRow,
  CreateInvoiceInput,
  InvoiceContent,
  InvoiceDefaults,
  InvoiceDetail,
  InvoiceDocument,
  InvoiceFilter,
  InvoicePage,
  InvoicePayment,
  InvoicePaymentInput,
  InvoiceRef,
  InvoicesService,
  InvoiceSummary,
  Issuer,
  LineSuggestion,
  Standing,
} from './services/invoices';
export type {
  OptionTaxes,
  TaxDocument,
  TaxDoubt,
  TaxDoubtCode,
  TaxesService,
  TaxFigure,
  TaxHint,
  TaxPosition,
  TaxPositionLine,
  TaxRange,
  TaxVoucher,
} from './services/taxes';
export type { Companion, Companions, VouchersService } from './services/vouchers';
export type { CategoryType, FileInput, FileProblem, FiscalFile, FiscalFilePreview, FiscalPack, FiscalService } from './services/fiscal';
export type {
  BridgeReason, BridgeStep, CarriedCredit, FigureChange, Filing, FiscalDocument, FiscalIssue, FiscalIssueCode, FiscalMonth, FormTotals, IssueFix, MonthObligation, MonthVat, ObligationState, RepeatedCopy, WithheldLine, WithheldSide,
} from './services/fiscal-month';
export type { EcfCandidate, EcfReading, SaveEcfInput } from './services/fiscal-ecf';
export type { FiscalOutlook, FiscalProfileInput, StoredFiscalProfile } from './services/fiscal-profile';
export type { FiscalSequence, NewSequence, VoidedUnused } from './services/fiscal-sequences';
export type { FilingForm, FilingProblem, FilingProblemCode } from './fiscal/do/exports/common';
export { VOID_CODES } from './fiscal/do/exports/f608';
export type { ConsumerSummary } from './fiscal/do/exports/f607';
export type { Ir17Sheet } from './fiscal/do/sheets/ir17';
export type { It1Check, It1Sheet } from './fiscal/do/sheets/it1';
export type { SheetBox } from './fiscal/do/sheets/sheet';
export { paperFits, type EcfWarning } from './fiscal/do/ecf/draft';
export type { FiscalYearEnd, ProfileQuestion } from './fiscal/do/types';
export { fiscalPackToSheets } from './export/fiscal';
export { boxName } from './export/fiscal-labels';
export type { VoucherTarget } from './services/voucher-store';
export { paperDate } from './services/voucher-store';
export type { DemoBook, DemoBuilder, DemoBuildRequest, DemoPhase, DemoProfile, DemoProfileId, DemoProgress, DemoSeedOptions, DemoSeedResult, DemoService } from './services/demo';
export type { ForecastItem, ForecastService, ForecastView, MonthlyOverview } from './services/forecast';
export type { GoalDetail, GoalMonth, GoalMoveInput, GoalPlan, GoalProposal, GoalsService, GoalState, GoalView } from './services/goals';
export type { FieldsService, FormSchema, OptionUse } from './services/fields';
export { OPTION_USE_TABLES } from './services/option-links';
export type {
  Cell,
  ColumnGuess,
  ColumnKind,
  ColumnMapping,
  DateFormat,
  CommitOptions,
  EarlierImport,
  ImportCsvService,
  ImportIssue,
  ImportOpening,
  ImportCheck,
  ImportPreview,
  ImportPreviewRow,
  ImportRowStatus,
  ImportResult,
  ImportTotals,
  RawTable,
  ResolvedDateFormat,
  StatedTotal,
} from './services/importCsv';
export { rowTotals } from './services/importCsv';
export { conceptOf, entryTypes, isComplete, statementTable } from './importing/table';
export { alikeFields, canBring, decide, DOUBT_ISSUES, doubtsOf, equalRows, newOptionsOf, startReview, valueOf } from './importing/review';
export type { Decision, Doubt, Review, RowChange, RowValue } from './importing/review';
export { wasCancelled, type PaceOptions, type Progress } from './pace';
export type { IntegrityService, IssuedPaper, VerifyOptions } from './services/integrity';
export type {
  DashboardBreakdownGroup,
  DashboardData,
  DashboardOptions,
  DashboardRange,
  DashboardTopItem,
  HomeData,
  QueriesService,
} from './services/queries';
export type { LedgerRhythm, RhythmService, RhythmStep, RhythmUnit } from './services/rhythm';
export type {
  AccountReconciliation,
  ReconciliationService,
  StatementHistoryItem,
  StatementInput,
  StatementLineView,
  StatementMovement,
  StatementPreview,
  StatementProposal,
  StatementRecordItem,
  StatementRecordResult,
  StatementSummary,
  StatementView,
} from './services/reconciliation';
export type { DifferenceHint, DifferencePart, DifferencePartCode, LineState, StatementBalance } from './statements/balance';
export { fileInvalid, MAX_STATEMENT_BYTES, MAX_STATEMENT_LINES, type StatementFileReason } from './statements/limits';
export type { MatchReason, NearMatch } from './statements/match';
export { hasText, pdfTables, type PdfTable, type PdfText } from './statements/pdf';
export { isEcfLink, MAX_INVOICE_PAGES, mightBeEcf, NO_FACTS, readPaperFacts, withPaper, type PaperFacts, type PaperReading, type PaperTax } from './fiscal/do/ecf/paper';
export { pairGap, type PairGap, type PairProblem } from './statements/pair';
export { reopenBlock, type ReopenBlock } from './statements/reopen';
export type { StatementSource } from './statements/read';
export { reviewedLayout } from './statements/reviewed';
export type { BalanceCheck, ParsedLine, ParsedStatement, SignSource, SkippedRow, StatementFormat, StatementLayout, StatementNote, StatementTable } from './statements/types';
export { isDone as isMonthDone, type ClientRow, type ClientsService, type MonthStep } from './services/clients';
export type { CloseStep, CloseStepKey, MonthClose, MonthCloseService } from './services/month-close';
export type { Obligation, ObligationKey } from './fiscal/do/obligations';
export { OBLIGATION_KEYS } from './fiscal/do/obligations';
export { MAX_QUESTION_MOVEMENTS, questionState, type Question, type QuestionAnswer, type QuestionsService, type QuestionState } from './services/questions';
export { MAX_ANSWER_LENGTH, MAX_QUESTION_LENGTH } from './review/parse';
export type { MovementRef } from './review/types';
export type { Lock, LockedOp, Related, RelationRole, Relations, RelationsService } from './services/relations';
export type { ReportDocument, ReportRecipe, ReportsService } from './services/reports';
export type {
  BookCheck,
  BookCopy,
  ChainPoint,
  FileKind,
  NotReturned,
  OpenedBook,
  Proposal,
  ProposalLine,
  ProposalState,
  ProposalValue,
  ReviewDecisions,
  ReviewDraft,
  ReviewExport,
  ReviewFile,
  ReviewOp,
  ReviewOption,
  ReviewOutcome,
  ReviewPreview,
  ReviewQuestion,
  ReviewsService,
} from './services/reviews';
export type { ScheduleSuggestion, SuggestedPattern } from './services/schedule-suggest';
export { MAX_AUTO_POSTS } from './services/schedules';
export type {
  AgendaReason,
  BulkResult,
  CreateScheduleInput,
  LinkableItem,
  OccurrenceRef,
  PostedOccurrence,
  PostOverrides,
  RunDueResult,
  ScheduleAgendaItem,
  ScheduleDetail,
  ScheduleOccurrence,
  SchedulePatch,
  ScheduleRuleInput,
  SchedulesService,
  ScheduleStatus,
  ScheduleView,
} from './services/schedules';
export { attentionAmount, attentionSide, attentionTotals, DUPLICATE_WINDOW_DAYS, isBackupOverdue, isWaiting, MAX_SNOOZE_DAYS, waitingCount } from './services/attention';
export { NOTICE_HOURS } from './services/settings';
export { PLAN_DAYS, ringDays, type Ring } from './notices/rings';
export type { NoticesService } from './services/notices';
export type { AttentionService } from './services/attention';
export type { SignalsService } from './services/signals';
export type { CaptureDrafts, CaptureSheetDraft, InvoiceIssuerSettings, SettingsMap, SettingsService, SpaceSetup, WorkspaceSettingsMap } from './services/settings';
export type { SplitReceipt, SplitsService } from './services/splits';
export type {
  AppliedTemplate,
  ApplyTemplateInput,
  ExportTemplateOptions,
  TemplateAccount,
  TemplateField,
  TemplateFile,
  TemplateIssue,
  TemplateOption,
  TemplatePreview,
  TemplateSource,
  TemplatesService,
  TemplateValidation,
  TemplateView,
} from './services/templates';
export type {
  CreateManyDraft,
  CreateManyInput,
  DescriptionSuggestion,
  SplitDraft,
  SplitPartInput,
  TransactionsService,
  TransferDraft,
  TxDraft,
  TxPatch,
} from './services/transactions';
export type { SavedView, ViewsService } from './services/views';
export type { StoredModule, UsageService } from './services/usage';
export type { WorkspacesService } from './services/workspaces';

// ── El dinero de cada día ────────────────────────────────────────────────────────────
export {
  BUSINESS_SELLS,
  BUSINESS_TASKS,
  businessProfile,
  INCOME_SOURCES,
  PAY_CADENCES,
  personalProfile,
  planFromProfile,
  profilesOf,
  SPENDING_AREAS,
  type BusinessAnswers,
  type BusinessSells,
  type BusinessTask,
  type FixedSuggestion,
  type IncomeSource,
  type PayCadence,
  type PersonalAnswers,
  type PlanModule,
  type Profile,
  type ProfileChange,
  type Purpose,
  type SpacePlan,
  type SpendingArea,
  type StartAnswers,
} from './profile';
export type { ProfileChangeOptions, ProfileService, SetupTask } from './services/profile';
export { COMMON_SERVICES, matchService, type Service, type ServiceKind } from './service-catalog';
export type { SubscriptionsOverview, SubscriptionStatus, SubscriptionView } from './services/subscriptions';
export { isKnownGroup, type KnownGroup, type SmallGroup } from './small-spend';
export type { SmallMovement, SmallSpendView } from './services/small-spend';
export { isOpenAccount } from './accounts';
export { invalidSanField, MAX_SAN_NUMBERS, roundOf, sanBoard, sanPot, sanRule, sanShare, sanState, sanTurns, type SanBoard, type SanRound, type SanState, type SanTerms, type SanTurn } from './san';
export type { CreateSanInput, SanView } from './services/sans';
export type { ShareInput } from './services/share';
export { transferTax } from './fiscal/do/rates';
export { isOfferedWith } from './fiscal/tax-set';
export { abroadConcept, electronicExempts, type AbroadConcept } from './fiscal/do/withholding';
export { COUNTRY_CODES, countryNumeric } from './fiscal/do/exports/countries';
export { SERVICE_DETAILS } from './fiscal/do/exports/f609';
export { suggestIncomeType, outsideFormats, suggestPurchaseType } from './fiscal/do/category-types';
export { cardCycle, installments, type CardBill, type CardTerms } from './card-cycle';
export type { CardView } from './services/cards';
export type { PaydayView } from './services/payday';
export { afterSharing } from './payday';
export type { AllocationInput, AllocationView, Arrival } from './services/allocation';
export type { TryingChange } from './services/forecast';
export type { NotedDate, SettledItem } from './services/schedules';
export type { GoalsOverview } from './services/goals';
export { evenShares, sharesOf } from './share-bill';
