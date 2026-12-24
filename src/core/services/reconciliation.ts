// Conciliación bancaria (docs/ARCHITECTURE.md 3.12): lo que dice el banco frente a lo anotado, cuenta por cuenta.
//
// - Una abierta por cuenta. Marcar, quitar y emparejar no deja historial: es trabajo a medias. Sí lo dejan abrirla,
//   anotar algo desde ella, ignorar una línea, terminarla, reabrirla y descartarla.
// - Diferencia = saldo del banco − lo conciliado (las terminadas de la cuenta y lo marcado en esta).
// - Lo seguro se marca al abrir. Lo demás se propone: primero lo que ya está anotado, luego un fijo pendiente, el abono
//   de una deuda y, por último, un movimiento nuevo. Nada se crea ni se enlaza sin que se acepte.
// - Que un movimiento conciliado no cambie lo guardan movement-guard.ts y el trigger `reconciled_movement` (005).
import { autofill, type FillContext } from '../autofill';
import { addDays, diffDays } from '../dates';
import { DomainError, isDomainError, isErrorCode, type ErrorCode } from '../errors';
import { statementBalanced } from '../facts';
import { closedThrough } from '../integrity/period';
import { EMPTY_STATEMENT_DIGEST, statementDigests } from '../integrity/statement';
import type { SqlExecutor, SqlValue } from '../ports';
import { fromJson, insertSql, recordValues, selectColumns, toCurrency, type AccountRecord, type StatementLineRowRecord, type StatementRecord, type WorkspaceRecord } from '../sql/rows';
import { balanceOf, type LineState, type StatementBalance } from '../statements/balance';
import { fileInvalid } from '../statements/limits';
import { pairGap } from '../statements/pair';
import { matchStatement, type MatchLine, type MatchMovement, type MatchReason, type NearMatch } from '../statements/match';
import { proposeForLines, readable, type DebtCandidate, type LineProposal, type MovementFill, type PendingCandidate, type TransferCandidate } from '../statements/propose';
import { readStatement, type StatementSource } from '../statements/read';
import type { BalanceCheck, ParsedLine, ParsedStatement, StatementLayout, StatementNote, StatementTable } from '../statements/types';
import type { TaxInput } from '../tax-math';
import { escapeLike, searchTerms } from '../text';
import type { BankStatement, FieldValues, Id, IsoDate, Minor, Mutation, Timestamp, TxFilter, TxKind } from '../types';
import { mutate, readTx, UowError, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { signedSql } from './balances';
import { addEntry, debtMovementKind } from './debts';
import { loadFillContext } from './habits';
import { loadUpcoming, planPost, scheduleItems, writePosts, type PostPlan, type UpcomingState } from './schedules';
import { occurrenceLine, writeOccurrences } from './schedule-store';
import type { StatementMemory } from './settings';
import { insertMovements, type TransferDraft, type TxDraft } from './transactions';
import { voidMovements } from './undo';
import { assertDate, assertMaxLength, MAX_DESCRIPTION_LENGTH, MAX_NOTES_LENGTH } from './validation';

// ── Contrato ─────────────────────────────────────────────────────────────────────────

export interface StatementInput {
  accountId: Id;
  /** El archivo, el texto pegado o las filas de una hoja. Sin esto es a mano: el saldo final y su fecha. */
  source?: StatementSource;
  fileName?: string;
  /** Cómo leer las columnas, cuando lo deducido no vale. Lo que no se diga se deduce. */
  layout?: Partial<StatementLayout>;
  /** Si el archivo trae varias cuentas, cuál: 0 es la primera. */
  index?: number;
  /** Lo que se corrija a mano manda sobre lo que diga el archivo. Con el signo del libro: lo que se debe, en negativo. */
  openingMinor?: Minor;
  closingMinor?: Minor;
  throughDate?: IsoDate;
  /** El archivo dice estar en otra moneda y aun así se quiere usar. */
  ignoreCurrency?: boolean;
  /** Se lee aunque todo esté ya conciliado, para decir cuáles son. Solo para `preview`. */
  listReconciled?: boolean;
}

export interface StatementPreview {
  /** Las cuentas que trae el archivo, por si hay que elegir. Vacío a mano. */
  accounts: Array<{ number: string | null; name: string | null; currency: string | null; lineCount: number; closingMinor: Minor | null }>;
  index: number;
  fromDate: IsoDate | null;
  /** null: el archivo no lo dice y hay que pedirlo. Igual con `closingMinor`. */
  throughDate: IsoDate | null;
  /** `throughDate` la dice el archivo; si no, es la de su última línea y puede quedarse corta. */
  throughDeclared: boolean;
  openingMinor: Minor | null;
  closingMinor: Minor | null;
  /** Lo que se va a traer, ya sin lo repetido. */
  lines: ParsedLine[];
  /** Líneas que se saltan porque ya están en una conciliación terminada. */
  alreadyReconciled: number;
  /** Esas líneas, y en qué puesto iban entre todas. */
  reconciled: Array<{ at: number; line: ParsedLine }>;
  skipped: ParsedStatement['skipped'];
  notes: StatementNote[];
  /** Solo de un PDF: si sus saldos cuadran con sus líneas y, si no, por cuánto y dónde. */
  check: BalanceCheck | null;
  /** Solo si venía en columnas: para enseñarla y corregir `layout`. */
  table: StatementTable | null;
  /** Se leyó como la última vez en esta cuenta. */
  remembered: boolean;
  /** Una tarjeta que enseña lo que debes en positivo: se le dio la vuelta. */
  flipped: boolean;
  /** El número de cuenta del archivo no es el de la última vez. */
  otherAccount: boolean;
  /** Ya hay una sin terminar en esta cuenta. */
  openStatementId: Id | null;
}

export interface StatementMovement {
  id: Id;
  seq: number;
  date: IsoDate;
  kind: TxKind;
  description: string;
  /** Con signo: + entra, − sale. */
  amountMinor: Minor;
  /** Dejó de contar: se anuló después de marcarlo. */
  voided: boolean;
}

export type StatementProposal =
  | { as: 'match'; lineIds: Id[]; transactionIds: Id[]; sure: boolean; reasons: MatchReason[] }
  | LineProposal;

export interface StatementLineView {
  id: Id;
  ord: number;
  date: IsoDate;
  description: string;
  reference: string;
  amountMinor: Minor;
  state: LineState;
  /** Su pareja en el libro. */
  movements: StatementMovement[];
  /** Otras líneas que comparten esa pareja. */
  groupLineIds: Id[];
  /** Se emparejó sola al abrir. */
  auto: boolean;
  ignoredReason: string | null;
  /** Solo en las pendientes. */
  proposal: StatementProposal | null;
  /** Se parece a este movimiento, pero no suma lo mismo: conviene mirarlo antes de anotar otro. */
  near: Omit<NearMatch, 'lineId'> | null;
}

export interface StatementSummary extends StatementBalance {
  statement: BankStatement;
  lineCount: number;
  pendingLines: number;
  /** Diferencia cero y ninguna línea sin resolver: se puede terminar. */
  ready: boolean;
}

export interface StatementView extends StatementSummary {
  accountName: string;
  lines: StatementLineView[];
  /** Marcados sin línea del banco. */
  marked: StatementMovement[];
  /** Están en el libro y no en el banco, del más nuevo al más viejo. Como mucho 2 000. */
  missing: StatementMovement[];
  /**
   * Los que no caben en `missing`, por viejos. Se marcan de una vez con `markBefore`. `beforeSeq`: el corte cae a mitad de
   * `throughDate`, y de ese día solo son los de antes de ese número; los demás están en `missing`.
   */
  earlier: { count: number; amountMinor: Minor; throughDate: IsoDate; beforeSeq: number | null } | null;
}

export interface StatementRecordItem {
  lineId: Id;
  /**
   * Sin `as`, lo que se propone para esa línea. `movement` y `transfer` crean uno nuevo; `schedule` registra una fecha
   * de un fijo; `debt` anota un abono.
   */
  as?: 'movement' | 'transfer' | 'schedule' | 'debt' | 'match';
  /** Con `match`: la pareja que se vio. Si ya no es esa, se dice y no se anota otra cosa. */
  transactionIds?: Id[];
  description?: string;
  notes?: string;
  values?: FieldValues;
  /** Los impuestos que ya van dentro del monto: los de la propuesta, u otros. Sin decirlo, ninguno. */
  taxes?: TaxInput[]; // movement
  /** Por defecto la del banco. */
  date?: IsoDate;
  otherAccountId?: Id; // transfer
  scheduleId?: Id; // schedule
  dueDate?: IsoDate; // schedule
  debtId?: Id; // debt
  /** Cuánto baja la deuda, si parte del pago es interés. */
  principalMinor?: Minor; // schedule, debt
}
export interface StatementRecordResult {
  done: Array<{ lineId: Id; as: StatementProposal['as']; transactionIds: Id[] }>;
  failed: Array<{ lineId: Id; code: ErrorCode; details: Record<string, unknown> }>;
  summary: StatementSummary;
}

export interface StatementHistoryItem {
  statement: BankStatement;
  lineCount: number;
  movementCount: number;
}
export interface AccountReconciliation {
  accountId: Id;
  /** Conciliada hasta esta fecha, o nunca. */
  throughDate: IsoDate | null;
  closingMinor: Minor | null;
  statementId: Id | null;
  /** La que está a medias. */
  openStatementId: Id | null;
}

export interface ReconciliationService {
  /** Lee y dice qué se va a traer, sin guardar nada. */
  preview(input: StatementInput): Promise<StatementPreview>;
  /** Abre la conciliación, marca lo seguro y recuerda cómo se leyó el archivo de esa cuenta. */
  start(input: StatementInput, opts?: { propose?: boolean }): Promise<Mutation<StatementView>>;
  get(id: Id): Promise<StatementView>;
  /** La que está abierta en esa cuenta. */
  current(accountId: Id): Promise<StatementView | null>;
  /**
   * Con qué se puede emparejar a mano una línea: lo de la cuenta que no está en ninguna conciliación, por viejo que sea,
   * de lo más parecido a lo menos. Con `text`, lo que lo lleva en el nombre, en las notas o en el monto.
   */
  candidates(id: Id, lineId: Id, opts: { text?: string; limit: number }): Promise<{ list: StatementMovement[]; total: number }>;
  /** Empareja. Una línea con varios movimientos o un movimiento con varias líneas; tienen que sumar lo mismo. */
  match(id: Id, pairs: ReadonlyArray<{ lineIds: Id[]; transactionIds: Id[] }>): Promise<Mutation<StatementSummary>>;
  /** Deshace la pareja de esas líneas. Los movimientos se quedan en el libro. */
  unmatch(id: Id, lineIds: readonly Id[]): Promise<Mutation<StatementSummary>>;
  /** Marca movimientos sin línea del banco: así se concilia a mano. */
  mark(id: Id, transactionIds: readonly Id[]): Promise<Mutation<StatementSummary>>;
  unmark(id: Id, transactionIds: readonly Id[]): Promise<Mutation<StatementSummary>>;
  /**
   * Da por conciliado todo lo anotado hasta una fecha. Por defecto, el día antes de que empiece el estado de cuenta. Con
   * `beforeSeq`, del último día solo lo de antes de ese número: así se marca justo lo que resume `earlier`.
   */
  markBefore(id: Id, throughDate?: IsoDate, beforeSeq?: number | null): Promise<Mutation<StatementSummary>>;
  /** Deja fuera unas líneas, con el porqué. */
  ignore(id: Id, lineIds: readonly Id[], reason: string): Promise<Mutation<StatementSummary>>;
  unignore(id: Id, lineIds: readonly Id[]): Promise<Mutation<StatementSummary>>;
  /** Acepta lo propuesto o anota lo que falta, en bloque y en una sola acción. Lo que no se pueda, vuelve en `failed`. */
  record(id: Id, items: readonly StatementRecordItem[]): Promise<Mutation<StatementRecordResult>>;
  /**
   * Deshace lo que hizo `record`, con lo que devolvió en `done`: anula lo que creó (y con ello el abono), vuelve a pedir
   * el fijo y suelta las parejas. Lo que ya estaba anotado se queda en el libro, y también lo que desde entonces se
   * emparejó con otra cosa.
   */
  takeBack(id: Id, done: StatementRecordResult['done']): Promise<Mutation<StatementSummary>>;
  /** Corrige lo que dice el banco. `openingMinor: null` lo quita. */
  update(id: Id, patch: { openingMinor?: Minor | null; closingMinor?: Minor; throughDate?: IsoDate }): Promise<Mutation<StatementSummary>>;
  /** Solo con diferencia cero y sin líneas pendientes: si no, `statement_unbalanced`. */
  finish(id: Id): Promise<Mutation<{ statement: BankStatement; retiredFieldId: Id | null }>>;
  /** Solo la última terminada de la cuenta, y si no hay otra abierta. */
  reopen(id: Id): Promise<Mutation<StatementView>>;
  /** Suelta lo marcado. Lo que se anotó desde ella se queda en el libro. */
  discard(id: Id): Promise<Mutation<BankStatement>>;
  /** Terminadas y la abierta, de la más nueva a la más vieja. */
  history(accountId: Id): Promise<StatementHistoryItem[]>;
  /** «Conciliada hasta» de cada cuenta sin archivar. */
  status(workspaceId: Id): Promise<AccountReconciliation[]>;
}

// ── Piezas ───────────────────────────────────────────────────────────────────────────

/** Movimientos que se miran para emparejar: el banco tarda, y un cheque se cobra semanas después. */
const DAYS_BACK = 60;
const DAYS_AHEAD = 7;
const MAX_MISSING = 2_000;
const MAX_CANDIDATES = 20_000;
const MAX_TRANSFERS = 1_500;
export const MAX_REASON_LENGTH = 200;
const DEFAULT_DESCRIPTION = 'Movimiento del banco';
/** Motivo que pone el núcleo al dejar fuera lo que pasó antes del saldo inicial del libro. */
export const BEFORE_OPENING_REASON = 'Ya está en el saldo inicial';

const SIGNED = signedSql();

export function toStatement(r: StatementRecord): BankStatement {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    accountId: r.account_id,
    source: r.source as BankStatement['source'],
    fileName: r.file_name,
    fromDate: r.from_date,
    throughDate: r.through_date,
    openingMinor: r.opening_minor,
    closingMinor: r.closing_minor,
    status: r.status as BankStatement['status'],
    doneAt: r.done_at,
    createdAt: r.created_at,
  };
}

type MovementRow = { id: string; seq: number; date: string; kind: string; description: string; status: string; signed: number };
const toMovement = (r: MovementRow): StatementMovement => ({
  id: r.id,
  seq: Number(r.seq),
  date: r.date,
  kind: r.kind as TxKind,
  description: r.description,
  amountMinor: Number(r.signed),
  voided: r.status !== 'active',
});
const MOVEMENT = `t.id, t.seq, t.date, t.kind, t.description, t.status, ${SIGNED} AS signed`;

type LineNote = { ignored: string } | { with: Id };
type LineCore = Omit<StatementLineView, 'proposal' | 'near'> & { ignoredAt: Timestamp | null; main: boolean };
type CoreRow = StatementRecord & { account_name: string; account_archived: string | null; workspace_archived: string | null; before_minor: number; marked_minor: number };
interface Core {
  row: StatementRecord;
  account: Pick<AccountRecord, 'id' | 'name' | 'archived_at'>;
  workspaceArchived: boolean;
  beforeMinor: Minor;
  /** Cuando `marked` solo trae pistas (o ninguna), aquí va la suma real de los marcados activos sin línea. */
  markedMinor?: Minor;
  lines: LineCore[];
  byId: ReadonlyMap<Id, LineCore>;
  marked: StatementMovement[];
}

const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');
const sumOf = (list: ReadonlyArray<{ amountMinor: Minor }>): Minor => list.reduce((t, x) => t + x.amountMinor, 0);
const active = (list: readonly StatementMovement[]) => list.filter((m) => !m.voided);
const sameIds = (a: readonly Id[], b: readonly Id[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

async function requireStatement(tx: Pick<SqlExecutor, 'get'>, id: Id): Promise<StatementRecord> {
  const row = await tx.get<StatementRecord>(`SELECT ${selectColumns('statements')} FROM statements WHERE id = ?`, [id]);
  if (row === undefined) throw new DomainError('not_found', { entity: 'statement', id });
  return row;
}
async function requireAccount(tx: Pick<SqlExecutor, 'get'>, id: Id): Promise<AccountRecord> {
  const row = await tx.get<AccountRecord>(`SELECT ${selectColumns('accounts')} FROM accounts WHERE id = ?`, [id]);
  if (row === undefined) throw new DomainError('not_found', { entity: 'account', id });
  return row;
}

/** La conciliación con sus líneas y parejas. El estado de cada línea sale de lo guardado; no se apunta en ningún sitio. */
async function loadCore(tx: SqlExecutor, id: Id, withItemDetails = true): Promise<Core> {
  // La cabecera y lo ya conciliado en las anteriores, en un viaje.
  const head = await tx.get<CoreRow>(
    `SELECT ${selectColumns('statements', 'x')}, a.name AS account_name, a.archived_at AS account_archived, w.archived_at AS workspace_archived,
       (SELECT COALESCE(SUM(${SIGNED}), 0) FROM statements s JOIN statement_items i ON i.statement_id = s.id JOIN transactions t ON t.id = i.transaction_id
         WHERE s.account_id = x.account_id AND s.status = 'done' AND t.status = 'active' AND s.id <> x.id
           AND (s.through_date < x.through_date OR (s.through_date = x.through_date AND s.created_at < x.created_at))) AS before_minor,
       (SELECT COALESCE(SUM(${SIGNED}), 0) FROM statement_items i JOIN transactions t ON t.id = i.transaction_id
         WHERE i.statement_id = x.id AND i.line_id IS NULL AND t.status = 'active') AS marked_minor
     FROM statements x JOIN accounts a ON a.id = x.account_id JOIN workspaces w ON w.id = x.workspace_id WHERE x.id = ?`,
    [id],
  );
  if (head === undefined) throw new DomainError('not_found', { entity: 'statement', id });
  const { account_name, account_archived, workspace_archived, before_minor, marked_minor, ...row } = head;
  const lineRows = await tx.all<StatementLineRowRecord>(`SELECT ${selectColumns('statement_lines')} FROM statement_lines WHERE statement_id = ? ORDER BY ord`, [id]);
  const own = new Map<Id, Array<StatementMovement & { markedAt: string }>>();
  const marked: StatementMovement[] = [];
  let markedMinor: Minor | undefined;
  if (withItemDetails) {
    const items = await tx.all<MovementRow & { line_id: string | null; marked_at: string }>(
      `SELECT ${MOVEMENT}, i.line_id, i.created_at AS marked_at FROM statement_items i JOIN transactions t ON t.id = i.transaction_id
       WHERE i.statement_id = ? ORDER BY t.date, t.seq`,
      [id],
    );
    for (const i of items) {
      const m = toMovement(i);
      if (i.line_id === null) marked.push(m);
      else own.set(i.line_id, [...(own.get(i.line_id) ?? []), { ...m, markedAt: i.marked_at }]);
    }
  } else {
    markedMinor = Number(marked_minor);
    if (lineRows.length > 0) {
      const items = await tx.all<{ id: string; status: string; signed: number; line_id: string; marked_at: string }>(
        `SELECT t.id, t.status, ${SIGNED} AS signed, i.line_id, i.created_at AS marked_at
         FROM statement_items i JOIN transactions t ON t.id = i.transaction_id
         WHERE i.statement_id = ? AND i.line_id IS NOT NULL`,
        [id],
      );
      for (const i of items) {
        const m: StatementMovement = {
          id: i.id,
          seq: 0,
          date: '',
          kind: 'expense',
          description: '',
          amountMinor: Number(i.signed),
          voided: i.status === 'voided',
        };
        own.set(i.line_id, [...(own.get(i.line_id) ?? []), { ...m, markedAt: i.marked_at }]);
      }
    }
  }
  const notes = new Map<Id, LineNote>();
  if (lineRows.some((l) => l.ignored_at !== null)) {
    const found = await tx.all<{ line: string; note: string | null }>(
      `SELECT c.entity_id AS line, c.new_value AS note FROM audit_log a JOIN audit_log_changes c ON c.action_id = a.id LEFT JOIN audit_chain k ON k.action_id = a.id
       WHERE a.entity_type = 'statement' AND a.entity_id = ? AND c.path = 'line' ORDER BY k.pos, a.at, a.id`,
      [id],
    );
    for (const f of found) {
      const note = fromJson<LineNote>(f.note);
      if (note !== null) notes.set(f.line, note);
    }
  }
  // Varias líneas para un movimiento: la pareja cuelga de la primera y las demás la señalan desde el historial.
  const groups = new Map<Id, StatementLineRowRecord[]>();
  for (const l of lineRows) {
    const note = l.ignored_at === null ? undefined : notes.get(l.id);
    if (note !== undefined && 'with' in note) groups.set(note.with, [...(groups.get(note.with) ?? []), l]);
  }
  const rowById = new Map(lineRows.map((l) => [l.id, l]));
  const mainOf = (l: StatementLineRowRecord): Id | null => {
    const note = l.ignored_at === null ? undefined : notes.get(l.id);
    return note !== undefined && 'with' in note ? note.with : null;
  };
  const lines = lineRows.map((l): LineCore => {
    const with_ = mainOf(l);
    const mainId = with_ ?? l.id;
    const pair = own.get(mainId) ?? [];
    const group = groups.has(mainId) ? [rowById.get(mainId)!, ...groups.get(mainId)!] : [];
    const paired = active(pair).length > 0;
    const expected = group.length === 0 ? Number(l.amount_minor) : group.reduce((t, x) => t + Number(x.amount_minor), 0);
    const note = notes.get(l.id);
    return {
      id: l.id,
      ord: Number(l.ord),
      date: l.date,
      description: l.description,
      reference: l.reference,
      amountMinor: Number(l.amount_minor),
      state: paired ? (sumOf(active(pair)) === expected ? 'matched' : 'differs') : l.ignored_at !== null && with_ === null ? 'ignored' : 'pending',
      movements: pair.map(({ markedAt: _, ...m }) => m),
      groupLineIds: group.filter((x) => x.id !== l.id).map((x) => x.id),
      auto: paired && pair.every((m) => m.markedAt === row.created_at),
      ignoredReason: l.ignored_at !== null && with_ === null ? (note !== undefined && 'ignored' in note ? note.ignored : '') : null,
      ignoredAt: l.ignored_at,
      main: with_ === null,
    };
  });
  if (markedMinor !== undefined) {
    // Si hay diferencia, las pistas `unmark`/`opposite` buscan marcados por monto exacto: como mucho 4 por valor.
    const matched = lines.reduce((t, l) => t + (l.main ? sumOf(active(l.movements)) : 0), 0);
    const diff = Number(row.closing_minor) - (Number(before_minor) + matched + markedMinor);
    if (diff !== 0) {
      const wantUnmark = -diff;
      const wantOpposite = diff % 2 === 0 ? -diff / 2 : null;
      const hintRows =
        wantOpposite === null
          ? await tx.all<{ id: string; signed: number }>(
              `SELECT t.id, ${SIGNED} AS signed FROM statement_items i JOIN transactions t ON t.id = i.transaction_id
               WHERE i.statement_id = ? AND i.line_id IS NULL AND t.status = 'active' AND (${SIGNED}) = ? LIMIT 4`,
              [id, wantUnmark],
            )
          : await tx.all<{ id: string; signed: number }>(
              `SELECT id, signed FROM (
                 SELECT t.id, ${SIGNED} AS signed FROM statement_items i JOIN transactions t ON t.id = i.transaction_id
                 WHERE i.statement_id = ? AND i.line_id IS NULL AND t.status = 'active' AND (${SIGNED}) = ? LIMIT 4
               ) UNION ALL SELECT id, signed FROM (
                 SELECT t.id, ${SIGNED} AS signed FROM statement_items i JOIN transactions t ON t.id = i.transaction_id
                 WHERE i.statement_id = ? AND i.line_id IS NULL AND t.status = 'active' AND (${SIGNED}) = ? LIMIT 4
               )`,
              [id, wantUnmark, id, wantOpposite],
            );
      for (const h of hintRows) {
        marked.push({ id: h.id, seq: 0, date: '', kind: 'expense', description: '', amountMinor: Number(h.signed), voided: false });
      }
    }
  }
  return {
    row,
    account: { id: row.account_id, name: account_name, archived_at: account_archived },
    workspaceArchived: workspace_archived !== null,
    beforeMinor: Number(before_minor),
    ...(markedMinor === undefined ? {} : { markedMinor }),
    lines,
    byId: new Map(lines.map((l) => [l.id, l])),
    marked,
  };
}

function summaryOf(core: Core, free: readonly StatementMovement[] = []): StatementSummary {
  const balance = balanceOf({
    openingMinor: core.row.opening_minor,
    closingMinor: core.row.closing_minor,
    beforeMinor: core.beforeMinor,
    marked: active(core.marked),
    ...(core.markedMinor === undefined ? {} : { markedMinor: core.markedMinor }),
    lines: core.lines.map((l) => ({ id: l.id, amountMinor: l.amountMinor, state: l.state, matchedMinor: l.main ? sumOf(active(l.movements)) : 0 })),
    free,
  });
  const pendingLines = core.lines.filter((l) => l.state === 'pending' || l.state === 'differs').length;
  return { ...balance, statement: toStatement(core.row), lineCount: core.lines.length, pendingLines, ready: balance.differenceMinor === 0 && pendingLines === 0 };
}

/** Los de la cuenta que no están en ninguna conciliación, de más nuevo a más viejo. */
const FREE = "t.account_id = ? AND t.status = 'active' AND NOT EXISTS (SELECT 1 FROM statement_items i WHERE i.transaction_id = t.id)";

type FreeRow = MovementRow & { notes: string; extra: string | null; transfer_group_id: string | null; split_group: string | null };
async function loadFree(tx: SqlExecutor, accountId: Id, from: IsoDate | null, to: IsoDate, limit: number): Promise<FreeRow[]> {
  return tx.all<FreeRow>(
    `SELECT ${MOVEMENT}, t.notes, t.transfer_group_id, (SELECT g.group_id FROM transaction_groups g WHERE g.transaction_id = t.id) AS split_group,
       (SELECT group_concat(COALESCE(o.label, v.value_text), ' ') FROM transaction_field_values v
          LEFT JOIN field_options o ON o.id = v.value_option_id WHERE v.transaction_id = t.id) AS extra
     FROM transactions t WHERE ${FREE} AND t.date BETWEEN ? AND ? ORDER BY t.date DESC, t.seq DESC LIMIT ?`,
    [accountId, from ?? '1900-01-01', to, limit],
  );
}

/**
 * Lo libre de la cuenta para una línea: primero lo que es justo ese monto, luego lo que va en el mismo sentido y, dentro,
 * lo más cercano en fecha.
 */
async function loadAlike(tx: SqlExecutor, core: Core, line: Pick<LineCore, 'amountMinor' | 'date'>, text: string, limit: number): Promise<{ list: StatementMovement[]; total: number }> {
  const where: string[] = [];
  const asked: SqlValue[] = [];
  const terms = searchTerms(text);
  if (terms.length > 0) {
    const named = terms.map(() => "t.search_text LIKE ? ESCAPE '\\'").join(' AND ');
    asked.push(...terms.map((q) => `%${escapeLike(q)}%`));
    const digits = text.replace(/[^\d.]/g, '');
    if (digits.length > 1) {
      const ws = await tx.get<WorkspaceRecord>(`SELECT ${selectColumns('workspaces')} FROM workspaces WHERE id = ?`, [core.row.workspace_id]);
      const places = toCurrency(ws!).minorDigits;
      const unit = 10 ** places;
      const amount = places === 0 ? 't.amount_minor' : `(t.amount_minor / ${unit}) || '.' || substr('${'0'.repeat(places)}' || (t.amount_minor % ${unit}), -${places})`;
      where.push(`((${named}) OR instr(${amount}, ?) > 0)`);
      asked.push(digits);
    } else where.push(`(${named})`);
  }
  const rows = await tx.all<MovementRow & { total: number }>(
    `SELECT ${MOVEMENT}, COUNT(*) OVER () AS total FROM transactions t
     WHERE ${[FREE, ...where].join(' AND ')}
     ORDER BY CASE WHEN ${SIGNED} = ? THEN 0 WHEN (${SIGNED} < 0) = (? < 0) THEN 1 ELSE 2 END, ABS(julianday(t.date) - julianday(?)), t.seq DESC LIMIT ?`,
    [core.account.id, ...asked, line.amountMinor, line.amountMinor, line.date, limit],
  );
  return { list: rows.map(toMovement), total: Number(rows[0]?.total ?? 0) };
}

interface Candidates {
  list: MatchMovement[];
  /** De lo emparejado a los movimientos de verdad. */
  expand: (ids: readonly Id[]) => Id[];
}
/** Con quién se compara cada línea. Una compra dividida pasó por el banco de una vez, así que sus partes van juntas. */
async function loadCandidates(tx: SqlExecutor, core: Core): Promise<Candidates> {
  const rows = await loadFree(tx, core.account.id, windowStart(core), addDays(core.row.through_date, DAYS_AHEAD), MAX_CANDIDATES);
  const receipts = new Map<Id, FreeRow[]>();
  for (const r of rows) receipts.set(r.split_group ?? r.id, [...(receipts.get(r.split_group ?? r.id) ?? []), r]);
  const parts = new Map([...receipts.values()].map((list) => [list[0]!.id, list.map((r) => r.id)]));
  const list = [...receipts.values()].map((all): MatchMovement => ({
    id: all[0]!.id,
    date: all[0]!.date,
    amountMinor: all.reduce((t, r) => t + Number(r.signed), 0),
    description: [...new Set(all.map((r) => r.description))].join(' '),
    extra: all.map((r) => `${r.extra ?? ''} ${r.notes.slice(0, 300)}`).join(' '),
    transfer: all[0]!.transfer_group_id !== null,
  }));
  return { list, expand: (ids) => ids.flatMap((id) => parts.get(id) ?? [id]) };
}
const toMatchLine = (l: Pick<LineCore, 'id' | 'ord' | 'date' | 'amountMinor' | 'description' | 'reference'>): MatchLine => ({
  id: l.id, ord: l.ord, date: l.date, amountMinor: l.amountMinor, description: l.description, reference: l.reference,
});

/** Desde dónde se buscan parejas: 60 días antes de la primera línea. A mano no hay límite. */
function windowStart(core: Core): IsoDate | null {
  const first = core.lines.reduce<IsoDate | null>((a, l) => (a === null || l.date < a ? l.date : a), core.row.from_date);
  return core.lines.length === 0 || first === null ? null : addDays(first, -DAYS_BACK);
}

// ── Lectura del archivo ──────────────────────────────────────────────────────────────

const signatureOf = (table: StatementTable): string => table.headers.map((h) => h.toLowerCase().trim()).join('|').slice(0, 500) || `#${table.headers.length}`;

interface Prepared {
  preview: StatementPreview;
  account: AccountRecord;
  memory: StatementMemory | null;
}

/** Todo lo que se decide antes de guardar. `preview` y `start` pasan por aquí, así que ven lo mismo. */
async function prepare(tx: SqlExecutor, input: StatementInput, today: IsoDate): Promise<Prepared> {
  const account = await requireAccount(tx, input.accountId);
  const ws = await tx.get<WorkspaceRecord>(`SELECT ${selectColumns('workspaces')} FROM workspaces WHERE id = ?`, [account.workspace_id]);
  const currency = toCurrency(ws!);
  const last = await tx.get<{ id: string; through_date: string; closing_minor: number }>(
    "SELECT id, through_date, closing_minor FROM statements WHERE account_id = ? AND status = 'done' ORDER BY through_date DESC, created_at DESC LIMIT 1",
    [account.id],
  );
  const open = await tx.get<{ id: string }>("SELECT id FROM statements WHERE account_id = ? AND status = 'open'", [account.id]);
  const setting = await tx.get<{ value: string }>("SELECT value FROM settings WHERE scope_id = ? AND key = 'reconciliation.accounts'", [account.workspace_id]);
  const known = fromJson<Record<Id, StatementMemory>>(setting?.value)?.[account.id] ?? null;

  let parsed: ParsedStatement | null = null;
  let remembered = false;
  const preview: StatementPreview = {
    accounts: [], index: 0, fromDate: null, throughDate: null, throughDeclared: false, openingMinor: null, closingMinor: null, lines: [], alreadyReconciled: 0, reconciled: [],
    skipped: [], notes: [], check: null, table: null, remembered: false, flipped: false, otherAccount: false, openStatementId: open?.id ?? null,
  };
  if (input.source !== undefined) {
    const read = (layout?: Partial<StatementLayout>) => readStatement(input.source!, { currency, today, layout });
    let all = read(input.layout);
    const table = all[0]?.table ?? null;
    if (input.layout === undefined && table !== null && known?.layout != null && known.signature === signatureOf(table)) {
      const again = read(known.layout);
      // Si el banco cambió por dentro y ya no se entiende igual, vale lo deducido ahora.
      if ((again[0]?.lines.length ?? 0) >= (all[0]?.lines.length ?? 0)) [all, remembered] = [again, true];
    }
    preview.accounts = all.map((s) => ({ ...s.account, lineCount: s.lines.length, closingMinor: s.closingMinor }));
    const same = known?.number == null ? -1 : all.findIndex((s) => s.account.number === known.number);
    preview.index = input.index ?? Math.max(0, same);
    parsed = all[preview.index] ?? null;
    if (parsed === null) throw new DomainError('not_found', { entity: 'statement', index: preview.index });
    if (parsed.account.currency !== null && parsed.account.currency !== currency.code && input.ignoreCurrency !== true) {
      throw fileInvalid('currency', { currency: parsed.account.currency, expected: currency.code });
    }
    preview.otherAccount = known?.number != null && parsed.account.number !== null && parsed.account.number !== known.number;
  }

  if (parsed !== null) {
    let { lines, openingMinor, closingMinor } = parsed;
    // En una tabla, los signos que se dijeron ya los aplicó su lector. OFX y los demás no tienen columnas que leer: lo que
    // se dijo es sobre lo que esta misma vista previa enseñó, así que «al revés» es al revés de lo que aquí se decide.
    const said = input.layout?.signs;
    const guess = account.type === 'card' && (said === undefined || parsed.table === null) && (await looksFlipped(tx, account.id, parsed));
    if (guess !== (parsed.table === null && said === 'inverted')) {
      lines = lines.map((l) => ({ ...l, amountMinor: -l.amountMinor, balanceMinor: l.balanceMinor === null ? null : -l.balanceMinor || 0 }));
      [openingMinor, closingMinor] = [openingMinor, closingMinor].map((v) => (v === null ? null : -v || 0)) as [Minor | null, Minor | null];
      preview.flipped = guess;
    }
    // Un archivo que se solapa con lo ya conciliado: esas líneas no entran otra vez y el saldo inicial se corre.
    const seen = await tx.all<{ statement_id: string; key: string; n: number }>(
      `SELECT MAX(l.statement_id) AS statement_id, l.date || '|' || l.amount_minor || '|' || l.description || '|' || l.reference AS key, COUNT(*) AS n
       FROM statements s JOIN statement_lines l ON l.statement_id = s.id
       WHERE s.account_id = ? AND s.status = 'done' AND l.date >= ? GROUP BY key`,
      [account.id, lines[0]?.date ?? today],
    );
    const left = new Map(seen.map((r) => [r.key, r]));
    const fresh = lines.filter((l, at) => {
      const r = left.get(`${l.date}|${l.amountMinor}|${l.description}|${l.reference}`);
      if (r === undefined || Number(r.n) === 0) return true;
      r.n = Number(r.n) - 1;
      if (openingMinor !== null) openingMinor += l.amountMinor;
      preview.reconciled.push({ at, line: l });
      return false;
    });
    if (lines.length > 0 && fresh.length === 0 && input.listReconciled !== true) throw fileInvalid('already_imported', { statementId: seen[0]!.statement_id });
    preview.alreadyReconciled = preview.reconciled.length;
    preview.lines = fresh;
    preview.fromDate = preview.alreadyReconciled > 0 ? (fresh[0]?.date ?? null) : parsed.fromDate;
    preview.throughDate = parsed.throughDate !== null && parsed.throughDate > addDays(today, 1) ? [today, fresh.at(-1)?.date ?? today].reduce((a, b) => (a > b ? a : b)) : parsed.throughDate;
    preview.throughDeclared = parsed.throughDeclared;
    // Sin saldos en el archivo, se sigue desde el último que dijo el banco.
    preview.openingMinor = openingMinor ?? (last === undefined ? null : Number(last.closing_minor));
    preview.closingMinor = closingMinor ?? (preview.openingMinor === null ? null : preview.openingMinor + sumOf(fresh));
    preview.skipped = parsed.skipped;
    preview.notes = parsed.notes;
    preview.check = parsed.check === null || !preview.flipped ? parsed.check : { ...parsed.check, differenceMinor: -parsed.check.differenceMinor || 0 };
    preview.table = parsed.table;
    preview.remembered = remembered;
  } else {
    preview.openingMinor = last === undefined ? null : Number(last.closing_minor);
  }
  if (input.openingMinor !== undefined) preview.openingMinor = input.openingMinor;
  if (input.closingMinor !== undefined) preview.closingMinor = input.closingMinor;
  if (input.throughDate !== undefined) preview.throughDate = input.throughDate;
  return {
    preview,
    account,
    memory: parsed === null ? null : { number: parsed.account.number ?? known?.number ?? null, signature: parsed.table === null ? null : signatureOf(parsed.table), layout: parsed.table?.layout ?? null },
  };
}

async function bookBalance(tx: SqlExecutor, accountId: Id): Promise<Minor> {
  const r = await tx.get<{ b: number }>(`SELECT COALESCE(SUM(${SIGNED}), 0) AS b FROM transactions t WHERE t.account_id = ? AND t.status = 'active'`, [accountId]);
  return Number(r?.b ?? 0);
}

/** Tarjeta con las compras en positivo: se nota porque sus montos están en el libro con el signo contrario. */
async function looksFlipped(tx: SqlExecutor, accountId: Id, parsed: ParsedStatement): Promise<boolean> {
  const from = parsed.lines[0]?.date;
  if (from !== undefined) {
    const rows = await loadFree(tx, accountId, addDays(from, -DAYS_BACK), addDays(parsed.lines.at(-1)!.date, DAYS_AHEAD), MAX_CANDIDATES);
    const amounts = new Set(rows.map((r) => Number(r.signed)));
    const straight = parsed.lines.filter((l) => amounts.has(l.amountMinor)).length;
    const reversed = parsed.lines.filter((l) => amounts.has(-l.amountMinor)).length;
    if (straight !== reversed) return reversed > straight;
  }
  // Sin nada que comparar: una tarjeta a la que se le debe al cliente es rara. Pero si casi todo ya viene en negativo, lo
  // raro es el saldo: voltearlo guardaría cada compra como un abono.
  const negative = parsed.lines.filter((l) => l.amountMinor < 0).length;
  if (negative > 1 && negative * 2 > parsed.lines.length) return false;
  return (parsed.closingMinor ?? 0) > 0 && (await bookBalance(tx, accountId)) <= 0;
}

// ── Escritura ────────────────────────────────────────────────────────────────────────

const nowOf = (ctx: UowCtx): Timestamp => ctx.clock.now().toISOString();

const notOpen = (row: StatementRecord): DomainError => new DomainError('statement_done', { statementId: row.id, ...(row.status === 'discarded' ? { reason: 'discarded' } : {}) });
function requireOpen(core: Core): void {
  if (core.row.status !== 'open') throw notOpen(core.row);
}
function linesOf(core: Core, ids: readonly Id[]): LineCore[] {
  return [...new Set(ids)].map((id) => {
    const line = core.byId.get(id);
    if (line === undefined) throw new DomainError('not_found', { entity: 'statement_line', id });
    return line;
  });
}

/** Suelta las parejas de esas líneas, y con ellas las de su grupo. */
async function release(ctx: UowCtx, lines: readonly LineCore[]): Promise<void> {
  const all = [...new Set(lines.flatMap((l) => (l.state === 'ignored' ? [l.id] : [l.id, ...l.groupLineIds])))];
  for (let at = 0; at < all.length; at += 500) {
    const part = all.slice(at, at + 500);
    await ctx.tx.run(`DELETE FROM statement_items WHERE line_id IN (${marks(part.length)})`, part);
    await ctx.tx.run(`UPDATE statement_lines SET ignored_at = NULL WHERE ignored_at IS NOT NULL AND id IN (${marks(part.length)})`, part);
  }
  ctx.touch('statement_items', 'statement_lines');
}

/** Dentro de compose no se suelta lo que la persona ya había resuelto: no saldría en el ensayo ni se podría deshacer. */
function keepSettled(composing: boolean | undefined, lines: readonly LineCore[], states: ReadonlyArray<LineCore['state']>): void {
  const settled = composing === true ? lines.find((l) => states.includes(l.state)) : undefined;
  if (settled !== undefined) throw new DomainError('statement_line_settled', { lineId: settled.id });
}

/** Los movimientos que se quieren marcar: activos, de esta cuenta y libres (o marcados en esta misma). */
async function requireMarkable(tx: SqlExecutor, core: Core, ids: readonly Id[]): Promise<Map<Id, StatementMovement>> {
  const out = new Map<Id, StatementMovement>();
  const wanted = [...new Set(ids)];
  for (let at = 0; at < wanted.length; at += 500) {
    const part = wanted.slice(at, at + 500);
    const rows = await tx.all<MovementRow & { account_id: string; statement_id: string | null }>(
      `SELECT ${MOVEMENT}, t.account_id, (SELECT i.statement_id FROM statement_items i WHERE i.transaction_id = t.id) AS statement_id
       FROM transactions t WHERE t.id IN (${marks(part.length)})`,
      part,
    );
    for (const r of rows) {
      if (r.account_id !== core.account.id) continue;
      if (r.status !== 'active') throw new DomainError('already_voided', { id: r.id });
      if (r.statement_id !== null && r.statement_id !== core.row.id) throw new DomainError('movement_reconciled', { transactionId: r.id, statementId: r.statement_id });
      out.set(r.id, toMovement(r));
    }
  }
  const lost = wanted.find((id) => !out.has(id));
  if (lost !== undefined) throw new DomainError('not_found', { entity: 'transaction', id: lost });
  return out;
}

/**
 * De lo que se anotó desde esta conciliación, lo que no está emparejado ni marcado. Pedir otra cosa es un error: así
 * deshacer no puede anular un movimiento que no salió de aquí.
 */
async function stillLoose(tx: SqlExecutor, core: Core, ids: readonly Id[]): Promise<Id[]> {
  if (ids.length === 0) return [];
  const rows = await tx.all<{ id: string; taken: number }>(
    `SELECT c.entity_id AS id, EXISTS (SELECT 1 FROM statement_items i WHERE i.transaction_id = c.entity_id) AS taken
     FROM audit_log a JOIN audit_log_changes c ON c.action_id = a.id
     WHERE a.entity_type = 'statement' AND a.entity_id = ? AND a.message = 'audit.statement.record' AND c.path = '*' AND c.entity_id IN (SELECT value FROM json_each(?))`,
    [core.row.id, JSON.stringify(ids)],
  );
  const made = new Map(rows.map((r) => [r.id, Number(r.taken) === 1]));
  const strange = ids.find((t) => !made.has(t));
  if (strange !== undefined) throw new DomainError('not_found', { entity: 'transaction', id: strange });
  return ids.filter((t) => made.get(t) === false);
}

/** De esas transferencias, las que el banco de la otra cuenta ya confirmó: existen, así que solo se sueltan de aquí. */
async function confirmedAcross(tx: SqlExecutor, ids: readonly Id[]): Promise<Id[]> {
  if (ids.length === 0) return [];
  const rows = await tx.all<{ id: string }>(
    `SELECT t.id FROM transactions t
     JOIN transactions o ON o.transfer_group_id = t.transfer_group_id AND o.id <> t.id
     JOIN statement_items i ON i.transaction_id = o.id
     WHERE t.id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
  return rows.map((r) => r.id);
}

interface Link {
  lineIds: Id[];
  transactionIds: Id[];
}
/** Guarda parejas ya comprobadas. Devuelve las líneas de historial que unen un grupo. */
async function link(ctx: UowCtx, core: Core, links: readonly Link[]): Promise<AuditRecordInput['changes']> {
  if (links.length === 0) return [];
  // Una línea pendiente puede arrastrar una pareja anulada o un grupo que ya no vale.
  await release(ctx, linesOf(core, links.flatMap((l) => l.lineIds)));
  const now = nowOf(ctx);
  const moved = links.flatMap((l) => l.transactionIds);
  const changes: AuditRecordInput['changes'] = [];
  const items: SqlValue[][] = [];
  const grouped: SqlValue[][] = [];
  for (const { lineIds, transactionIds } of links) {
    const [main, ...others] = [...lineIds].sort((a, b) => core.byId.get(a)!.ord - core.byId.get(b)!.ord);
    for (const t of transactionIds) items.push([t, core.row.id, main!, now]);
    for (const o of others) {
      grouped.push([now, o]);
      changes.push({ entityId: o, path: 'line', new: { with: main! } });
    }
  }
  for (let at = 0; at < moved.length; at += 500) {
    const part = moved.slice(at, at + 500);
    await ctx.tx.run(`DELETE FROM statement_items WHERE statement_id = ? AND transaction_id IN (${marks(part.length)})`, [core.row.id, ...part]);
  }
  await ctx.tx.runMany(insertSql('statement_items'), items);
  if (grouped.length > 0) await ctx.tx.runMany('UPDATE statement_lines SET ignored_at = ? WHERE id = ?', grouped);
  ctx.touch('statement_items', 'statement_lines');
  return changes;
}

const auditOf = (core: Core, more: Pick<AuditRecordInput, 'action' | 'message' | 'changes'> & { params?: Record<string, unknown> }): AuditRecordInput => ({
  workspaceId: core.row.workspace_id,
  entityType: 'statement',
  entityId: core.row.id,
  accountId: core.account.id,
  batchId: null,
  ...more,
  params: { name: core.account.name, through: core.row.through_date, ...more.params },
});

/**
 * La casilla «Conciliado» de antes. Con la primera conciliación terminada del espacio deja de pedirse: el campo se
 * desactiva (sus marcas se quedan y se puede reactivar) y las vistas que filtraban por él pasan al filtro nuevo. Si
 * alguien la reactiva después, se respeta.
 */
async function retireOldField(ctx: UowCtx, workspaceId: Id, statementId: Id): Promise<{ fieldId: Id | null; changes: AuditRecordInput['changes'] }> {
  const field = await ctx.tx.get<{ id: string }>(
    `SELECT id FROM fields WHERE workspace_id = :ws AND role = 'reconciled' AND deactivated_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM statements WHERE workspace_id = :ws AND status = 'done' AND id <> :id)`,
    { ws: workspaceId, id: statementId },
  );
  if (field === undefined) return { fieldId: null, changes: [] };
  const now = nowOf(ctx);
  const changes: AuditRecordInput['changes'] = [{ entityId: field.id, path: 'deactivated_at', old: null, new: now }];
  await ctx.tx.run('UPDATE fields SET deactivated_at = ?, updated_at = ? WHERE id = ?', [now, now, field.id]);
  ctx.touch('fields');
  const views = await ctx.tx.all<{ id: string; recipe: string }>('SELECT id, recipe FROM saved_views WHERE workspace_id = ? AND deleted_at IS NULL AND instr(recipe, ?) > 0', [workspaceId, field.id]);
  for (const v of views) {
    const recipe = JSON.parse(v.recipe) as { filter?: TxFilter; columns?: Id[] };
    const own = recipe.filter?.fields?.filter((c) => c.fieldId === field.id) ?? [];
    const [only] = own;
    const next = structuredClone(recipe);
    if (own.length === 1 && only?.op === 'is' && next.filter !== undefined) {
      next.filter.reconciled = only.value;
      const rest = next.filter.fields!.filter((c) => c.fieldId !== field.id);
      if (rest.length > 0) next.filter.fields = rest;
      else delete next.filter.fields;
    }
    if (next.columns !== undefined) next.columns = next.columns.filter((c) => c !== field.id);
    const json = JSON.stringify(next);
    if (json === JSON.stringify(recipe)) continue;
    await ctx.tx.run('UPDATE saved_views SET recipe = ?, updated_at = ? WHERE id = ?', [json, now, v.id]);
    ctx.touch('saved_views');
    changes.push({ entityId: v.id, path: 'recipe', old: recipe, new: next });
  }
  return { fieldId: field.id, changes };
}

// ── Propuestas ───────────────────────────────────────────────────────────────────────

/** Lo que impide registrar un fijo desde aquí. Que sea estimado, atrasado o de confirmar no estorba. */
const POSTABLE = new Set<string | null>([null, 'confirm', 'estimate', 'held', 'debt_overpaid', 'period_closed']);

function pendingOf(st: UpcomingState, accountId: Id, to: IsoDate): PendingCandidate[] {
  return scheduleItems(st, to).flatMap((it) => {
    if (it.scheduleId === null || it.dueDate === null || !POSTABLE.has(it.reason)) return [];
    const into = it.kind === 'income' || (it.kind === 'transfer' && it.toAccountId === accountId);
    if (it.accountId !== accountId && it.toAccountId !== accountId) return [];
    return [{ scheduleId: it.scheduleId, dueDate: it.dueDate, date: it.date, description: it.description, amountMinor: into ? it.amountMinor : -it.amountMinor, estimate: it.amountIsEstimate }];
  });
}
function debtsOf(st: UpcomingState): DebtCandidate[] {
  return [...st.debts.values()].filter((d) => d.settledAt === null && d.balanceMinor > 0).map((d) => {
    const contact = d.contactId === null ? undefined : st.ws.options.get(d.contactId)?.label;
    return { debtId: d.id, names: contact === undefined ? [d.name] : [d.name, contact], sign: debtMovementKind(d.side, 'payment') === 'income' ? 1 : -1, balanceMinor: d.balanceMinor, dueDate: d.dueDate };
  });
}

/** Las transferencias hechas antes: con esa línea del banco, y si no, con esa descripción en el libro. */
async function loadTransfers(tx: SqlExecutor, st: UpcomingState, accountId: Id): Promise<TransferCandidate[]> {
  type Row = { text: string; signed: number; description: string; other: string; last: string };
  const shared = `${SIGNED} AS signed, t.description, o.account_id AS other, t.date || t.recorded_at AS last`;
  const other = 'JOIN transactions o ON o.transfer_group_id = t.transfer_group_id AND o.id <> t.id JOIN accounts a ON a.id = o.account_id AND a.archived_at IS NULL';
  const bank = await tx.all<Row>(
    `SELECT l.description AS text, ${shared} FROM statement_items i JOIN statement_lines l ON l.id = i.line_id JOIN transactions t ON t.id = i.transaction_id ${other}
     WHERE t.workspace_id = ? AND t.status = 'active' ORDER BY t.account_id = ? DESC, l.date DESC, l.ord DESC LIMIT ?`,
    [st.ws.workspace.id, accountId, MAX_TRANSFERS],
  );
  const book = await tx.all<Row>(
    `SELECT t.description AS text, ${shared} FROM transactions t ${other}
     WHERE t.account_id = ? AND t.status = 'active' ORDER BY t.date DESC, t.recorded_at DESC, t.id DESC LIMIT ?`,
    [accountId, MAX_TRANSFERS],
  );
  return [...bank, ...book].map((r) => ({ text: r.text, sign: Number(r.signed) > 0 ? 1 : -1, description: r.description, otherAccountId: r.other, last: r.last }));
}

/** Con qué anotar una línea: el mismo motor que rellena el formulario, el texto y lo que se trae de un archivo. */
const fillLine = (ctx: FillContext, accountId: Id) => (line: MatchLine): MovementFill => {
  const f = autofill({ kind: line.amountMinor > 0 ? 'income' : 'expense', accountId, amountMinor: Math.abs(line.amountMinor), date: line.date, description: line.description, values: {} }, ctx);
  const filled = Object.entries(f.values);
  const category = ctx.fields.find((x) => x.role === 'category')?.id ?? '';
  return { concept: f.concept, values: Object.fromEntries(filled.map(([id, v]) => [id, v.value])), taxIds: f.taxIds?.value ?? [], why: f.values[category]?.why ?? filled[0]?.[1].why ?? (f.concept === null ? null : 'alike'), last: f.last };
};

/**
 * Lo de un día ya cerrado se anota el primer día abierto, y puede quedar demasiado lejos de su línea para emparejarlo
 * por fecha. Para no anotarlo dos veces se ofrece el del mismo monto que está en ese día, o que lleva su referencia más
 * tarde. Solo se ofrece: no se marca solo.
 */
async function loadLate(tx: SqlExecutor, core: Core, closed: IsoDate, lines: readonly MatchLine[], taken: ReadonlySet<Id>): Promise<Array<{ line: MatchLine; movement: FreeRow }>> {
  const first = addDays(closed, 1);
  const rows = (await loadFree(tx, core.account.id, first, '9999-12-31', MAX_CANDIDATES)).filter((r) => !taken.has(r.id));
  const found: Array<{ line: MatchLine; movement: FreeRow }> = [];
  const used = new Set<Id>();
  for (const line of lines) {
    const same = rows.filter((r) => !used.has(r.id) && Number(r.signed) === line.amountMinor);
    const movement = same.find((r) => line.reference !== '' && r.notes.includes(line.reference)) ?? same.find((r) => r.date === first);
    if (movement === undefined) continue;
    used.add(movement.id);
    found.push({ line, movement });
  }
  return found;
}

/** Para cada línea pendiente, qué hacer. En orden: lo ya anotado, y lo que falta por anotar. */
async function proposalsFor(tx: SqlExecutor, core: Core, st: UpcomingState): Promise<{ proposals: Map<Id, StatementProposal>; near: Map<Id, NearMatch>; late: StatementMovement[] }> {
  const pending = core.lines.filter((l) => l.state === 'pending').map(toMatchLine);
  const proposals = new Map<Id, StatementProposal>();
  if (pending.length === 0) return { proposals, near: new Map(), late: [] };
  const { list, expand } = await loadCandidates(tx, core);
  const result = matchStatement(pending, list);
  for (const m of result.matches) {
    for (const lineId of m.lineIds) proposals.set(lineId, { as: 'match', lineIds: m.lineIds, transactionIds: expand(m.movementIds), sure: m.level === 'sure', reasons: m.reasons });
  }
  const near = new Map(result.near.map((n) => [n.lineId, n]));
  const late: StatementMovement[] = [];
  const closed = st.closed;
  const old = closed === null ? [] : pending.filter((l) => l.date <= closed && !proposals.has(l.id));
  if (closed !== null && old.length > 0) {
    for (const { line, movement } of await loadLate(tx, core, closed, old, new Set(expand(result.matches.flatMap((m) => m.movementIds))))) {
      proposals.set(line.id, { as: 'match', lineIds: [line.id], transactionIds: [movement.id], sure: false, reasons: [{ code: 'same_amount' }, { code: 'days_earlier', days: diffDays(line.date, movement.date) }] });
      near.delete(line.id);
      late.push(toMovement(movement));
    }
  }
  const rest = pending.filter((l) => !proposals.has(l.id));
  if (rest.length > 0) {
    const found = proposeForLines(rest, {
      pending: pendingOf(st, core.account.id, addDays(core.row.through_date, DAYS_AHEAD)),
      debts: debtsOf(st),
      transfers: await loadTransfers(tx, st, core.account.id),
    }, fillLine(await loadFillContext(tx, core.row.workspace_id), core.account.id));
    for (const [lineId, p] of found) proposals.set(lineId, p);
  }
  return { proposals, near, late };
}

async function loadView(tx: SqlExecutor, id: Id, today: IsoDate, propose = true): Promise<StatementView> {
  const core = await loadCore(tx, id);
  const open = core.row.status === 'open';
  let missing: StatementMovement[] = [];
  let earlier: StatementView['earlier'] = null;
  if (open && propose) {
    const rows = await loadFree(tx, core.account.id, windowStart(core), core.row.through_date, MAX_MISSING);
    missing = rows.map(toMovement);
    const start = rows.length === MAX_MISSING ? rows.at(-1)! : null;
    const limit = start?.date ?? windowStart(core);
    if (limit !== null) {
      const before = await tx.get<{ n: number; minor: number }>(
        `SELECT COUNT(*) AS n, COALESCE(SUM(${SIGNED}), 0) AS minor FROM transactions t WHERE ${FREE} AND (t.date < ? OR (t.date = ? AND t.seq < ?))`,
        [core.account.id, limit, limit, start?.seq ?? 0],
      );
      if (Number(before?.n ?? 0) > 0) earlier = { count: Number(before!.n), amountMinor: Number(before!.minor), throughDate: start === null ? addDays(limit, -1) : limit, beforeSeq: start === null ? null : Number(start.seq) };
    }
  }
  const { proposals, near, late } =
    open && propose
      ? await proposalsFor(tx, core, await loadUpcoming(tx, core.row.workspace_id, today))
      : { proposals: new Map<Id, StatementProposal>(), near: new Map<Id, NearMatch>(), late: [] };
  // Lo que se ofrece desde después del cierre se lista con lo demás: su fila lo nombra y se puede elegir a mano.
  const listed = new Set(missing.map((m) => m.id));
  missing = [...late.filter((m) => !listed.has(m.id)), ...missing];
  return {
    ...summaryOf(core, missing),
    accountName: core.account.name,
    lines: core.lines.map(({ ignoredAt: _, main: __, ...l }) => {
      const n = near.get(l.id);
      return { ...l, proposal: proposals.get(l.id) ?? null, near: n === undefined ? null : { movementId: n.movementId, differenceMinor: n.differenceMinor, why: n.why } };
    }),
    marked: core.marked,
    missing,
    earlier,
  };
}

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createReconciliationService(deps: CoreDeps): ReconciliationService {
  const workspaceOf = async (id: Id): Promise<Id> => (await requireStatement(deps.driver, id)).workspace_id;

  /** Una escritura sobre una conciliación abierta. Con la cuenta archivada está en pausa: se lee y no se cambia. */
  async function change<T>(id: Id, reason: string, fn: (ctx: UowCtx, core: Core) => Promise<T>): Promise<Mutation<T>> {
    return mutate(deps, null, reason, async (ctx) => {
      const core = await loadCore(ctx.tx, id, false);
      ctx.setWorkspaceId(core.row.workspace_id);
      requireOpen(core);
      if (core.workspaceArchived) throw new DomainError('workspace_archived', { workspaceId: core.row.workspace_id });
      if (core.account.archived_at !== null) throw new DomainError('account_archived', { accountId: core.account.id });
      return fn(ctx, core);
    });
  }
  /** Cómo queda tras el cambio; si con él pasa a cuadrar, lo dice el evento. */
  async function answer(ctx: UowCtx, before: Core, updated?: Core): Promise<StatementSummary> {
    const after = summaryOf(updated ?? (await loadCore(ctx.tx, before.row.id, false)));
    ctx.fact(statementBalanced({ id: before.row.id, accountId: before.account.id }, summaryOf(before).ready, after.ready));
    return after;
  }

  async function markItems(ctx: UowCtx, core: Core, ids: readonly Id[]): Promise<void> {
    if (ids.length === 0) return;
    const now = nowOf(ctx);
    await ctx.tx.runMany(insertSql('statement_items'), ids.map((t) => [t, core.row.id, null, now]));
    ctx.touch('statement_items');
  }

  /**
   * La primera conciliación de una cuenta. El banco empieza con un saldo que el libro ya tiene repartido en movimientos
   * viejos: si suman eso, o lo sumaban cierto día, se dan por conciliados. Si el libro nació a mitad del estado de
   * cuenta, lo que el banco trae de antes ya está en el saldo inicial y se deja fuera. Si nada cuadra, no se toca nada y
   * se explica.
   */
  async function settleOpening(ctx: UowCtx, core: Core): Promise<{ marked: Id[]; ignored: LineCore[] }> {
    const none = { marked: [], ignored: [] };
    const opening = core.row.opening_minor;
    const first = core.lines[0];
    const from = core.row.from_date ?? first?.date;
    if (opening === null || from === undefined) return none;
    const before = await ctx.tx.all<{ id: string; signed: number; ticked: number }>(
      `SELECT t.id, ${SIGNED} AS signed, EXISTS (SELECT 1 FROM transaction_field_values v JOIN fields f ON f.id = v.field_id
         WHERE v.transaction_id = t.id AND f.role = 'reconciled' AND v.value_bool = 1) AS ticked
       FROM transactions t WHERE ${FREE} AND t.date < ? ORDER BY t.date, t.seq`,
      [core.account.id, from],
    );
    const ids = (rows: typeof before) => ({ marked: rows.map((r) => r.id), ignored: [] });
    const total = (rows: typeof before) => rows.reduce((t, r) => t + Number(r.signed), 0);
    if (before.length > 0) {
      const ticked = before.filter((r) => Number(r.ticked) === 1);
      if (total(before) === opening) return ids(before);
      if (ticked.length > 0 && total(ticked) === opening) return ids(ticked);
      // Lo último antes de empezar pudo quedar en camino: vale lo anotado hasta el día en que el libro tenía ese saldo.
      let running = total(before);
      for (let n = before.length - 1; n > 0; n--) {
        running -= Number(before[n]!.signed);
        if (running === opening) return ids(before.slice(0, n));
      }
      return none;
    }
    const start = await ctx.tx.get<{ id: string; date: string; signed: number }>(`SELECT t.id, t.date, ${SIGNED} AS signed FROM transactions t WHERE ${FREE} AND t.kind = 'opening'`, [core.account.id]);
    if (start === undefined) return none;
    // El saldo inicial puede ser el de la mañana o el de la noche de ese día.
    for (const limit of [start.date, addDays(start.date, -1)]) {
      const old = core.lines.filter((l) => l.date <= limit);
      if (old.every((l) => l.state === 'pending') && opening + sumOf(old) === Number(start.signed)) return { marked: [start.id], ignored: old };
    }
    return none;
  }

  return {
    preview: (input) => readTx(deps, async (tx) => (await prepare(tx, input, deps.clock.today())).preview),

    async start(input, opts) {
      const workspaceId = (await requireAccount(deps.driver, input.accountId)).workspace_id;
      return mutate(deps, workspaceId, 'reconciliation.start', async (ctx) => {
        const today = ctx.clock.today();
        const ws = await ctx.tx.get<{ archived_at: string | null }>('SELECT archived_at FROM workspaces WHERE id = ?', [workspaceId]);
        if (ws?.archived_at != null) throw new DomainError('workspace_archived', { workspaceId });
        const { preview, account, memory } = await prepare(ctx.tx, input, today);
        if (account.archived_at !== null) throw new DomainError('account_archived', { accountId: account.id });
        if (preview.openStatementId !== null) throw new DomainError('statement_open', { accountId: account.id, statementId: preview.openStatementId });
        const missing = preview.notes.find((n) => n.code === 'columns_unknown');
        if (missing !== undefined) throw fileInvalid('unknown', { missing: missing.missing });
        const { closingMinor, throughDate, lines } = preview;
        if (closingMinor === null || !Number.isSafeInteger(closingMinor)) throw new DomainError('invalid_amount', { field: 'closingMinor' });
        if (preview.openingMinor !== null && !Number.isSafeInteger(preview.openingMinor)) throw new DomainError('invalid_amount', { field: 'openingMinor' });
        await assertThrough(ctx.tx, account.id, throughDate, lines.at(-1)?.date ?? null, today);
        const now = nowOf(ctx);
        const row: StatementRecord = {
          id: ctx.ids.next(), workspace_id: workspaceId, account_id: account.id,
          source: input.source === undefined ? 'manual' : input.source.kind === 'text' ? 'text' : 'file',
          file_name: input.fileName === undefined ? null : input.fileName.slice(0, 200),
          from_date: preview.fromDate === null || preview.fromDate > throughDate! ? null : preview.fromDate,
          through_date: throughDate!, opening_minor: preview.openingMinor, closing_minor: closingMinor,
          status: 'open', done_at: null, created_at: now, updated_at: now,
        };
        await ctx.tx.run(insertSql('statements'), recordValues('statements', row));
        await ctx.tx.runMany(
          insertSql('statement_lines'),
          lines.map((l, i) => recordValues('statement_lines', {
            id: ctx.ids.next(), statement_id: row.id, ord: i + 1, date: l.date, description: l.description, reference: l.reference, amount_minor: l.amountMinor, ignored_at: null,
          })),
        );
        ctx.touch('statements', 'statement_lines');
        if (memory !== null) await remember(ctx, workspaceId, account.id, memory);

        let core = await loadCore(ctx.tx, row.id);
        const changes: AuditRecordInput['changes'] = [];
        const isFirst = (await ctx.tx.get("SELECT 1 AS x FROM statements WHERE account_id = ? AND status = 'done' LIMIT 1", [account.id])) === undefined;
        if (core.lines.length > 0) {
          const { list, expand } = await loadCandidates(ctx.tx, core);
          const sure = matchStatement(core.lines.map(toMatchLine), list).matches.filter((m) => m.level === 'sure');
          await link(ctx, core, sure.map((m) => ({ lineIds: m.lineIds, transactionIds: expand(m.movementIds) })));
          core = await loadCore(ctx.tx, row.id);
          if (isFirst) {
            const old = await settleOpening(ctx, core);
            await markItems(ctx, core, old.marked);
            changes.push(...(await setIgnored(ctx, old.ignored, BEFORE_OPENING_REASON)));
          }
        }
        await ctx.audit.record(ctx.tx, auditOf(core, {
          action: 'create',
          message: 'audit.statement.start',
          // Los saldos de partida: con ellos, deshacer ve si después se corrigieron (`update` no deja historial).
          params: { source: row.source, fileName: row.file_name, lines: lines.length, closingMinor, openingMinor: row.opening_minor },
          changes,
        }));
        return loadView(ctx.tx, row.id, today, opts?.propose !== false);
      });
    },

    get: (id) => readTx(deps, (tx) => loadView(tx, id, deps.clock.today())),

    current: (accountId) =>
      readTx(deps, async (tx) => {
        const open = await tx.get<{ id: string }>("SELECT id FROM statements WHERE account_id = ? AND status = 'open'", [accountId]);
        return open === undefined ? null : loadView(tx, open.id, deps.clock.today());
      }),

    candidates: (id, lineId, opts) =>
      readTx(deps, async (tx) => {
        const core = await loadCore(tx, id);
        return loadAlike(tx, core, linesOf(core, [lineId])[0]!, opts.text ?? '', opts.limit);
      }),

    match: (id, pairs) =>
      change(id, 'reconciliation.match', async (ctx, core) => {
        const found = await requireMarkable(ctx.tx, core, pairs.flatMap((p) => p.transactionIds));
        const links = pairs.map((p): Link => {
          const lines = linesOf(core, p.lineIds);
          const transactionIds = [...new Set(p.transactionIds)];
          const { differenceMinor, problem } = pairGap(lines, transactionIds.map((t) => found.get(t)!));
          if (problem === 'empty') throw new DomainError('not_found', { entity: lines.length === 0 ? 'statement_line' : 'transaction' });
          if (problem !== null) throw new DomainError('statement_unbalanced', { reason: problem, differenceMinor, lineIds: p.lineIds });
          return { lineIds: lines.map((l) => l.id), transactionIds };
        });
        const used = links.flatMap((l) => [...l.lineIds, ...l.transactionIds]);
        const seen = new Set<Id>();
        const twice = used.find((x) => seen.size === seen.add(x).size);
        if (twice !== undefined) throw new DomainError('statement_unbalanced', { reason: 'repeated', id: twice });
        // Emparejar de nuevo suelta lo que hubiera, también la pareja que ese movimiento tuviera con otra línea.
        const taken = core.lines.filter((l) => l.movements.some((m) => found.has(m.id)));
        keepSettled(deps.composing, [...taken, ...links.flatMap((l) => linesOf(core, l.lineIds))], ['matched', 'differs', 'ignored']);
        // Su marca pasaría a ser pareja, y deshacer la quitaría.
        // `core.marked` aquí solo trae pistas: lo marcado se pregunta.
        const ticks = deps.composing === true ? await ctx.tx.all<{ id: Id }>('SELECT transaction_id AS id FROM statement_items WHERE statement_id = ? AND line_id IS NULL', [id]) : [];
        const ticked = ticks.find((m) => found.has(m.id));
        if (ticked !== undefined) throw new DomainError('statement_line_settled', { transactionId: ticked.id });
        await release(ctx, taken);
        const changes = await link(ctx, core, links);
        if (changes.length > 0) await ctx.audit.record(ctx.tx, auditOf(core, { action: 'edit', message: 'audit.statement.group', params: { count: changes.length + 1 }, changes }));
        return answer(ctx, core);
      }),

    unmatch: (id, lineIds) =>
      change(id, 'reconciliation.unmatch', async (ctx, core) => {
        await release(ctx, linesOf(core, lineIds).filter((l) => l.state !== 'ignored'));
        return answer(ctx, core);
      }),

    mark: (id, transactionIds) =>
      change(id, 'reconciliation.mark', async (ctx, core) => {
        const found = await requireMarkable(ctx.tx, core, transactionIds);
        const existing = await ctx.tx.all<{ transaction_id: Id }>('SELECT transaction_id FROM statement_items WHERE statement_id = ?', [id]);
        const here = new Set(existing.map((r) => r.transaction_id));
        await markItems(ctx, core, [...found.keys()].filter((t) => !here.has(t)));
        return answer(ctx, core);
      }),

    unmark: (id, transactionIds) =>
      change(id, 'reconciliation.unmark', async (ctx, core) => {
        const wanted = new Set(transactionIds);
        // Quitar la marca de uno emparejado deshace su pareja entera: a medias no cuadraría.
        const paired = core.lines.filter((l) => l.movements.some((m) => wanted.has(m.id)));
        if (paired.length > 0) await release(ctx, paired);
        await ctx.tx.runMany('DELETE FROM statement_items WHERE statement_id = ? AND transaction_id = ?', [...wanted].map((t) => [id, t]));
        ctx.touch('statement_items');
        return answer(ctx, core);
      }),

    markBefore: (id, throughDate, beforeSeq) =>
      change(id, 'reconciliation.mark', async (ctx, core) => {
        const limit = throughDate ?? (core.row.from_date === null ? core.row.through_date : addDays(core.row.from_date, -1));
        assertDate(limit, { field: 'throughDate' });
        if (limit > core.row.through_date) throw new DomainError('invalid_date', { field: 'throughDate', max: core.row.through_date });
        await ctx.tx.run(`INSERT INTO statement_items (transaction_id, statement_id, line_id, created_at) SELECT t.id, ?, NULL, ? FROM transactions t WHERE ${FREE} AND (t.date < ? OR (t.date = ? AND t.seq < ?))`, [id, nowOf(ctx), core.account.id, limit, limit, beforeSeq ?? Number.MAX_SAFE_INTEGER]);
        ctx.touch('statement_items');
        return answer(ctx, core);
      }),

    ignore: (id, lineIds, reason) =>
      change(id, 'reconciliation.ignore', async (ctx, core) => {
        const why = typeof reason === 'string' ? reason.trim() : '';
        if (why === '') throw new DomainError('reason_required', { field: 'reason' });
        assertMaxLength(why, MAX_REASON_LENGTH, 'notes');
        const lines = linesOf(core, lineIds);
        if (lines.length === 0) return summaryOf(core);
        keepSettled(deps.composing, lines, ['matched', 'differs', 'ignored']);
        await release(ctx, lines.filter((l) => l.state !== 'ignored'));
        const changes = await setIgnored(ctx, lines, why);
        await ctx.audit.record(ctx.tx, auditOf(core, { action: 'edit', message: 'audit.statement.ignore', params: { count: lines.length, reason: why }, changes }));
        return answer(ctx, core);
      }),

    unignore: (id, lineIds) =>
      change(id, 'reconciliation.unignore', async (ctx, core) => {
        await release(ctx, linesOf(core, lineIds).filter((l) => l.state === 'ignored'));
        return answer(ctx, core);
      }),

    record: (id, items) =>
      change(id, 'reconciliation.record', async (ctx, core) => {
        const result = await recordItems(ctx, core, items);
        // Casar con lo que ya había no queda en el historial: no saldría en el ensayo ni se podría deshacer.
        if (deps.composing === true && result.done.some((d) => d.as === 'match')) throw new UowError('casar con un movimiento que ya estaba no deja historial: no va dentro de compose');
        return { ...result, summary: await answer(ctx, core) };
      }),

    takeBack: (id, done) =>
      change(id, 'reconciliation.takeBack', async (ctx, core) => {
        const made: Id[] = [];
        const lines: LineCore[] = [];
        /** Lo creado para líneas que ya no lo tienen: se soltaron o se emparejaron con otra cosa. */
        const gone: Id[] = [];
        for (const d of done) {
          const [line] = linesOf(core, [d.lineId]) as [LineCore];
          const own = new Set(line.movements.map((m) => m.id));
          if (own.size > 0 && d.transactionIds.every((t) => own.has(t))) {
            lines.push(line);
            if (d.as !== 'match') made.push(...d.transactionIds);
          } else if (d.as !== 'match') gone.push(...d.transactionIds);
        }
        made.push(...(await stillLoose(ctx.tx, core, gone)));
        const kept = await confirmedAcross(ctx.tx, made);
        for (const t of kept) made.splice(made.indexOf(t), 1);
        const changes: AuditRecordInput['changes'] = [];
        if (made.length > 0) {
          changes.push(...(await voidMovements(ctx, await closedThrough(ctx.tx, core.row.workspace_id), made)));
          // El movimiento del fijo puede ser el otro lado de una transferencia.
          const due = await ctx.tx.all<{ schedule_id: string; due_date: string; transaction_id: string }>(
            `SELECT o.schedule_id, o.due_date, o.transaction_id FROM schedule_occurrences o JOIN transactions t ON t.id = o.transaction_id
             WHERE o.status = 'posted' AND (t.id IN (SELECT value FROM json_each(:ids))
               OR t.transfer_group_id IN (SELECT x.transfer_group_id FROM transactions x WHERE x.transfer_group_id IS NOT NULL AND x.id IN (SELECT value FROM json_each(:ids))))`,
            { ids: JSON.stringify(made) },
          );
          await writeOccurrences(ctx, due.map((o) => ({ scheduleId: o.schedule_id, dueDate: o.due_date, status: 'pending' })));
          changes.unshift(...due.map((o) => occurrenceLine({ scheduleId: o.schedule_id, dueDate: o.due_date }, o.transaction_id, 'pending')));
        }
        await release(ctx, lines);
        if (changes.length > 0) await ctx.audit.record(ctx.tx, auditOf(core, { action: 'void', message: 'audit.statement.takeBack', params: { count: made.length }, changes }));
        return answer(ctx, core);
      }),

    update: (id, patch) =>
      change(id, 'reconciliation.update', async (ctx, core) => {
        const next = {
          opening: patch.openingMinor === undefined ? core.row.opening_minor : patch.openingMinor,
          closing: patch.closingMinor ?? core.row.closing_minor,
          through: patch.throughDate ?? core.row.through_date,
        };
        for (const [field, v] of [['openingMinor', next.opening], ['closingMinor', next.closing]] as const) {
          if (v !== null && !Number.isSafeInteger(v)) throw new DomainError('invalid_amount', { field });
        }
        if (patch.throughDate !== undefined) await assertThrough(ctx.tx, core.account.id, next.through, core.lines.at(-1)?.date ?? core.row.from_date, ctx.clock.today());
        const now = nowOf(ctx);
        await ctx.tx.run('UPDATE statements SET opening_minor = ?, closing_minor = ?, through_date = ?, updated_at = ? WHERE id = ?', [next.opening, next.closing, next.through, now, id]);
        ctx.touch('statements');
        // Acortar la fecha suelta lo marcado sin línea que queda después: a esa fecha el banco aún no lo había pasado.
        if (next.through < core.row.through_date) {
          await ctx.tx.run('DELETE FROM statement_items WHERE statement_id = ? AND line_id IS NULL AND transaction_id IN (SELECT t.id FROM transactions t WHERE t.account_id = ? AND t.date > ?)', [id, core.account.id, next.through]);
          ctx.touch('statement_items');
          return answer(ctx, core);
        }
        // Si cambia la diferencia y antes no teníamos la lista completa de marcados, recargamos solo las posibles pistas.
        const nextRow = { ...core.row, opening_minor: next.opening, closing_minor: next.closing, through_date: next.through, updated_at: now };
        const nextMatched = core.lines.reduce((t, l) => t + (l.main ? sumOf(active(l.movements)) : 0), 0);
        const nextDiff = Number(nextRow.closing_minor) - (core.beforeMinor + nextMatched + (core.markedMinor ?? sumOf(active(core.marked))));
        if (core.markedMinor !== undefined && nextDiff !== 0) return answer(ctx, core);
        return answer(ctx, core, { ...core, row: nextRow });
      }),

    finish: (id) =>
      change(id, 'reconciliation.finish', async (ctx, core) => {
        const s = summaryOf(core);
        if (!s.ready) throw new DomainError('statement_unbalanced', { statementId: id, differenceMinor: s.differenceMinor, pendingLines: s.pendingLines, ...(s.differenceMinor === 0 ? { reason: 'lines_pending' } : {}) });
        const now = nowOf(ctx);
        const row: StatementRecord = { ...core.row, status: 'done', done_at: now, updated_at: now };
        await ctx.tx.run("DELETE FROM statement_items WHERE statement_id = ? AND transaction_id IN (SELECT id FROM transactions WHERE status = 'voided')", [id]);
        const digest = (await statementDigests(ctx.tx, { id })).get(id) ?? EMPTY_STATEMENT_DIGEST;
        await ctx.tx.run("UPDATE statements SET status = 'done', done_at = ?, updated_at = ? WHERE id = ?", [now, now, id]);
        ctx.touch('statements', 'statement_items');
        const old = await retireOldField(ctx, row.workspace_id, id);
        await ctx.audit.record(ctx.tx, auditOf(core, {
          action: 'reconcile',
          message: 'audit.statement.done',
          params: { closingMinor: row.closing_minor, lines: s.lineCount },
          // Copia de la fila y resumen de lo que contiene: verificar los compara.
          changes: [{ entityId: id, path: '*', new: { ...row, digest } }, ...old.changes],
        }));
        return { statement: toStatement(row), retiredFieldId: old.fieldId };
      }),

    async reopen(id) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'reconciliation.reopen', async (ctx) => {
        const core = await loadCore(ctx.tx, id);
        if (core.row.status === 'open') return loadView(ctx.tx, id, ctx.clock.today());
        if (core.row.status !== 'done') throw notOpen(core.row);
        const others = await ctx.tx.all<{ id: string; status: string }>(
          "SELECT id, status FROM statements WHERE account_id = ? AND id <> ? AND (status = 'open' OR (status = 'done' AND (through_date > ? OR (through_date = ? AND created_at > ?)))) ORDER BY through_date DESC, created_at DESC",
          [core.account.id, id, core.row.through_date, core.row.through_date, core.row.created_at],
        );
        const open = others.find((o) => o.status === 'open');
        if (open !== undefined) throw new DomainError('statement_open', { accountId: core.account.id, statementId: open.id });
        // Reabrir una de en medio dejaría a las de después cuadrando con un saldo que ya no es.
        if (others.length > 0) throw new DomainError('statement_done', { statementId: id, reason: 'not_latest', latestStatementId: others[0]!.id });
        if (core.account.archived_at !== null) throw new DomainError('account_archived', { accountId: core.account.id });
        const now = nowOf(ctx);
        await ctx.tx.run("UPDATE statements SET status = 'open', done_at = NULL, updated_at = ? WHERE id = ?", [now, id]);
        ctx.touch('statements');
        await ctx.audit.record(ctx.tx, auditOf(core, { action: 'reopen', message: 'audit.statement.reopen', changes: [{ entityId: id, path: 'status', old: 'done', new: 'open' }] }));
        return loadView(ctx.tx, id, ctx.clock.today());
      });
    },

    discard: (id) =>
      change(id, 'reconciliation.discard', async (ctx, core) => {
        const now = nowOf(ctx);
        await ctx.tx.run('DELETE FROM statement_items WHERE statement_id = ?', [id]);
        await ctx.tx.run("UPDATE statements SET status = 'discarded', updated_at = ? WHERE id = ?", [now, id]);
        ctx.touch('statements', 'statement_items');
        await ctx.audit.record(ctx.tx, auditOf(core, { action: 'void', message: 'audit.statement.discard', changes: [{ entityId: id, path: 'status', old: 'open', new: 'discarded' }] }));
        return toStatement({ ...core.row, status: 'discarded', updated_at: now });
      }),

    async history(accountId) {
      const rows = await deps.driver.all<StatementRecord & { line_count: number; movement_count: number }>(
        `SELECT ${selectColumns('statements', 's')}, (SELECT COUNT(*) FROM statement_lines l WHERE l.statement_id = s.id) AS line_count,
           (SELECT COUNT(*) FROM statement_items i WHERE i.statement_id = s.id) AS movement_count
         FROM statements s WHERE s.account_id = ? AND s.status IN ('open', 'done') ORDER BY s.through_date DESC, s.created_at DESC`,
        [accountId],
      );
      return rows.map((r) => ({ statement: toStatement(r), lineCount: Number(r.line_count), movementCount: Number(r.movement_count) }));
    },

    async status(workspaceId) {
      const rows = await deps.driver.all<{ account_id: string; done_id: string | null; through_date: string | null; closing_minor: number | null; open_id: string | null }>(
        `SELECT a.id AS account_id, d.id AS done_id, d.through_date, d.closing_minor,
           (SELECT o.id FROM statements o WHERE o.account_id = a.id AND o.status = 'open') AS open_id
         FROM accounts a LEFT JOIN statements d ON d.id = (SELECT s.id FROM statements s WHERE s.account_id = a.id AND s.status = 'done' ORDER BY s.through_date DESC, s.created_at DESC LIMIT 1)
         WHERE a.workspace_id = ? AND a.archived_at IS NULL ORDER BY a.sort_order, a.id`,
        [workspaceId],
      );
      return rows.map((r) => ({ accountId: r.account_id, throughDate: r.through_date, closingMinor: r.closing_minor === null ? null : Number(r.closing_minor), statementId: r.done_id, openStatementId: r.open_id }));
    },
  };
}

async function setIgnored(ctx: UowCtx, lines: readonly LineCore[], reason: string): Promise<AuditRecordInput['changes']> {
  if (lines.length === 0) return [];
  const now = nowOf(ctx);
  await ctx.tx.runMany('UPDATE statement_lines SET ignored_at = ? WHERE id = ?', lines.map((l) => [now, l.id]));
  ctx.touch('statement_lines');
  return lines.map((l) => ({ entityId: l.id, path: 'line', new: { ignored: reason } }));
}

async function remember(ctx: UowCtx, workspaceId: Id, accountId: Id, memory: StatementMemory): Promise<void> {
  const row = await ctx.tx.get<{ value: string }>("SELECT value FROM settings WHERE scope_id = ? AND key = 'reconciliation.accounts'", [workspaceId]);
  const all = fromJson<Record<Id, StatementMemory>>(row?.value) ?? {};
  // Un OFX no trae columnas: no borra las que se aprendieron de un CSV.
  const next = memory.layout === null ? { ...memory, signature: all[accountId]?.signature ?? null, layout: all[accountId]?.layout ?? null } : memory;
  await ctx.tx.run(
    `INSERT INTO settings (scope_id, key, value, updated_at) VALUES (?, 'reconciliation.accounts', ?, ?)
     ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [workspaceId, JSON.stringify({ ...all, [accountId]: next }), nowOf(ctx)],
  );
  ctx.touch('settings');
}

/** La fecha final: ni en el futuro, ni antes de lo ya conciliado o de su última línea. */
async function assertThrough(tx: SqlExecutor, accountId: Id, through: IsoDate | null, lastLine: IsoDate | null, today: IsoDate): Promise<void> {
  assertDate(through, { field: 'throughDate' });
  const last = await tx.get<{ d: string | null }>("SELECT MAX(through_date) AS d FROM statements WHERE account_id = ? AND status = 'done'", [accountId]);
  const min = [last?.d ?? null, lastLine].reduce<IsoDate | null>((a, b) => (a === null || (b !== null && b > a) ? b : a), null);
  const max = [addDays(today, 1), lastLine].reduce((a, b) => (a === null || (b !== null && b > a) ? b : a))!;
  if (through > max || (min !== null && through < min)) throw new DomainError('invalid_date', { field: 'throughDate', min, max });
}

/** Acepta lo propuesto o anota lo que falta. Comprueba todo antes de escribir, y deja UNA acción. */
async function recordItems(ctx: UowCtx, core: Core, items: readonly StatementRecordItem[]): Promise<Omit<StatementRecordResult, 'summary'>> {
  const { tx } = ctx;
  const done: StatementRecordResult['done'] = [];
  const failed: StatementRecordResult['failed'] = [];
  const fail = (lineId: Id, error: unknown) => {
    if (!isDomainError(error) || !isErrorCode(error.code)) throw error;
    failed.push({ lineId, code: error.code, details: { ...error.details } });
  };
  const st = await loadUpcoming(tx, core.row.workspace_id, ctx.clock.today());
  const { proposals } = items.some((i) => i.as === undefined || i.as === 'match') ? await proposalsFor(tx, core, st) : { proposals: new Map<Id, StatementProposal>() };
  const links: Link[] = [];
  let drafts: Array<{ lineId: Id; as: 'movement' | 'transfer'; draft: TxDraft | TransferDraft }> = [];
  const plans: Array<{ lineId: Id; plan: PostPlan }> = [];
  const payments: Array<{ line: LineCore; debtId: Id; item: StatementRecordItem; date: IsoDate; notes: string }> = [];
  const used = new Set<Id>();
  const dates = new Set<string>();

  for (const item of items) {
    try {
      const [line] = linesOf(core, [item.lineId]) as [LineCore];
      if (used.has(line.id)) continue; // ya entró con otra línea de su grupo, o vino repetida
      if (line.state !== 'pending') throw new DomainError('statement_unbalanced', { reason: 'line_resolved', lineId: line.id });
      const p = proposals.get(line.id);
      if (item.as === 'match' && !(p?.as === 'match' && (item.transactionIds === undefined || sameIds(p.transactionIds, item.transactionIds)))) throw new DomainError('statement_unbalanced', { reason: 'changed', lineId: line.id });
      const as = item.as ?? p?.as ?? 'movement';
      const size = Math.abs(line.amountMinor);
      const into = line.amountMinor > 0;
      const date = item.date ?? line.date;
      const notes = item.notes ?? (line.reference === '' ? '' : `Ref. ${line.reference}`);
      assertMaxLength(notes, MAX_NOTES_LENGTH, 'notes');
      const given = p !== undefined && p.as === as ? p : undefined;
      const text = (more: string | undefined) => (item.description ?? more ?? readable(line.description)).trim() || DEFAULT_DESCRIPTION;
      if (as === 'match' && given?.as === 'match') {
        links.push({ lineIds: given.lineIds, transactionIds: given.transactionIds });
        done.push({ lineId: line.id, as, transactionIds: given.transactionIds });
        for (const l of given.lineIds) used.add(l);
        continue;
      }
      if (as === 'schedule') {
        const scheduleId = item.scheduleId ?? (given?.as === 'schedule' ? given.scheduleId : undefined);
        const dueDate = item.dueDate ?? (given?.as === 'schedule' ? given.dueDate : undefined);
        const schedule = st.schedules.find((s) => s.id === scheduleId);
        if (schedule === undefined || scheduleId === undefined || dueDate === undefined) throw new DomainError('not_found', { entity: 'schedule', id: scheduleId });
        const receives = schedule.kind === 'income' || (schedule.kind === 'transfer' && schedule.toAccountId === core.account.id);
        if (receives !== into || (schedule.kind === 'transfer' && !into && schedule.accountId !== core.account.id)) throw new DomainError('statement_unbalanced', { reason: 'wrong_side', lineId: line.id, scheduleId });
        const key = `${scheduleId}|${dueDate}`;
        if (dates.has(key)) throw new DomainError('occurrence_resolved', { scheduleId, dueDate });
        const plan = await planPost(tx, st, {
          scheduleId, dueDate, amountMinor: size, date,
          ...(schedule.kind === 'transfer' ? {} : { accountId: core.account.id }),
          ...(item.description === undefined ? {} : { description: item.description }),
          ...(notes === '' ? {} : { notes }),
          ...(item.values === undefined ? {} : { values: item.values }),
          ...(item.principalMinor === undefined ? {} : { principalMinor: item.principalMinor }),
        });
        dates.add(key);
        plans.push({ lineId: line.id, plan });
      } else if (as === 'debt') {
        const debtId = item.debtId ?? (given?.as === 'debt' ? given.debtId : undefined);
        const debt = debtId === undefined ? undefined : st.debts.get(debtId);
        if (debt === undefined) throw new DomainError('not_found', { entity: 'debt', id: debtId });
        if (debt.settledAt !== null) throw new DomainError('debt_settled', { debtId: debt.id });
        const kind = debtMovementKind(debt.side, 'payment');
        if ((kind === 'income') !== into) throw new DomainError('debt_side_mismatch', { debtId: debt.id, expected: kind });
        assertDate(date);
        if (st.closed !== null && date <= st.closed) throw new DomainError('period_closed', { throughDate: st.closed, date });
        if (item.principalMinor !== undefined && (!Number.isSafeInteger(item.principalMinor) || item.principalMinor < 0 || item.principalMinor > size)) throw new DomainError('invalid_amount', { field: 'principalMinor' });
        payments.push({ line, debtId: debt.id, item, date, notes });
      } else if (as === 'transfer') {
        const other = item.otherAccountId ?? (given?.as === 'transfer' ? given.otherAccountId : undefined);
        if (other === undefined) throw new DomainError('transfer_requires_both_sides', { lineId: line.id });
        drafts.push({ lineId: line.id, as, draft: {
          fromAccountId: into ? other : core.account.id, toAccountId: into ? core.account.id : other,
          amountMinor: size, date, description: text(given?.as === 'transfer' ? given.description : undefined).slice(0, MAX_DESCRIPTION_LENGTH), notes, values: item.values ?? {},
        } });
      } else {
        const own = given?.as === 'movement' ? given : undefined;
        drafts.push({ lineId: line.id, as: 'movement', draft: {
          accountId: core.account.id, kind: into ? 'income' : 'expense', amountMinor: size, date,
          description: item.description === undefined ? text(own?.description).slice(0, MAX_DESCRIPTION_LENGTH) : text(undefined), notes, values: item.values ?? own?.values ?? {},
          ...(item.taxes === undefined ? {} : { taxes: item.taxes }),
        } });
      }
      used.add(line.id);
    } catch (error) {
      fail(item.lineId, error);
    }
  }

  // insertMovements lo comprueba todo antes de escribir y dice cuál falla: se aparta ese y se vuelve a intentar.
  let inserted: Awaited<ReturnType<typeof insertMovements>> | null = null;
  while (drafts.length > 0 && inserted === null) {
    try {
      inserted = await insertMovements(ctx, st.ws, drafts.map((d) => d.draft));
    } catch (error) {
      const at = drafts.length === 1 ? 0 : isDomainError(error) ? error.details?.['index'] : undefined;
      if (typeof at !== 'number' || drafts[at] === undefined) throw error;
      fail(drafts[at].lineId, error);
      drafts = drafts.filter((_, i) => i !== at);
    }
  }
  const changes: AuditRecordInput['changes'] = [...(inserted?.changes ?? [])];
  const created = (lineId: Id, as: StatementProposal['as'], transactionId: Id) => {
    links.push({ lineIds: [lineId], transactionIds: [transactionId] });
    done.push({ lineId, as, transactionIds: [transactionId] });
  };
  drafts.forEach((d, i) => created(d.lineId, d.as, inserted!.items[i]!.find((t) => t.accountId === core.account.id)!.id));
  if (plans.length > 0) {
    const written = await writePosts(ctx, st, plans.map((p) => p.plan));
    changes.push(...written.changes);
    // `transaction` es el lado de salida; en una transferencia que entra aquí, el de esta cuenta es el otro.
    plans.forEach((p, i) => {
      const t = written.posted[i]!.transaction;
      created(p.lineId, 'schedule', t.accountId === core.account.id ? t.id : t.counterpart!.transactionId);
    });
  }
  for (const { line, debtId, item, date, notes } of payments) {
    const debt = st.debts.get(debtId)!;
    const entry = await addEntry(ctx, st.ws, debt, 'payment', {
      accountId: core.account.id, amountMinor: Math.abs(line.amountMinor), date, note: notes,
      ...(item.description === undefined ? {} : { description: item.description }),
      ...(item.values === undefined ? {} : { values: item.values }),
      ...(item.principalMinor === undefined ? {} : { principalMinor: item.principalMinor }),
    });
    changes.push(...entry.changes);
    created(line.id, 'debt', entry.movement!.id);
  }
  const count = done.filter((d) => d.as !== 'match').length;
  changes.push(...(await link(ctx, core, links)));
  if (changes.length > 0) {
    await ctx.audit.record(tx, auditOf(core, count > 0
      ? { action: 'create', message: 'audit.statement.record', params: { count }, changes }
      : { action: 'edit', message: 'audit.statement.group', params: { count: changes.length + 1 }, changes }));
  }
  const order = new Map(items.map((i, n) => [i.lineId, n]));
  done.sort((a, b) => order.get(a.lineId)! - order.get(b.lineId)!);
  return { done, failed };
}
