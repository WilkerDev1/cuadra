// La devolución del contador: un archivo con propuestas sobre el libro de su cliente, no otro libro. Nada se funde:
// cada propuesta señala un movimiento por su id y dice qué sello tenía cuando el contador lo vio.
import type { TransferDraft, TxDraft } from '../services/transactions';
import type { TransactionRecord } from '../sql/rows';
import { formatTaxId, type TaxIdValue } from '../fiscal/tax-id';
import type { AppliesTo, ContactKind, Direction, FieldValue, Id, IsoDate, LedgerClass, Minor, TaxAmount, TaxKind, Timestamp, TxKind } from '../types';
import type { ErrorCode } from '../errors';

export interface ChainPoint {
  pos: number;
  hash: string;
}

/**
 * Lo que se puede proponer. Monto, fecha y cuenta de un movimiento no: para eso están la pregunta, o anularlo y
 * anotarlo otra vez, que dejan rastro.
 */
export type ReviewOp =
  | { op: 'classify'; transactionId: Id; seal: string; values: Record<Id, FieldValue | null> }
  | { op: 'note'; transactionId: Id; seal: string; description?: string; notes?: string }
  /** `movedTo`: en la copia se pasó a otra cuenta y este lo sustituye (viaja aparte, como uno nuevo). */
  | { op: 'void'; transactionId: Id; seal: string; reason: string | null; movedTo?: Id }
  /** Cómo quedan sus impuestos, todos. []: se quitan. */
  | { op: 'taxes'; transactionId: Id; seal: string; taxes: TaxAmount[] }
  /** El nombre de una opción y la ficha de un contacto. No llevan sello: `was` dice qué ponía antes en lo mismo. */
  | { op: 'option'; optionId: Id; set: Partial<OptionSheet>; was: Partial<OptionSheet> }
  /** `otherId`: el lado de entrada de una transferencia. */
  | { op: 'add'; id: Id; otherId?: Id; draft: TxDraft | TransferDraft }
  /** Asiento de ajuste. El número lo pone el libro del cliente. */
  | { op: 'journal'; id: Id; date: IsoDate; memo: string; lines: ReviewEntryLine[] };

/** Una opción por dentro: su nombre y, si es un contacto, su ficha. */
export interface OptionSheet {
  label: string;
  kind: ContactKind;
  legalName: string;
  taxId: TaxIdValue | null;
  phone: string;
  email: string;
  address: string;
  notes: string;
  creditDays: number | null;
  creditLimitMinor: Minor | null;
}
export const SHEET_KEYS = ['label', 'kind', 'legalName', 'taxId', 'phone', 'email', 'address', 'notes', 'creditDays', 'creditLimitMinor'] as const satisfies ReadonlyArray<keyof OptionSheet>;
export const BLANK_SHEET: Omit<OptionSheet, 'label'> = {
  kind: 'other', legalName: '', taxId: null, phone: '', email: '', address: '', notes: '', creditDays: null, creditLimitMinor: null,
};

/** Lleva el código y el nombre de la cuenta: si el contador la creó, el cliente aún no la tiene. */
export interface ReviewEntryLine {
  ledgerAccountId: Id;
  code: string;
  name: string;
  class: LedgerClass;
  debitMinor: Minor;
  creditMinor: Minor;
  note: string;
}

/** Opción que usa alguna propuesta. Si el cliente no la tiene, se busca por su nombre o se crea. */
export interface ReviewOption {
  id: Id;
  fieldId: Id;
  label: string;
  color: string | null;
  appliesTo: AppliesTo;
}

/** Impuesto que lleva alguna propuesta. Si el cliente no lo tiene, se busca el de la misma clave y tasa, y si no, se dice su nombre. */
export interface ReviewTax {
  id: Id;
  key: string | null;
  name: string;
  kind: TaxKind;
  rateBp: number;
}

export interface ReviewQuestion {
  id: Id;
  text: string;
  askedAt: Timestamp;
  answer: string | null;
  answeredAt: Timestamp | null;
  closedAt: Timestamp | null;
  transactionIds: Id[];
}

export interface ReviewFile {
  format: 'cuadra-review';
  /** 2 solo si lleva impuestos o fichas: una versión anterior los perdería sin decirlo. */
  formatVersion: 1 | 2;
  id: Id;
  workspaceId: Id;
  /** Último eslabón del libro que recibió el contador. */
  base: ChainPoint;
  createdAt: Timestamp;
  /** Mes que se revisó ('2026-05'). */
  period: string;
  /** Quién lo devuelve. */
  from: string;
  ops: ReviewOp[];
  options: ReviewOption[];
  taxes?: ReviewTax[];
  questions: ReviewQuestion[];
  /** Hasta dónde propone cerrar. */
  closeThrough: IsoDate | null;
}

export interface MovementRef {
  id: Id;
  seq: number;
  accountId: Id;
  kind: TxKind;
  direction: Direction;
  amountMinor: Minor;
  date: IsoDate;
  description: string;
}

/**
 * - ready: se puede aplicar.
 * - already: el libro ya lo dice.
 * - conflict: el movimiento cambió después de mandar el libro. Si no se decide, vale lo del cliente.
 * - blocked: no se puede (`reason`: mes cerrado, conciliado, cuenta archivada…).
 */
export type ProposalState = 'ready' | 'already' | 'conflict' | 'blocked';

export type ProposalValue = FieldValue | { type: 'tax'; baseMinor: Minor; amountMinor: Minor } | { type: 'money'; amountMinor: Minor } | string | null;

export interface ProposalLine {
  /** 'field:<id>', 'tax:<id>', 'contact:<dato de la ficha>', 'label', 'description', 'notes', 'status', 'void_reason'. */
  path: string;
  /** El nombre del impuesto de un 'tax:<id>', lo tenga o no este libro. */
  name?: string;
  /** Lo que dice el libro ahora. */
  old: ProposalValue;
  /** Lo que propone el contador. Una opción que aún no existe lleva `label`. */
  new: ProposalValue;
  label?: string;
}

export interface Proposal {
  /** Su lugar en el archivo: con él se acepta o se rechaza. */
  index: number;
  op: ReviewOp['op'];
  state: ProposalState;
  reason: ErrorCode | null;
  /** Lo que concreta la razón, como en un DomainError. */
  details: Record<string, unknown> | null;
  /** El movimiento como está en el libro o, en un alta, como quedaría (seq 0). null: ya no está. */
  movement: MovementRef | null;
  /** En una transferencia nueva, a qué cuenta entra. */
  toAccountId: Id | null;
  lines: ProposalLine[];
  /** En 'option', de quién o de qué categoría habla, como se llama en este libro. */
  option: { id: Id; fieldId: Id; label: string; contact: boolean; isNew: boolean } | null;
  /** Solo en un asiento de ajuste, que no tiene movimiento. */
  entry: { id: Id; date: IsoDate; memo: string; totalMinor: Minor; lines: ReviewEntryLine[] } | null;
}

/** Lo que el contador cambió en su copia y no viaja en la devolución. */
export interface NotReturned {
  /** amount, date, kind, taxes, restore, opening, new_account: de un movimiento. attachment: una foto. option: una opción nueva sin usar, desactivada o fundida. journal_void: un asiento suyo. split: una compra del cliente que se repartió de nuevo. Lo demás es el tipo de cosa que tocó ('account', 'debt'…). */
  what: string;
  count: number;
  transactionIds: Id[];
}

/** Un valor de la ficha como línea de propuesta. */
export function sheetValue(key: keyof OptionSheet, value: OptionSheet[keyof OptionSheet] | undefined): ProposalValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'object') return formatTaxId(value);
  if (typeof value === 'number') return key === 'creditLimitMinor' ? { type: 'money', amountMinor: value } : { type: 'number', value };
  return value;
}
export const sheetPath = (key: keyof OptionSheet): string => (key === 'label' ? key : `contact:${key}`);

/** Fila de `transactions` → lo que se enseña de ella. */
export const movementRef = (t: TransactionRecord): MovementRef => ({
  id: t.id,
  seq: Number(t.seq),
  accountId: t.account_id,
  kind: t.kind as TxKind,
  direction: t.direction as Direction,
  amountMinor: Number(t.amount_minor),
  date: t.date,
  description: t.description,
});
