// La devolución del contador: un archivo con propuestas sobre el libro de su cliente, no otro libro. Nada se funde:
// cada propuesta señala un movimiento por su id y dice qué sello tenía cuando el contador lo vio.
import type { TransferDraft, TxDraft } from '../services/transactions';
import type { TransactionRecord } from '../sql/rows';
import type { AppliesTo, Direction, FieldValue, Id, IsoDate, LedgerClass, Minor, Timestamp, TxKind } from '../types';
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
  | { op: 'void'; transactionId: Id; seal: string; reason: string | null }
  /** `otherId`: el lado de entrada de una transferencia. */
  | { op: 'add'; id: Id; otherId?: Id; draft: TxDraft | TransferDraft }
  /** Asiento de ajuste. El número lo pone el libro del cliente. */
  | { op: 'journal'; id: Id; date: IsoDate; memo: string; lines: ReviewEntryLine[] };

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
  formatVersion: 1;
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

export interface ProposalLine {
  /** Como en el historial: 'field:<id>', 'description', 'notes', 'status'. */
  path: string;
  /** Lo que dice el libro ahora. */
  old: FieldValue | string | null;
  /** Lo que propone el contador. Una opción que aún no existe lleva `label`. */
  new: FieldValue | string | null;
  label?: string;
}

export interface Proposal {
  /** Su lugar en el archivo: con él se acepta o se rechaza. */
  index: number;
  op: ReviewOp['op'];
  state: ProposalState;
  reason: ErrorCode | null;
  /** El movimiento como está en el libro o, en un alta, como quedaría (seq 0). null: ya no está. */
  movement: MovementRef | null;
  /** En una transferencia nueva, a qué cuenta entra. */
  toAccountId: Id | null;
  lines: ProposalLine[];
  /** Solo en un asiento de ajuste, que no tiene movimiento. */
  entry: { id: Id; date: IsoDate; memo: string; totalMinor: Minor; lines: ReviewEntryLine[] } | null;
}

/** Lo que el contador cambió en su copia y no viaja en la devolución. */
export interface NotReturned {
  /** amount, date, kind, restore, opening, new_account: de un movimiento. journal_void: un asiento suyo. Lo demás es el tipo de cosa que tocó ('account', 'debt'…). */
  what: string;
  count: number;
  transactionIds: Id[];
}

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
