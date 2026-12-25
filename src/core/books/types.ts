// Lo que entregan los libros. Solo formas: quien lo pinta no suma, no resta y no decide signos.
//
// - Cada documento dice su base: devengada (cuando nace la obligación) o efectivo (cuando se mueve el dinero).
// - Cada cifra lleva `open`: qué abrir para ver lo que la forma.
// - Los montos de los estados ya vienen con el signo con el que se leen: un ingreso y un gasto son positivos.
import type { Currency, DebtSide, Id, IsoDate, LedgerClass, Minor, Timestamp, TxFilter } from '../types';
import type { BalanceGroup, ChartKind } from './catalog';
import type { BookAccount, LinkHow, LinkSource } from './chart';

export type { BalanceGroup, BookAccount, ChartKind, LinkHow, LinkSource };
export type Basis = 'accrual' | 'cash';

/** Qué abrir para ver de dónde sale una cifra. */
export type BookOpen =
  /** `books.ledger` con esto mismo. */
  | { type: 'ledger'; accountIds: Id[]; from: IsoDate | null; to: IsoDate; cashOnly?: boolean; loans?: boolean }
  | { type: 'movements'; filter: TxFilter }
  | { type: 'debts'; ids: Id[] }
  | { type: 'invoices'; ids: Id[] }
  | { type: 'money_accounts'; ids: Id[] }
  /** El estado de resultados de esas fechas. */
  | { type: 'income_statement'; from: IsoDate | null; to: IsoDate }
  /** La pantalla de enlaces, en esas filas. */
  | { type: 'links'; source: 'account' | 'option' | 'tax'; ids: Id[] };

/** De dónde viene una línea del diario o del mayor. */
export type LineSource =
  | { type: 'movement'; id: Id; accountId: Id; seq: number }
  | { type: 'debt'; id: Id; entryId: Id | null }
  | { type: 'invoice'; id: Id; number: number; debtId: Id }
  | { type: 'journal'; id: Id; number: number };

export interface AccountRef {
  accountId: Id;
  code: string;
  name: string;
}

export interface BookHeader {
  workspaceId: Id;
  workspaceName: string;
  currency: Currency;
  basis: Basis;
  from: IsoDate | null;
  to: IsoDate;
}

// ── Catálogo ─────────────────────────────────────────────────────────────────────────

export interface CatalogAccount extends BookAccount {
  /** La usa el motor o recibe dinero, categorías o impuestos: no se archiva. */
  locked: boolean;
  /** Admite asientos de ajuste. */
  postable: boolean;
}
export interface Catalog {
  workspaceId: Id;
  kind: ChartKind;
  /** false: nadie ha tocado los libros y no hay nada guardado. */
  started: boolean;
  /** Por código. */
  accounts: CatalogAccount[];
}

/** A dónde va cada cuenta de dinero, categoría e impuesto. */
export interface LinkView {
  source: LinkSource;
  sourceId: Id;
  label: string;
  /** Falso en opciones desactivadas: su historia sigue contando. */
  active: boolean;
  target: AccountRef;
  how: LinkHow;
  /** Desde cuándo va ahí; null: desde siempre. Con meses cerrados, un cambio vale desde el día siguiente al cierre. */
  since: IsoDate | null;
}

// ── Diario y mayor ───────────────────────────────────────────────────────────────────

export type EntryKind = 'movement' | 'transfer' | 'split' | 'opening' | 'debt' | 'invoice' | 'settlement' | 'adjustment';
export interface EntryLine extends AccountRef {
  debitMinor: Minor;
  creditMinor: Minor;
  source: LineSource;
  note: string;
}
export interface BookEntry {
  /** Estable: sirve de clave de lista. */
  key: string;
  /** Lugar dentro del rango pedido, desde 1. */
  position: number;
  date: IsoDate;
  kind: EntryKind;
  /** Solo en `settlement`: si se perdonó o se dio por saldada. */
  settledAs?: 'paid' | 'forgiven';
  memo: string;
  lines: EntryLine[];
  totalMinor: Minor;
}
export interface JournalBook extends BookHeader {
  entries: BookEntry[];
  nextCursor: string | null;
}

export interface LedgerLine {
  key: string;
  date: IsoDate;
  memo: string;
  account: AccountRef;
  debitMinor: Minor;
  creditMinor: Minor;
  /** Saldo después de la línea, con el signo natural de la cuenta. */
  balanceMinor: Minor;
  /** Contra qué cuentas fue. */
  against: AccountRef[];
  source: LineSource;
}
export interface LedgerBook extends BookHeader {
  accounts: Array<AccountRef & { class: LedgerClass }>;
  /** Con saldo natural en el debe. Si no, en el haber. Los saldos ya vienen con ese signo. */
  debitNature: boolean;
  openingMinor: Minor;
  debitMinor: Minor;
  creditMinor: Minor;
  /** Lo que se movió, con el signo de su naturaleza: en una cuenta de resultado, la cifra del estado que la abre. */
  netMinor: Minor;
  closingMinor: Minor;
  lines: LedgerLine[];
  nextCursor: string | null;
}

// ── Balanza ──────────────────────────────────────────────────────────────────────────

export interface TrialRow extends AccountRef {
  class: LedgerClass;
  /** Saldos en su columna: uno de los dos es cero. */
  openingDebitMinor: Minor;
  openingCreditMinor: Minor;
  debitMinor: Minor;
  creditMinor: Minor;
  closingDebitMinor: Minor;
  closingCreditMinor: Minor;
  open: BookOpen;
}
/** Las tres parejas de debe y haber. */
export type TrialSums = Omit<TrialRow, keyof AccountRef | 'class' | 'open'>;
export interface TrialBalance extends BookHeader {
  rows: TrialRow[];
  /** El subtotal de cada clase que tiene cuentas, en su orden. */
  classes: Array<TrialSums & { class: LedgerClass }>;
  totals: TrialSums;
  /** Debe = haber en las tres parejas. Siempre, salvo un fallo del programa o un libro alterado por fuera. */
  balanced: boolean;
}

// ── Estados ──────────────────────────────────────────────────────────────────────────

/** Una cifra y, si se pidió comparar, la de antes. */
export interface Figure {
  minor: Minor;
  compareMinor: Minor | null;
  changeMinor: Minor | null;
  /** Cambio sobre la cifra anterior (0.25 = 25 % más). null si antes era cero, si cambió de signo o si no se compara. */
  changeShare: number | null;
  open: BookOpen;
}
export interface FigureLine extends Figure {
  key: string;
  /** null en lo que se calcula (resultado del ejercicio, tarjetas en el flujo). */
  account: AccountRef | null;
}
export interface FigureSection<K extends string> {
  key: K;
  /** Sin líneas si no hubo nada. */
  lines: FigureLine[];
  total: Figure;
}

export type CompareWith = 'previous' | 'last_year';
export interface ComparePeriod {
  with: CompareWith;
  from: IsoDate;
  to: IsoDate;
}

export interface IncomeStatement extends BookHeader {
  basis: 'accrual';
  compare: ComparePeriod | null;
  income: FigureSection<'income'>;
  cost: FigureSection<'cost'>;
  /** Ingresos menos costo. */
  gross: Figure;
  otherIncome: FigureSection<'other_income'>;
  expense: FigureSection<'expense'>;
  /** Resultado del periodo. Negativo: pérdida. */
  net: Figure;
  /** Cuánto cambiaría `net` con lo fechado después de `to` dentro del periodo pedido. No está en ninguna otra cifra. */
  scheduledMinor: Minor;
}

export interface BalanceSheet extends BookHeader {
  from: null;
  basis: 'accrual';
  compareTo: IsoDate | null;
  fiscalYear: { from: IsoDate; to: IsoDate; label: string };
  assets: { current: FigureSection<'current'>; nonCurrent: FigureSection<'non_current'>; total: Figure };
  liabilities: { current: FigureSection<'current'>; nonCurrent: FigureSection<'non_current'>; total: Figure };
  /** Con dos líneas calculadas: `accumulated` (años anteriores) y `year_result` (lo que va del ejercicio). */
  equity: FigureSection<'equity'>;
  liabilitiesAndEquity: Figure;
  balanced: boolean;
}

export type CashFlowSection = 'operating' | 'investing' | 'financing';
export interface CashFlow extends BookHeader {
  from: IsoDate;
  basis: 'cash';
  compare: ComparePeriod | null;
  /** Dinero al empezar: cuentas de dinero que son activo. Las tarjetas son deuda. */
  opening: Figure;
  operating: FigureSection<'operating'>;
  investing: FigureSection<'investing'>;
  financing: FigureSection<'financing'>;
  /** Saldos iniciales puestos dentro del periodo: no es dinero que entrara, es dinero que ya estaba. */
  openingBalances: Figure;
  net: Figure;
  closing: Figure;
  /** Como en el estado de resultados: cuánto cambiaría `net` con lo fechado después de `to`. */
  scheduledMinor: Minor;
}

// ── Asientos de ajuste ───────────────────────────────────────────────────────────────

export interface AdjustmentLineInput {
  ledgerAccountId: Id;
  debitMinor?: Minor;
  creditMinor?: Minor;
  note?: string;
}
export interface AdjustmentInput {
  workspaceId: Id;
  date: IsoDate;
  memo: string;
  lines: AdjustmentLineInput[];
}
export interface Adjustment {
  id: Id;
  workspaceId: Id;
  number: number;
  date: IsoDate;
  memo: string;
  totalMinor: Minor;
  lines: Array<AccountRef & { debitMinor: Minor; creditMinor: Minor; note: string }>;
  voidedAt: Timestamp | null;
  voidReason: string | null;
  createdAt: Timestamp;
}

// ── Comprobador ──────────────────────────────────────────────────────────────────────

export const CHECK_CODES = [
  'unclassified_movements',
  'unclassified_charges',
  'category_unlinked',
  'tax_without_category',
  'debt_settled_with_balance',
  'debt_overpaid',
  'invoice_without_charge',
  'control_adjusted',
  'card_in_favor',
  'contrary_balance',
  'class_mismatch',
] as const;
export type CheckCode = (typeof CHECK_CODES)[number];
export interface CheckItem {
  id: Id;
  label: string;
  count: number;
  minor: Minor;
  open: BookOpen;
}
export interface CheckIssue {
  code: CheckCode;
  /** fix: los estados salen mal mientras siga ahí. review: puede ser correcto, pero conviene mirarlo. */
  level: 'fix' | 'review';
  /** Cuántos movimientos, deudas o cuentas. */
  count: number;
  /** Cuánto dinero, sin signo. */
  minor: Minor;
  items: CheckItem[];
  open: BookOpen;
}
export interface BooksCheck {
  workspaceId: Id;
  asOf: IsoDate;
  currency: Currency;
  /** Todo el debe suma lo mismo que todo el haber: lo que dice la balanza al final, sin tener que armarla. */
  balanced: boolean;
  /** Sin nada que arreglar (puede quedar algo por revisar). */
  ready: boolean;
  issues: CheckIssue[];
}

export type { DebtSide };
