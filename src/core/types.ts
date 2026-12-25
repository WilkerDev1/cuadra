// Tipos de dominio (ARCHITECTURE.md 3.2). Solo tipos: este módulo no tiene código en tiempo de ejecución.
//
// Además de 3.2 viven aquí las formas de datos "puras" de 3.4 (recetas) y de 3.5 (historial, totales,
// resúmenes) que la UI necesita pintar: `src/ui/**` solo puede importar core/types, core/money y
// core/dates (regla 1.3). Sus módulos de origen (recipes.ts, services/*.ts) las reexportan, así que
// `import type { TxFilter } from './recipes'` y `from './types'` son equivalentes.

import type { PaperItem, PaperRule, PaperSum } from './paper-sum';
import type { DomainFact } from './facts';

export type Id = string; // uuidv7
export type IsoDate = string; // 'YYYY-MM-DD'
export type Timestamp = string; // ISO-8601 UTC
export type Minor = number; // entero seguro en unidad menor (puede ser negativo en saldos)

export type TxKind = 'income' | 'expense' | 'transfer' | 'opening'; // entrada | salida | transferencia | saldo inicial
export type Direction = 'in' | 'out';
export type TxStatus = 'active' | 'voided';
export type AccountType = 'cash' | 'bank' | 'card' | 'savings' | 'wallet' | 'other';
export type FieldType = 'text' | 'number' | 'date' | 'list' | 'bool';
export type FieldRole = 'category' | 'contact' | 'fund' | 'cost_center' | 'payment_method' | 'reference' | 'reconciled';
export type AppliesTo = 'both' | 'in' | 'out';

export interface Currency {
  code: string;
  minorDigits: 0 | 2 | 3;
  symbol?: string;
}

export interface Workspace {
  id: Id;
  name: string;
  ownerName: string;
  templateId: string | null;
  currency: Currency;
  logoDataUrl: string | null;
  color: string | null;
  sortOrder: number;
  isDemo: boolean;
  archivedAt: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
export interface WorkspaceSummary extends Workspace {
  /** Total de las cuentas activas, hasta hoy (services/balances.ts). */
  balanceMinor: Minor;
  accountCount: number;
  lastMovementDate: IsoDate | null;
}

export interface Account {
  id: Id;
  workspaceId: Id;
  name: string;
  type: AccountType;
  color: string | null;
  icon: string | null;
  sortOrder: number;
  archivedAt: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  /** Guarda el dinero de un san: no es una cuenta de la persona, ni sale entre ellas ni suma en el total. */
  heldFor?: 'san';
}
/** Cuenta con su dinero. Las definiciones están en services/balances.ts. */
export interface AccountWithBalance extends Account {
  /** Lo que hay hoy. */
  balanceMinor: Minor;
  /** Lo ya anotado con fecha posterior, con signo. Se enseña aparte y solo si no es 0. */
  scheduledMinor: Minor;
  /** Lo apartado dentro de esta cuenta (apartados abiertos). */
  reservedMinor: Minor;
  /** Lo que se puede usar: balanceMinor − reservedMinor. Negativo: el saldo bajó de lo apartado. null en tarjetas. */
  availableMinor: Minor | null;
  lastMovementDate: IsoDate | null;
  /** Saldo por debajo de cero, salvo en tarjetas: ahí deber es lo normal. */
  isNegative: boolean;
  openingTransactionId: Id | null;
}

export type FieldValue =
  | { type: 'text'; value: string }
  | { type: 'number'; value: number }
  | { type: 'date'; value: IsoDate }
  | { type: 'list'; optionId: Id }
  | { type: 'bool'; value: boolean };
export type FieldValues = Record<Id /* fieldId */, FieldValue>;

export interface Transaction {
  id: Id;
  workspaceId: Id;
  accountId: Id;
  seq: number;
  kind: TxKind;
  direction: Direction;
  amountMinor: Minor;
  date: IsoDate;
  description: string;
  notes: string;
  status: TxStatus;
  voidReason: string | null;
  voidedAt: Timestamp | null;
  batchId: Id | null;
  transferGroupId: Id | null;
  /** Solo en transferencias: la cuenta del otro lado y el id del otro movimiento. */
  counterpart: { accountId: Id; transactionId: Id; seq: number } | null;
  /** La conciliación donde está marcado. Con `done`, monto y fecha quedan fijos hasta reabrirla. */
  statement: { id: Id; done: boolean; throughDate: IsoDate } | null;
  recordedAt: Timestamp;
  updatedAt: Timestamp;
  values: FieldValues;
  /** ITBIS incluido y retenciones, en el orden del juego. Vacío: no se separó ninguno. */
  taxes: TaxAmount[];
}
/** Fila de listado: añade saldo corrido cuando el listado es de una sola cuenta. */
export interface TransactionRow extends Transaction {
  runningMinor: Minor | null;
  /** Si es parte de una compra dividida: cuál (1 es el original), de cuántas y el total del recibo. */
  split: { groupId: Id; part: number; parts: number; totalMinor: Minor } | null;
}

export interface Field {
  id: Id;
  workspaceId: Id;
  key: string;
  label: string;
  type: FieldType;
  role: FieldRole | null;
  appliesTo: AppliesTo;
  sortOrder: number;
  showInList: boolean;
  active: boolean;
  deactivatedAt: Timestamp | null;
  options: FieldOption[]; // solo type 'list'; ordenadas; incluye inactivas
}
export interface FieldOption {
  id: Id;
  fieldId: Id;
  key: string | null;
  label: string;
  color: string | null;
  appliesTo: AppliesTo;
  sortOrder: number;
  active: boolean;
  mergedIntoId: Id | null;
}

/** El papel de un lote como está ahora: lo que suma (core/paper-sum.ts) y cómo queda contra su total. */
export interface BatchPaper extends PaperSum {
  rule: PaperRule;
  /** El total del papel; negativo si en una mezcla salió más de lo que entró. `null` sin total. */
  controlMinor: Minor | null;
  /** suma − total; `null` sin total. */
  differenceMinor: Minor | null;
  /** Alguien aceptó que no cuadraba con esta misma suma: ya no es un aviso. */
  accepted: boolean;
  /** Las líneas vivas, para sumar encima lo que se esté por añadir. */
  items: PaperItem[];
}

export interface Batch {
  id: Id;
  workspaceId: Id;
  accountId: Id | null;
  source: 'capture' | 'import' | 'template' | 'demo';
  label: string;
  controlTotalMinor: Minor | null;
  controlMismatchAccepted: boolean;
  paper: BatchPaper;
  createdAt: Timestamp;
  activeCount: number;
  voidedCount: number;
  /** Anulados por el propio lote (voided_with_batch): los que `batches.restore` reviviría. 0 → no hay nada que restaurar. */
  restorableCount: number;
}

export type Warning =
  | { code: 'zero_amount' }
  | { code: 'far_date'; days: number }
  | { code: 'possible_duplicate'; transactionId: Id; seq: number }
  | { code: 'before_opening'; openingDate: IsoDate }
  | { code: 'negative_balance'; accountId: Id; balanceAfterMinor: Minor }
  | { code: 'field_inactive'; fieldId: Id }
  | { code: 'field_missing'; fieldKeyOrId: string }
  | { code: 'option_inactive'; fieldId: Id; optionId: Id }
  | { code: 'option_missing'; fieldId: Id; optionId: Id }
  | { code: 'option_has_links'; optionId: Id; schedules: number } // se desactivó y la siguen usando fijos, presupuesto, impuestos o libros
  | { code: 'merge_links_differ'; optionId: Id; name: string } // las dos tenían cuenta contable o impuestos distintos: quedaron los del destino
  | { code: 'debt_overpaid'; debtId: Id; balanceMinor: Minor } // se abonó más de lo que quedaba (saldo negativo)
  | { code: 'debt_balance'; debtId: Id; name: string; balanceMinor: Minor } // cambió lo que falta de una deuda abierta
  | { code: 'debt_reopened'; debtId: Id; name: string; balanceMinor: Minor } // se anuló un pago de una deuda ya pagada: vuelve a estar abierta
  | { code: 'invoice_unpaid'; invoiceId: Id; number: number | null } // se anuló o rebajó un cobro: vuelve a faltarle dinero
  | { code: 'schedule_date_kept'; scheduleId: Id; dueDate: IsoDate } // se anuló lo que registró un fijo: esa fecha no se vuelve a pedir sola
  | { code: 'schedules_paused'; count: number } // se importó un espacio con fijos automáticos: no anotan nada hasta reanudarlos
  | { code: 'account_has_schedules'; accountId: Id; count: number } // se archivó una cuenta que usan fijos en marcha
  | { code: 'voucher_invalid'; reason: string; suggestion: string | null } // parece un NCF y no lo es
  | { code: 'voucher_repeated'; transactionId: Id | null; seq: number | null } // ese comprobante ya está en otro movimiento; null: en otra compra a crédito
  | { code: 'contact_has_balance'; contactId: Id; owedMinor: Minor; oweMinor: Minor } // se desactivó y hay deuda abierta
  | { code: 'contact_needs_tax_id'; contactId: Id } // un comprobante de crédito fiscal sin el RNC de quien lo recibe
  | { code: 'credit_limit_exceeded'; contactId: Id; limitMinor: Minor; balanceMinor: Minor }
  | { code: 'reserved_over_balance'; accountId: Id; availableMinor: Minor }; // el saldo quedó por debajo de lo apartado

/** Resultado de toda mutación: lo creado/cambiado + avisos que no bloquearon. */
export interface Mutation<T> {
  value: T;
  warnings: Warning[];
  auditActionId: Id | null;
  /** Los umbrales que se cruzaron al guardar (facts.ts): los mismos del evento, para que quien guardó diga eso y no otra cosa. */
  facts?: readonly DomainFact[];
}

// ── Recetas (3.4): solo las formas de datos; la lógica vive en recipes.ts ─────────────

export type PeriodPreset =
  | 'today'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'last_quarter'
  | 'this_year'
  | 'last_year'
  | 'last_30_days'
  | 'last_12_months'
  | 'all';
export type DateRange = { preset: PeriodPreset } | { from?: IsoDate; to?: IsoDate }; // to inclusive

export type FieldCondition =
  | { fieldId: Id; op: 'any_of'; optionIds: Id[] } // lista (OR dentro del campo)
  | { fieldId: Id; op: 'empty' }
  | { fieldId: Id; op: 'not_empty' }
  | { fieldId: Id; op: 'is'; value: boolean } // sí/no: sin valor = No (F-65)
  | { fieldId: Id; op: 'contains'; value: string } // texto
  | { fieldId: Id; op: 'between'; min?: number; max?: number } // número
  | { fieldId: Id; op: 'date_between'; from?: IsoDate; to?: IsoDate };

/** Todos los criterios se combinan con AND (F-62, 8.3). */
export interface TxFilter {
  period?: DateRange;
  accountIds?: Id[];
  kinds?: TxKind[];
  amount?: { min?: Minor; max?: Minor };
  text?: string; // descripción + notas, normalizado
  status?: 'active' | 'voided' | 'all'; // por defecto 'active'
  batchId?: Id;
  /** Estos y no otros: una selección, los que fallaron. Vacía es «ninguno», no «sin restricción». */
  ids?: Id[];
  /** Con alguno de estos impuestos. */
  taxIds?: Id[];
  /** Las partes de una compra dividida. */
  groupId?: Id;
  /** Lo marcado en una conciliación, terminada o no. */
  statementId?: Id;
  /** Los movimientos ligados a una deuda: préstamos y abonos que siguen contando. */
  debtId?: Id;
  /** Los cobros de una factura. */
  invoiceId?: Id;
  /** Lo que registró un fijo: uno por fecha; en una transferencia, el lado que sale. */
  scheduleId?: Id;
  /** Los que tocan una cuenta de los libros. Lo resuelve sql/ledger-account-filter.ts. */
  ledgerAccountId?: Id;
  /** true: está en una conciliación terminada. false: no lo está (tampoco cuenta la que siga abierta). */
  reconciled?: boolean;
  /** Tiene (o no) alguna foto o PDF. */
  hasAttachment?: boolean;
  /** Le falta (o no) la categoría: entradas y salidas que no son de una deuda ni el ajuste de un arqueo. */
  incomplete?: boolean;
  /** Es una salida que debe llevar comprobante y nadie se lo ha puesto (sql/filter.ts). */
  receiptMissing?: boolean;
  fields?: FieldCondition[];
}

export type GroupBy =
  | { by: 'period'; unit: 'day' | 'week' | 'month' | 'quarter' | 'year' }
  | { by: 'account' }
  | { by: 'kind' }
  | { by: 'field'; fieldId: Id }; // cualquier campo: lista, sí/no, texto, fecha (por mes)

export type ReportSection =
  | 'header'
  | 'statement'
  | 'by_account'
  | 'by_field'
  | 'transfers'
  | 'movements'
  | 'voided'
  | 'audit'
  | 'signature';

export type TxSort = { by: 'date' | 'amount' | 'recorded_at' | 'seq'; dir: 'asc' | 'desc' };

export type ViewRecipe =
  | { v: 1; kind: 'filter'; filter: TxFilter; columns?: Id[]; sort?: TxSort }
  | {
      v: 1;
      kind: 'summary';
      filter: TxFilter;
      groupBy: GroupBy;
      split?: GroupBy;
      measure: 'in' | 'out' | 'both' | 'net';
      chart: 'bars' | 'donut' | 'line' | 'table';
    }
  | {
      v: 1;
      kind: 'report';
      form: 'summary' | 'detailed' | 'custom';
      filter: TxFilter;
      sections: ReportSection[];
      groupByFieldIds: Id[];
      columns: Id[];
      includeVoided: boolean;
      signature: boolean;
    };

// ── Historial (3.5) ──────────────────────────────────────────────────────────────────

export type AuditAction =
  | 'create'
  | 'edit'
  | 'void'
  | 'restore'
  | 'discard' // se tiró un borrador. No es anular: el documento nunca llegó a valer
  | 'batch_create'
  | 'batch_void'
  | 'batch_restore'
  | 'import'
  | 'merge'
  | 'config'
  | 'archive'
  | 'unarchive'
  | 'template_apply'
  | 'demo_seed'
  | 'backup_restore'
  | 'workspace_import'
  | 'post' // se registró una fecha de un fijo
  | 'skip' // se omitió una fecha de un fijo
  | 'pause'
  | 'resume'
  | 'end'
  | 'settle' // deuda saldada o perdonada
  | 'close' // cierre de periodo
  | 'reopen'
  | 'count' // arqueo
  | 'review' // señal revisada
  | 'issue' // factura o cotización emitida
  | 'reconcile' // conciliación terminada
  | 'journal' // asiento de ajuste
  | 'budget'
  | 'reserve' // dinero apartado o devuelto
  | 'attach'
  | 'detach'
  | 'file' // obligación presentada (entity_type 'filing', copia de la fila en '*')
  | 'review_apply' // devolución del contador aplicada (entity_id = id del archivo; la base no deja repetirla)
  | 'seal'; // la cadena del historial empezó a cubrir datos anteriores a ella

/** Una cosa de la libreta que se puede abrir. A dónde lleva lo sabe `hrefFor` (app/registry/links.ts). */
export type EntityRef =
  | {
      type: 'movement' | 'batch' | 'account' | 'contact' | 'debt' | 'invoice' | 'statement' | 'goal' | 'closing' | 'count' | 'journal' | 'ledger_account' | 'view';
      id: Id;
    }
  /** Una categoría se abre como filtro de Movimientos, y el filtro necesita su campo. */
  | { type: 'category'; id: Id; fieldId: Id }
  | { type: 'schedule'; id: Id; dueDate?: IsoDate }
  /** El mes en que se informa un comprobante: su id es `AAAA-MM`. */
  | { type: 'tax_month'; id: string }
  /** El id de una señal es su clave. */
  | { type: 'signal'; id: string };

/** Quien actúa en nombre de la persona y por dónde entró: el asistente de la app, un programa conectado, la terminal o el teléfono. */
export interface Actor {
  via: 'assistant' | 'mcp' | 'cli' | 'android';
  /** El programa, tal como se presenta: «Claude». */
  client: string;
  model: string | null;
  /** De qué conexión, si llegó por una: con ella otra conexión no ve lo que hizo esta. */
  connection?: Id;
}
export interface AuditEntry {
  id: Id;
  workspaceId: Id | null;
  at: Timestamp;
  action: AuditAction;
  entityType: string;
  entityId: Id | null;
  accountId: Id | null;
  batchId: Id | null;
  message: string;
  params: Record<string, unknown> | null;
  changes: Array<{ entityId: Id | null; path: string; old: unknown; new: unknown }>;
  /** Quién la hizo, si no fue la persona con sus manos. */
  author?: Actor;
  /** Lo que se aceptó junto (compose.ts) comparte grupo, y lo que lo deshace dice cuál. */
  group?: Id;
  undoes?: Id;
  /** Solo en el historial general: otra acción ya la deshizo, entera o en parte. */
  reverted?: 'all' | 'part';
}

// ── Consultas e informes (3.5): formas de resultado ──────────────────────────────────

export interface Totals {
  inMinor: Minor;
  outMinor: Minor;
  netMinor: Minor; // solo income/expense
  transfersInMinor: Minor;
  transfersOutMinor: Minor; // aparte (F-20)
  openingsMinor: Minor; // aparte (F-18)
  count: number;
  voidedCount: number;
}
/**
 * Entró, Salió y Quedó: el dinero que ya se movió. Si el periodo incluye hoy, llega hasta hoy; lo fechado después
 * va en `scheduled` (null si no hay) y nunca se suma sin decirlo.
 */
export interface CashTotals {
  inMinor: Minor;
  outMinor: Minor;
  netMinor: Minor;
  scheduled: { inMinor: Minor; outMinor: Minor; netMinor: Minor } | null;
}
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface SummaryGroup {
  key: string | null; // id de opción/cuenta, 'YYYY-MM', 'true'/'false', null = "Sin valor"
  label: string;
  color: string | null;
  inactive: boolean;
  inMinor: Minor;
  outMinor: Minor;
  netMinor: Minor;
  count: number;
  split?: SummaryGroup[]; // segunda agrupación
}
export interface SummaryResult {
  groups: SummaryGroup[]; // periodos sin datos se rellenan con 0 dentro del rango
  totals: Totals; // suma de grupos == totales (prueba)
  /** El periodo que se pidió. Las cifras llegan hasta hoy si lo incluye. */
  period: { from: IsoDate | null; to: IsoDate | null; label: string };
  /** Lo fechado después de hoy dentro del periodo: no está en los grupos ni en los totales. Null si no hay. */
  scheduled: CashTotals['scheduled'];
  filtered: boolean;
  filterDescription: string[];
  warnings: Warning[];
}

export interface StatementLine {
  periodOpeningMinor: Minor; // saldo al día anterior a `from` (todo lo activo antes)
  openingsInPeriodMinor: Minor; // saldos iniciales fechados dentro del periodo (línea propia)
  inMinor: Minor;
  outMinor: Minor;
  transfersInMinor: Minor;
  transfersOutMinor: Minor;
  closingMinor: Minor; // = suma de todo lo anterior con signo (identidad 10.3)
}

// ── Por venir (0.2): fijos, deudas y proyección ──────────────────────────────────────

export type ScheduleKind = 'income' | 'expense' | 'transfer';
export type ScheduleFreq = 'day' | 'week' | 'month' | 'year';
/** Si la fecha cae en sábado o domingo: se queda, pasa al viernes anterior o al lunes siguiente. */
export type WeekendRule = 'keep' | 'before' | 'after';
/** auto: se registra solo al llegar la fecha. confirm: queda «Por registrar». */
export type ScheduleMode = 'auto' | 'confirm';

export interface ScheduleRule {
  freq: ScheduleFreq;
  /** Cada cuántos días, semanas, meses o años (1..366). */
  every: number;
  /** week: días ISO 1..7. month: 1..31, y 31 es siempre el último día. day y year: null (manda startDate). */
  days: number[] | null;
  weekend: WeekendRule;
  startDate: IsoDate;
  endDate: IsoDate | null;
  maxTimes: number | null;
}

export interface Schedule {
  id: Id;
  workspaceId: Id;
  kind: ScheduleKind;
  accountId: Id; // en transferencias, la de origen
  toAccountId: Id | null;
  amountMinor: Minor;
  /** El monto cambia cada vez (luz, agua): siempre se confirma. */
  amountIsEstimate: boolean;
  description: string;
  notes: string;
  values: FieldValues;
  debtId: Id | null;
  rule: ScheduleRule;
  mode: ScheduleMode;
  pausedAt: Timestamp | null;
  endedAt: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type OccurrenceStatus = 'posted' | 'skipped' | 'pending';

/** Una fecha concreta de un fijo. */
export interface Occurrence {
  scheduleId: Id;
  /** Fecha de la regla; identifica la ocurrencia. */
  dueDate: IsoDate;
  /** Fecha con la que se registra: dueDate tras el ajuste de fin de semana. */
  date: IsoDate;
  status: OccurrenceStatus;
  transactionId: Id | null;
}

/** Una línea de la agenda: algo que entra o sale en una fecha por venir (o atrasada). */
export interface AgendaItem {
  key: string; // estable para listas
  /**
   * transaction: movimiento ya anotado con fecha futura. invoice: una factura por cobrar, por su vencimiento. card: el
   * corte de una tarjeta. bonus: el doble sueldo que se espera.
   */
  source: 'schedule' | 'debt' | 'invoice' | 'transaction' | 'card' | 'bonus';
  date: IsoDate;
  dueDate: IsoDate;
  description: string;
  kind: ScheduleKind;
  amountMinor: Minor;
  amountIsEstimate: boolean;
  accountId: Id | null; // null: deuda con vencimiento sin cuenta decidida
  toAccountId: Id | null;
  scheduleId: Id | null;
  debtId: Id | null;
  /** De quién es, si su deuda es de un contacto. */
  contactId?: Id;
  /** Es de un san: lo que se pone o la mano que se cobra. */
  san?: true;
  /** source 'invoice': lo que falta de esa factura. */
  invoice?: { id: Id; number: number };
  transactionId: Id | null;
  mode: ScheduleMode | null;
  /** overdue: su fecha ya pasó y sigue sin registrar. */
  state: 'overdue' | 'today' | 'upcoming';
}

export type DebtSide = 'owe' | 'owed'; // debo | me deben
export interface Debt {
  id: Id;
  workspaceId: Id;
  side: DebtSide;
  /** Con quién, si es un contacto. */
  contactId: Id | null;
  name: string;
  notes: string;
  dueDate: IsoDate | null;
  settledAt: Timestamp | null;
  settledAs: 'paid' | 'forgiven' | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
export interface DebtSummary extends Debt {
  chargedMinor: Minor;
  paidMinor: Minor;
  /** chargedMinor − paidMinor. Negativo: se abonó de más. */
  balanceMinor: Minor;
  lastEntryDate: IsoDate | null;
  /** Fijos activos que la van pagando. */
  scheduleIds: Id[];
}
export interface DebtEntry {
  id: Id;
  debtId: Id;
  kind: 'charge' | 'payment';
  /** Lo que mueve la deuda: el monto propio o, si no lo hay, el del movimiento enlazado. */
  amountMinor: Minor;
  date: IsoDate;
  note: string;
  /** De qué fue un cargo sin movimiento. */
  categoryOptionId: Id | null;
  transactionId: Id | null;
  /** Anulada a mano, o su movimiento está anulado: no cuenta. */
  voided: boolean;
  createdAt: Timestamp;
}

export interface ForecastPoint {
  date: IsoDate;
  balanceMinor: Minor;
  inMinor: Minor;
  outMinor: Minor;
}
export interface Forecast {
  from: IsoDate;
  to: IsoDate;
  startMinor: Minor;
  endMinor: Minor;
  /** Un punto por día, sin huecos. */
  points: ForecastPoint[];
  lowest: { date: IsoDate; balanceMinor: Minor };
  /** Primer día en que el saldo baja de cero, si lo hay. */
  firstNegative: IsoDate | null;
  /** Lo que se puede usar hoy en las cuentas que se miran, sin las tarjetas: la misma cifra del inicio. */
  availableMinor: Minor;
  /** Lo apartado en ellas: un piso fijo bajo la línea del saldo. */
  reservedMinor: Minor;
  /** Primer día en que el saldo previsto baja de ese piso, si lo hay. */
  firstBelowReserved: IsoDate | null;
  /** Lo que habría que sacar de los apartados en el día más bajo; 0 si no hace falta. */
  reservedShortfallMinor: Minor;
  items: AgendaItem[];
  /** Entra o sale algún monto estimado: la cifra es aproximada. */
  approximate: boolean;
  /** Después de hoy, el día en que se junta más de lo que sale. `null` si ninguno pesa. */
  crowded: CrowdedDay | null;
}
export interface CrowdedDay {
  date: IsoDate;
  outMinor: Minor;
  /** Cuántas cosas salen. */
  count: number;
}

// ── Control (0.2): cadena, cierres, arqueo y señales ─────────────────────────────────

export type IntegrityProblem =
  | { code: 'chain_broken'; pos: number; actionId: Id } // hash que no sale del contenido
  | { code: 'chain_gap'; pos: number } // falta una posición
  | { code: 'action_unchained'; actionId: Id }
  | { code: 'movement_changed'; transactionId: Id; accountId: Id; seq: number } // no coincide con su último sello
  | { code: 'movement_unsealed'; transactionId: Id; accountId: Id; seq: number }
  | { code: 'movement_missing'; transactionId: Id } // tiene sello y ya no está en el libro
  | { code: 'seq_gap'; accountId: Id; seq: number } // falta un número de la cuenta
  | { code: 'count_changed'; cashCountId: Id } // un arqueo ya no dice lo que se anotó, o falta
  | { code: 'journal_changed'; journalEntryId: Id } // un asiento de ajuste cambió por fuera, falta o sobra
  | { code: 'statement_changed'; statementId: Id } // una conciliación terminada ya no dice lo que se terminó, o falta
  | { code: 'filing_changed'; filingId: Id } // lo presentado ya no dice lo que se anotó, o falta
  | { code: 'invoice_changed'; invoiceId: Id; kind: InvoiceKind; number: number | null } // un documento emitido ya no dice lo que decía, o falta
  | { code: 'collection_changed'; invoiceId: Id; number: number | null } // lo cobrado de una factura no es lo que dicen sus cobros
  | { code: 'attachment_changed'; attachmentId: Id; transactionId: Id } // la foto no es la que se guardó, o su ficha no es la del historial
  | { code: 'attachment_missing'; attachmentId: Id } // el historial la nombra y ya no está
  | { code: 'closing_drift'; closingId: Id; throughDate: IsoDate } // lo cerrado ya no suma lo que sumaba
  | { code: 'code_orphan'; verificationCode: string }; // un código emitido apunta a un punto de la cadena que ya no es ese

export interface IntegrityReport {
  ok: boolean;
  checkedAt: Timestamp;
  actions: number;
  movements: number;
  /** Fotos y PDF comprobados, también los quitados. */
  attachments: number;
  /** Desde cuándo cubre la cadena (los datos previos se sellaron ese día). */
  since: Timestamp | null;
  head: { pos: number; hash: string } | null;
  /** Huella corta del libro, igual en dos dispositivos con los mismos datos. Ej. «7K2M-9QXC». */
  fingerprint: string;
  problems: IntegrityProblem[]; // como mucho 100
  problemCount: number;
}

export interface AccountSnapshot {
  accountId: Id;
  name: string;
  balanceMinor: Minor;
  /** Último número de la cuenta al cerrar. */
  lastSeq: number;
}
/** El periodo en una cuenta: había + entró − salió + lo demás = queda. Sin lo que guarda un san, como en Inicio. */
export interface ClosingRun {
  /** Lo que guardó el cierre anterior. 0 si no hay ninguno. */
  beforeMinor: Minor;
  /** Saldos con los que se abrieron cuentas y lo que se movió con un san. Casi siempre 0. */
  otherMinor: Minor;
  balanceMinor: Minor;
  /**
   * Dos cuentas hechas por separado dan lo mismo: los saldos de hoy, y los del cierre anterior más todo lo anotado desde
   * entonces. Sin eso el mes no lleva sello.
   */
  squares: boolean;
}
export interface PeriodClosing {
  id: Id;
  workspaceId: Id;
  /** Primer día que cierra: el siguiente al cierre anterior. null: desde el principio del libro. */
  fromDate: IsoDate | null;
  throughDate: IsoDate;
  note: string;
  /** Saldos al final de throughDate. */
  accounts: AccountSnapshot[];
  /** Totales de fromDate a throughDate. */
  totals: Totals;
  /** De dónde se venía y en cuánto quedó. */
  run: ClosingRun;
  /** Código de verificación, sin guiones (formatCode). null: el cierre vino con un espacio importado. */
  code: string | null;
  closedAt: Timestamp;
  reopenedAt: Timestamp | null;
  reopenReason: string | null;
}

export interface CashCount {
  id: Id;
  workspaceId: Id;
  accountId: Id;
  date: IsoDate;
  expectedMinor: Minor;
  countedMinor: Minor;
  /** counted − expected. Positivo: sobra; negativo: falta. */
  differenceMinor: Minor;
  breakdown: Array<{ valueMinor: Minor; quantity: number }> | null;
  note: string;
  /** El ajuste o, en un cierre del día, la venta. */
  adjustmentTransactionId: Id | null;
  /** `day_sales`: lo que sobraba se anotó como la venta del día. */
  mode: 'check' | 'day_sales';
  createdAt: Timestamp;
}

export type SignalRule =
  | 'backdated' // anotado mucho después de su fecha
  | 'lowered' // un monto se rebajó después de registrarlo
  | 'late_void' // se anuló días después
  | 'changed_after_count' // se tocó algo anterior a un arqueo ya hecho
  | 'unusual_amount' // muy fuera de lo habitual en su categoría
  | 'duplicate'
  | 'count_difference'; // un arqueo que no cuadró
export interface Signal {
  key: string;
  rule: SignalRule;
  /** high: conviene mirarlo hoy. */
  weight: 'high' | 'normal';
  /** Fecha del movimiento o del arqueo. El día en que pasó lo que se señala va en facts.on. */
  date: IsoDate;
  transactionId: Id | null;
  cashCountId: Id | null;
  accountId: Id | null;
  /** Datos con los que la interfaz escribe el porqué (nunca texto ya compuesto). */
  facts: Record<string, string | number>;
  reviewed: { at: Timestamp; note: string } | null;
}

// ── Lo pendiente: un registro para Inicio, las insignias, los avisos y el cierre (services/attention.ts) ──

/** Destino de la navegación donde se atiende. */
export type DestinationKey = 'movements' | 'upcoming' | 'people' | 'accounts' | 'analysis' | 'control' | 'settings';

export type AttentionKind =
  | 'schedule_due' // un fijo que espera a que la persona lo registre u omita
  | 'schedule_held' // un fijo que algo impide registrar: facts.reason
  | 'debt_due'
  | 'card_due' // el último corte de una tarjeta, vencido o por vencer
  | 'invoice_overdue'
  | 'account_negative'
  | 'integrity_failed'
  | 'goal_over_balance' // lo apartado pasa del saldo de su cuenta
  | 'batch_unbalanced'
  | 'duplicate'
  | 'statement_open'
  | 'backup_overdue'
  | 'account_unreconciled'
  | 'cash_uncounted'
  | 'receipt_missing'
  | 'movement_unclassified'
  | 'signal'
  | 'book_missing' // en el mes que se cierra no hay ni un movimiento
  | 'question_open' // sin contestar
  | 'proposal_waiting' // lo que propuso un asistente y espera que la persona lo acepte o lo descarte
  | 'filing_due' // lo que se declara y no se ha marcado como presentado
  | 'forecast_short' // con lo anotado y lo que viene, el dinero no llega a ese día
  | 'period_open'; // un mes terminado y sin cerrar

export interface AttentionItem {
  /** Estable, `${kind}:${id}`: sirve a las listas, a los avisos y a posponer. La de un fijo lleva su fecha: la de enero no hereda lo que se pospuso en diciembre. */
  key: string;
  kind: AttentionKind;
  destination: DestinationKey;
  /** now: cuenta en la insignia. soon: solo en la lista. closing: solo al cerrar un periodo. */
  urgency: 'now' | 'soon' | 'closing';
  /** 1, o cuántos agrupa: los movimientos sin categoría, las preguntas. */
  count: number;
  amountMinor: Minor | null;
  date: IsoDate | null;
  /** A dónde lleva. null: a la pantalla del destino, filtrada. */
  ref: EntityRef | null;
  /** Datos con los que la interfaz escribe la línea (nunca texto ya compuesto). */
  facts: Record<string, string | number>;
  /** Pospuesto: vuelve ese día. Solo sale si se pide (`attention.list` con `snoozed`). */
  snoozedUntil?: IsoDate;
}

export interface VerificationResult {
  /** unknown: ese código no salió de este libro. changed: el libro ya no da lo que se imprimió. */
  status: 'match' | 'changed' | 'unknown';
  workspaceId: Id | null;
  kind: 'report' | 'closing' | null;
  title: string | null;
  createdAt: Timestamp | null;
  /** false: el historial de cuando se imprimió ya no está o se reescribió, aunque las cifras coincidan. */
  historyIntact: boolean | null;
  /** Totales que se imprimieron y los que da hoy la misma receta. */
  printed: Totals | null;
  current: Totals | null;
  /** Lo mismo con el saldo final. Puede ser lo único que cambió: un movimiento anterior al periodo. */
  printedBalanceMinor: Minor | null;
  currentBalanceMinor: Minor | null;
  /** Cuentas de los libros que hoy dan otras cifras. null: el papel no traía los libros. */
  booksChanged: number | null;
}

// ── Uso profesional (esquema 4). docs/PLAN-0.2.md §9 ─────────────────────────────────
// Entidades tal como se guardan. Cada servicio exporta además los tipos de sus resultados.

export type ContactKind = 'customer' | 'supplier' | 'both' | 'other';
export type TaxIdKind = 'rnc' | 'cedula' | 'passport' | 'other';
/** Un contacto es una opción del campo con papel 'contact'; `id` es el de la opción. */
export interface Contact {
  id: Id;
  workspaceId: Id;
  name: string;
  active: boolean;
  kind: ContactKind;
  legalName: string;
  taxId: { kind: TaxIdKind; value: string } | null;
  phone: string;
  email: string;
  address: string;
  notes: string;
  creditDays: number | null;
  creditLimitMinor: Minor | null;
}

/** vat: va dentro del total (ITBIS). withholding: se retiene de lo que se cobra o se paga. */
export type TaxKind = 'vat' | 'withholding';
export interface Tax {
  id: Id;
  workspaceId: Id;
  key: string | null;
  name: string;
  kind: TaxKind;
  /** Puntos básicos: 18 % = 1800. */
  rateBp: number;
  appliesTo: AppliesTo;
  sortOrder: number;
  /** false: ya no se ofrece. Lo que la llevaba la conserva. */
  active: boolean;
  /** Primer y último día en que vale. null: sin límite. Manda la fecha de lo que se anota, no la de hoy. */
  from: IsoDate | null;
  to: IsoDate | null;
}
/** Un impuesto dentro de un movimiento: sobre cuánto y cuánto. */
export interface TaxAmount {
  taxId: Id;
  baseMinor: Minor;
  amountMinor: Minor;
}

/** Comprobante: qué documento respalda qué. Lo que se puede deducir de lo enlazado (contacto, tipo) va en null. */
/** Lo que piden los formatos y no se deduce del movimiento. Todo se puede dejar sin poner. */
export interface VoucherExtra {
  /** RNC de quien emitió, tal como lo dice el e-CF: reconoce la misma factura aunque la ficha elegida lleve otro. */
  issuerTaxId?: string;
  /** 1 a 7: forma de pago del 606. Sin ella, sale de la cuenta con la que se pagó. */
  paymentMethod?: number;
  /** 1 a 9: tipo de retención de ISR del 606. */
  isrType?: number;
  /** Casilla del IT-1 donde va el ITBIS retenido: 39, 40, 42, 43, 44 o 47. */
  withholdingBox?: number;
  /** Para qué ventas fue la compra. */
  vatUse?: 'exports' | 'goods' | 'services';
  /** Por qué su ITBIS se va al costo. */
  costReason?: 'exempt' | 'building' | 'other';
  /** Parte del ITBIS sujeta a proporcionalidad. */
  proportionalMinor?: Minor;
  /** En un papel unido, lo apartado por ser de algo anulado: vuelve al restaurarlo (voucher-store.ts). Solo lo escribe el núcleo. */
  aside?: Partial<Record<'goodsMinor' | 'servicesMinor' | 'selectiveMinor' | 'otherTaxesMinor' | 'tipMinor' | 'vatToCostMinor' | 'proportionalMinor', Minor>>;
  /** Pago al exterior (609). */
  foreign?: { country: string; serviceDetail: number | null; related: boolean; /** Para el IR-17. Sin ello, sale del detalle del servicio. */ concept?: 'royalties' | 'digital' | 'other'; /** Para el 609. Sin ello, una empresa. */ person?: 'natural' | 'company' };
  /** Lo que no venía en el comprobante y se calculó. Mientras esté, es un borrador por confirmar. */
  estimated?: Array<'vat' | 'split'>;
}

export interface Voucher {
  id: Id;
  workspaceId: Id;
  /** Me lo dieron o lo di yo. */
  side: 'received' | 'issued';
  /** 'B0100000123', 'E310000000001'. null: la persona dijo que no tiene. */
  number: string | null;
  docDate: IsoDate;
  /** Mes en que se informa ('YYYY-MM'). */
  reportMonth: string;
  contactId: Id | null;
  modifies: string | null;
  purchaseType: number | null;
  incomeType: number | null;
  goodsMinor: Minor;
  servicesMinor: Minor;
  selectiveMinor: Minor;
  otherTaxesMinor: Minor;
  tipMinor: Minor;
  vatToCostMinor: Minor;
  extra: VoucherExtra;
  /** 'typed', 'invoice', 'qr', 'xml'… */
  source: string;
  links: Array<{ transactionId: Id | null; debtEntryId: Id | null; invoiceId: Id | null }>;
  voidedAt: Timestamp | null;
  voidCode: number | null;
  voidReason: string | null;
  createdAt: Timestamp;
}

/** 'credit_note': nota de crédito. Tiene las mismas líneas, pero resta. */
export type InvoiceKind = 'quote' | 'invoice' | 'credit_note';
export interface InvoiceLine {
  description: string;
  /** Milésimas: 1.5 = 1500. */
  quantityMilli: number;
  unitPriceMinor: Minor;
  discountMinor: Minor;
  taxId: Id | null;
  taxMinor: Minor;
  /** Lo que cobra la línea, con descuento e impuesto. */
  totalMinor: Minor;
}
export interface Invoice {
  id: Id;
  workspaceId: Id;
  kind: InvoiceKind;
  number: number | null;
  status: 'draft' | 'issued' | 'voided';
  contactId: Id | null;
  issueDate: IsoDate;
  dueDate: IsoDate | null;
  fiscalNumber: string | null;
  categoryOptionId: Id | null;
  notes: string;
  lines: InvoiceLine[];
  subtotalMinor: Minor;
  discountMinor: Minor;
  taxMinor: Minor;
  totalMinor: Minor;
  quoteId: Id | null;
  /** En una nota de crédito, la factura que corrige. */
  relatedInvoiceId: Id | null;
  debtEntryId: Id | null;
  issuedAt: Timestamp | null;
  voidedAt: Timestamp | null;
  voidReason: string | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** Extracto del banco que se está comparando con una cuenta. */
export interface BankStatement {
  id: Id;
  workspaceId: Id;
  accountId: Id;
  source: 'manual' | 'file' | 'text';
  fileName: string | null;
  fromDate: IsoDate | null;
  throughDate: IsoDate;
  openingMinor: Minor | null;
  closingMinor: Minor;
  status: 'open' | 'done' | 'discarded';
  doneAt: Timestamp | null;
  createdAt: Timestamp;
}
export interface BankStatementLine {
  id: Id;
  statementId: Id;
  ord: number;
  date: IsoDate;
  description: string;
  reference: string;
  /** Con signo: + entra, − sale. */
  amountMinor: Minor;
  ignored: boolean;
  transactionIds: Id[];
}

export type LedgerClass = 'asset' | 'liability' | 'equity' | 'income' | 'cost' | 'expense';
export interface LedgerAccount {
  id: Id;
  workspaceId: Id;
  code: string;
  name: string;
  class: LedgerClass;
  systemKey: string | null;
  archivedAt: Timestamp | null;
}
export interface JournalEntry {
  id: Id;
  workspaceId: Id;
  number: number;
  date: IsoDate;
  memo: string;
  totalMinor: Minor;
  lines: Array<{ ledgerAccountId: Id; debitMinor: Minor; creditMinor: Minor; note: string }>;
  voidedAt: Timestamp | null;
  voidReason: string | null;
  createdAt: Timestamp;
}

export interface BudgetLine {
  id: Id;
  workspaceId: Id;
  optionId: Id;
  direction: Direction;
  /** 'YYYY-MM'. Vale desde ese mes hasta que otra línea lo cambie. */
  fromMonth: string;
  amountMinor: Minor;
}

/** Dinero apartado dentro de una cuenta: sigue ahí, pero deja de estar disponible. */
export interface Goal {
  id: Id;
  workspaceId: Id;
  accountId: Id;
  name: string;
  color: string | null;
  targetMinor: Minor | null;
  targetDate: IsoDate | null;
  sortOrder: number;
  closedAt: Timestamp | null;
  /** Lo que hay apartado. En uno cerrado, lo que había al cerrarlo (ya no cuenta como apartado). */
  savedMinor: Minor;
}
/** Una línea de un apartado: + se metió, − se sacó. */
export interface GoalMove {
  id: Id;
  goalId: Id;
  amountMinor: Minor;
  date: IsoDate;
  note: string;
  createdAt: Timestamp;
}

export interface Attachment {
  id: Id;
  transactionId: Id;
  sha256: string;
  name: string;
  mime: 'image/webp' | 'image/jpeg' | 'image/png' | 'application/pdf';
  size: number;
  width: number | null;
  height: number | null;
  createdAt: Timestamp;
}
