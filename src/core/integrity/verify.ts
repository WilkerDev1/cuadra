// Verificación del libro: vuelve a calcular la cadena y los sellos y los compara con lo guardado. Va por lotes y
// fuera de una transacción larga, para que la app siga respondiendo; al final, una transacción corta se pone al
// día con lo que se haya anotado mientras tanto y hace las comprobaciones de conjunto.
import { attachmentCopy } from '../attachments';
import { ACCOUNT_MOVES } from '../services/movement-guard';
import type { Clock, SqlDriver, SqlExecutor, SqlValue } from '../ports';
import { DomainError } from '../errors';
import { linesJsonSql } from '../invoice-copy';
import { sha256Hex } from '../sha256';
import {
  COLUMNS,
  selectColumns,
  type AttachmentRecord,
  type AuditChainRecord,
  type AuditChangeRecord,
  type AuditLogRecord,
  type AuditSealRecord,
  type CashCountRecord,
  type FieldValueRecord,
  type InvoiceRecord,
  type JournalEntryRecord,
  type FilingRecord,
  type PeriodClosingRecord,
  type StatementRecord,
  type TransactionRecord,
  type TransactionTaxRecord,
  type VerificationCodeRecord,
} from '../sql/rows';
import type { Id, IntegrityProblem, IntegrityReport, InvoiceKind, IsoDate, Minor } from '../types';
import { base32Of, canonicalJson, codeStands, ISSUE_MESSAGE } from './codes';
import { periodFigures, sameFigures, type ClosingSnapshot } from './period';
import { EMPTY_STATEMENT_DIGEST, statementDigests } from './statement';
import { chainHash, groupBy, scopeOf, sealOf, type SealedMovement, type SealedTax, type SealPair } from './seal';

/** Problemas que se devuelven con detalle; el resto solo se cuenta. */
export const MAX_PROBLEMS = 100;
/** Filas por consulta: unos milisegundos de cálculo entre una respuesta del worker y la siguiente. */
const BATCH = 1_000;
/** Para el avance: resumir 4 KB de una foto cuesta más o menos lo que comprobar una fila. */
const BYTES_PER_STEP = 4_096;

export interface VerifyOptions {
  onProgress?: (p: { done: number; total: number }) => void;
  /** Cancela entre lotes: lanza signal.reason. */
  signal?: AbortSignal;
}

/**
 * Cuenta todos los problemas y guarda una muestra. Se reparte entre los tipos: mil movimientos cambiados no
 * pueden esconder que además falta una acción.
 */
export class ProblemSink {
  count = 0;
  private readonly byCode = new Map<string, IntegrityProblem[]>();

  add(p: IntegrityProblem, times = 1): void {
    this.count += times;
    const list = this.byCode.get(p.code);
    if (list === undefined) this.byCode.set(p.code, [p]);
    else if (list.length < MAX_PROBLEMS) list.push(p);
  }

  /** Números que faltan de `from` a `to`, incluidos. Un hueco enorme no se recorre: solo se cuenta. */
  addRange(from: number, to: number, problem: (n: number) => IntegrityProblem): void {
    for (let n = from; n <= to && n < from + MAX_PROBLEMS; n++) this.add(problem(n));
    this.count += Math.max(0, to - from + 1 - MAX_PROBLEMS);
  }

  sample(): IntegrityProblem[] {
    const lists = [...this.byCode.values()];
    const take = lists.map(() => 0);
    for (let left = MAX_PROBLEMS, moved = true; left > 0 && moved; ) {
      moved = false;
      lists.forEach((list, i) => {
        if (left > 0 && take[i]! < list.length) {
          take[i]! += 1;
          left -= 1;
          moved = true;
        }
      });
    }
    return lists.flatMap((list, i) => list.slice(0, take[i]));
  }
}

/** Recorre los eslabones en orden y recuerda el último sello de cada movimiento. No toca la base. */
export class ChainWalk {
  pos = 0;
  hash = '';
  actions = 0;
  readonly latest = new Map<Id, string>();

  constructor(
    private readonly scope: string,
    private readonly problems: ProblemSink,
  ) {}

  step(link: AuditChainRecord, action: AuditLogRecord | undefined, changes: readonly AuditChangeRecord[], seals: readonly SealPair[]): void {
    const gap = link.pos !== this.pos + 1;
    if (gap) this.problems.addRange(this.pos + 1, link.pos - 1, (pos) => ({ code: 'chain_gap', pos }));
    // Cada eslabón se juzga con el hash anterior que él mismo guarda: un cambio señala su sitio y no todo lo que
    // viene detrás. El salto entre dos se comprueba aparte. El espacio de la acción no se resume (ya va en el
    // ámbito), así que hay que mirarlo: cambiarlo la escondería del historial.
    const sound =
      action !== undefined &&
      scopeOf(action.workspace_id) === this.scope &&
      (gap || link.prev_hash === this.hash) &&
      chainHash({ scope: this.scope, pos: link.pos, prevHash: link.prev_hash }, action, changes, seals) === link.hash;
    if (!sound) this.problems.add({ code: 'chain_broken', pos: link.pos, actionId: link.action_id });
    for (const [id, hash] of seals) this.latest.set(id, hash);
    this.pos = link.pos;
    this.hash = link.hash;
    this.actions += 1;
  }
}

type MovementState = { seal: string; accountId: Id; seq: number };

const pairsOf = (seals: readonly AuditSealRecord[] | undefined): SealPair[] => (seals ?? []).map((s) => [s.transaction_id, s.hash]);

/** Columnas de una tabla para `packed`. Un REAL va con quote(): como número de JSON perdería cifras. */
const packedColumns = (columns: readonly string[], alias: string): string =>
  columns.map((c) => (c === 'value_number' ? `CASE WHEN ${alias}.${c} IS NOT NULL THEN quote(${alias}.${c}) END` : `${alias}.${c}`)).join(', ');

/**
 * Filas de `columns` como un solo texto JSON. Con cien mil movimientos, crear un objeto por fila en el worker y
 * clonarlo a la página cuesta más que calcular los hashes; un texto por lote cruza de una vez.
 */
async function packed<T>(ex: Pick<SqlExecutor, 'get'>, columns: readonly string[], alias: string, from: string, params: SqlValue[]): Promise<T[]> {
  const row = await ex.get<{ j: string }>(`SELECT json_group_array(json_array(${packedColumns(columns, alias)})) AS j FROM ${from}`, params);
  const number = columns.indexOf('value_number');
  return (JSON.parse(row?.j ?? '[]') as SqlValue[][]).map((values) => {
    const out: Record<string, SqlValue> = {};
    for (let i = 0; i < columns.length; i++) out[columns[i]!] = values[i]!;
    if (number >= 0 && values[number] !== null) out['value_number'] = Number(values[number]);
    return out as T;
  });
}

/** Un lote de eslabones detrás de donde va `walk`. Devuelve los movimientos que sellan, o null si no quedan. */
async function walkBatch(ex: Pick<SqlExecutor, 'get'>, scope: string, walk: ChainWalk): Promise<Id[] | null> {
  const at: SqlValue[] = [scope, walk.pos];
  const batch = `(SELECT * FROM audit_chain WHERE scope = ? AND pos > ? ORDER BY pos LIMIT ${BATCH}) c`;
  const links = await packed<AuditChainRecord>(ex, COLUMNS.audit_chain, 'c', batch, at);
  if (links.length === 0) return null;
  links.sort((a, b) => a.pos - b.pos);
  const actions = await packed<AuditLogRecord>(ex, COLUMNS.audit_log, 'a', `${batch} JOIN audit_log a ON a.id = c.action_id`, at);
  const changes = await packed<AuditChangeRecord>(ex, COLUMNS.audit_log_changes, 'x', `${batch} JOIN audit_log_changes x ON x.action_id = c.action_id`, at);
  const seals = await packed<AuditSealRecord>(ex, COLUMNS.audit_seals, 's', `${batch} JOIN audit_seals s ON s.action_id = c.action_id`, at);
  const actionById = new Map(actions.map((a) => [a.id, a]));
  const changesOf = groupBy(changes.sort((a, b) => a.ord - b.ord), (c) => c.action_id);
  const sealsOf = groupBy(seals, (s) => s.action_id);
  for (const link of links) {
    walk.step(link, actionById.get(link.action_id), changesOf.get(link.action_id) ?? [], pairsOf(sealsOf.get(link.action_id)));
  }
  return seals.map((s) => s.transaction_id);
}

const sealedTaxes = (rows: readonly TransactionTaxRecord[] = []): SealedTax[] => rows.map((x) => [x.tax_id, x.base_minor, x.amount_minor]);

/** Lo que entra en el sello; search_text y updated_at no. */
const SEALED_COLUMNS = COLUMNS.transactions.filter((c) => c !== 'search_text' && c !== 'updated_at');

/** Sellos de lo que hay hoy en un lote de movimientos (`rows`: subconsulta con sus filas). */
async function readSeals(ex: Pick<SqlExecutor, 'get'>, rows: string, params: SqlValue[], into: Map<Id, MovementState>): Promise<Id[]> {
  const movements = await packed<SealedMovement>(ex, SEALED_COLUMNS, 't', `(${rows}) t`, params);
  const values = groupBy(
    await packed<FieldValueRecord>(ex, COLUMNS.transaction_field_values, 'v', `(${rows}) t JOIN transaction_field_values v ON v.transaction_id = t.id`, params),
    (v) => v.transaction_id,
  );
  const taxes = groupBy(
    await packed<TransactionTaxRecord>(ex, COLUMNS.transaction_taxes, 'x', `(${rows}) t JOIN transaction_taxes x ON x.transaction_id = t.id`, params),
    (x) => x.transaction_id,
  );
  for (const t of movements) into.set(t.id, { seal: sealOf(t, values.get(t.id) ?? [], sealedTaxes(taxes.get(t.id))), accountId: t.account_id, seq: t.seq });
  return movements.map((t) => t.id);
}

function compareMovements(latest: ReadonlyMap<Id, string>, current: ReadonlyMap<Id, MovementState>, problems: ProblemSink): void {
  for (const [transactionId, { seal, accountId, seq }] of current) {
    const sealed = latest.get(transactionId);
    if (sealed === undefined) problems.add({ code: 'movement_unsealed', transactionId, accountId, seq });
    else if (sealed !== seal) problems.add({ code: 'movement_changed', transactionId, accountId, seq });
  }
  for (const transactionId of latest.keys()) {
    if (!current.has(transactionId)) problems.add({ code: 'movement_missing', transactionId });
  }
}

const parse = <T>(json: string | null | undefined): T | null => (json === null || json === undefined ? null : (JSON.parse(json) as T));

async function checkUnchained(tx: SqlExecutor, scope: string, problems: ProblemSink): Promise<void> {
  const rows = await tx.all<{ id: string }>(
    `SELECT a.id FROM audit_log a WHERE a.workspace_id IS ?
       AND NOT EXISTS (SELECT 1 FROM audit_chain c WHERE c.action_id = a.id AND c.scope = ?) ORDER BY a.id`,
    [scope === '' ? null : scope, scope],
  );
  for (const { id } of rows) problems.add({ code: 'action_unchained', actionId: id });
}

/** Números de cuenta que faltan, también al final: next_seq recuerda cuántos hubo. */
async function checkSeq(tx: SqlExecutor, workspaceId: Id, problems: ProblemSink): Promise<void> {
  const gaps = await tx.all<{ account_id: string; a: number; b: number }>(
    `SELECT account_id, prev + 1 AS a, seq - 1 AS b FROM (
       SELECT t.account_id, t.seq, LAG(t.seq, 1, 0) OVER (PARTITION BY t.account_id ORDER BY t.seq) AS prev
       FROM accounts x JOIN transactions t ON t.account_id = x.id WHERE x.workspace_id = :ws)
     WHERE seq <> prev + 1
     UNION ALL
     SELECT id, last + 1, next_seq - 1 FROM (
       SELECT x.id, x.next_seq, COALESCE((SELECT MAX(t.seq) FROM transactions t WHERE t.account_id = x.id), 0) AS last
       FROM accounts x WHERE x.workspace_id = :ws)
     WHERE next_seq > last + 1
     ORDER BY 1, 2`,
    { ws: workspaceId },
  );
  for (const g of gaps) problems.addRange(Number(g.a), Number(g.b), (seq) => ({ code: 'seq_gap', accountId: g.account_id, seq }));
}

/**
 * Cierres. La fila de period_closings no va en la cadena, pero la acción que la creó sí y lleva una copia: se
 * comparan. Así se nota un cierre retocado, reabierto sin dejar constancia o borrado. Después, si sigue activo,
 * que las cifras de hoy sean las que se cerraron.
 */
async function checkClosings(tx: SqlExecutor, workspaceId: Id, problems: ProblemSink): Promise<void> {
  const rows = await tx.all<PeriodClosingRecord>(
    `SELECT ${selectColumns('period_closings')} FROM period_closings WHERE workspace_id = ? ORDER BY through_date, id`, [workspaceId]);
  const history = await tx.all<{ action: string; id: string; params: string | null; snapshot: string | null }>(
    `SELECT a.action, a.entity_id AS id, a.params,
       (SELECT c.new_value FROM audit_log_changes c WHERE c.action_id = a.id AND c.path = '*') AS snapshot
     FROM audit_log a WHERE a.workspace_id = ? AND a.entity_type = 'closing' AND a.action IN ('close', 'reopen')`,
    [workspaceId],
  );
  const closes = new Map(history.filter((h) => h.action === 'close').map((h) => [h.id, h]));
  const reopened = new Set(history.filter((h) => h.action === 'reopen').map((h) => h.id));
  for (const row of rows) {
    const snapshot = JSON.parse(row.snapshot) as ClosingSnapshot;
    const recorded = closes.get(row.id);
    const params = parse<{ throughDate?: IsoDate }>(recorded?.params);
    closes.delete(row.id);
    const faithful =
      recorded !== undefined &&
      params?.throughDate === row.through_date &&
      canonicalJson(parse(recorded.snapshot)) === canonicalJson(snapshot) &&
      reopened.has(row.id) === (row.reopened_at !== null);
    const stands =
      faithful && (row.reopened_at !== null || sameFigures(snapshot, await periodFigures(tx, workspaceId, snapshot.fromDate, row.through_date)));
    if (!stands) problems.add({ code: 'closing_drift', closingId: row.id, throughDate: row.through_date });
  }
  for (const [closingId, h] of closes) {
    problems.add({ code: 'closing_drift', closingId, throughDate: parse<{ throughDate?: IsoDate }>(h.params)?.throughDate ?? '' });
  }
}

/** Arqueos: igual que los cierres, contra la copia que lleva su acción. */
async function checkCounts(tx: SqlExecutor, workspaceId: Id, problems: ProblemSink): Promise<void> {
  const columns = COLUMNS.cash_counts;
  const rows = await tx.all<CashCountRecord>(`SELECT ${selectColumns('cash_counts')} FROM cash_counts WHERE workspace_id = ? ORDER BY created_at, id`, [workspaceId]);
  const recorded = await tx.all<{ id: string; copy: string | null }>(
    `SELECT a.entity_id AS id, (SELECT c.new_value FROM audit_log_changes c WHERE c.action_id = a.id AND c.entity_id = a.entity_id AND c.path = '*') AS copy
     FROM audit_log a WHERE a.workspace_id = ? AND a.action = 'count' AND a.entity_type = 'cash_count'`,
    [workspaceId],
  );
  const copies = new Map(recorded.map((r) => [r.id, parse<Record<string, SqlValue>>(r.copy)]));
  for (const row of rows) {
    const copy = copies.get(row.id);
    copies.delete(row.id);
    if (!copy || columns.some((c) => c !== 'breakdown' && copy[c] !== row[c]) || !sameBreakdown(copy['breakdown'], row.breakdown)) {
      problems.add({ code: 'count_changed', cashCountId: row.id });
    }
  }
  for (const cashCountId of copies.keys()) problems.add({ code: 'count_changed', cashCountId });
}

/**
 * Conciliaciones terminadas. La acción que termina una lleva copia de la fila y un resumen de sus líneas y parejas; manda
 * la última de terminar o reabrir. Así se nota una retocada, terminada o reabierta sin dejar constancia, o borrada. Las
 * que están a medias no se miran: marcar no deja historial.
 */
async function checkStatements(tx: SqlExecutor, workspaceId: Id, problems: ProblemSink): Promise<void> {
  const history = await tx.all<{ action: string; id: string; copy: string | null }>(
    `SELECT a.action, a.entity_id AS id, (SELECT c.new_value FROM audit_log_changes c WHERE c.action_id = a.id AND c.entity_id = a.entity_id AND c.path = '*') AS copy
     FROM audit_log a LEFT JOIN audit_chain k ON k.action_id = a.id
     WHERE a.workspace_id = ? AND a.entity_type = 'statement' AND a.action IN ('reconcile', 'reopen') ORDER BY k.pos, a.at, a.id`,
    [workspaceId],
  );
  const finished = new Map<Id, Record<string, SqlValue> | null>();
  for (const h of history) {
    if (h.action === 'reconcile') finished.set(h.id, parse(h.copy));
    else finished.delete(h.id);
  }
  const rows = await tx.all<StatementRecord>(`SELECT ${selectColumns('statements')} FROM statements WHERE workspace_id = ? AND status = 'done' ORDER BY created_at, id`, [workspaceId]);
  if (rows.length === 0 && finished.size === 0) return;
  const digests = await statementDigests(tx, { workspaceId });
  for (const row of rows) {
    const copy = finished.get(row.id);
    finished.delete(row.id);
    const same = copy && COLUMNS.statements.every((c) => copy[c] === row[c]) && copy['digest'] === (digests.get(row.id) ?? EMPTY_STATEMENT_DIGEST);
    if (!same) problems.add({ code: 'statement_changed', statementId: row.id });
  }
  for (const statementId of finished.keys()) problems.add({ code: 'statement_changed', statementId });
}

/**
 * Asientos de ajuste. Su contenido no cambia nunca y anularlos deja rastro, así que cada uno tiene que ser igual a la
 * copia que guardó el historial. Con ella delante, un asiento descuadrado solo puede venir de fuera.
 */
async function checkJournals(tx: SqlExecutor, workspaceId: Id, problems: ProblemSink): Promise<void> {
  const rows = await tx.all<JournalEntryRecord & { lines: string }>(
    `SELECT ${selectColumns('journal_entries', 'j')},
       (SELECT json_group_array(json_array(l.ord, l.ledger_account_id, l.debit_minor, l.credit_minor, l.note) ORDER BY l.ord) FROM journal_lines l WHERE l.entry_id = j.id) AS lines
     FROM journal_entries j WHERE j.workspace_id = ? ORDER BY j.number`,
    [workspaceId],
  );
  const recorded = await tx.all<{ id: string; path: string; copy: string | null }>(
    // Los que propuso el contador entran con la acción que aplicó su revisión, que lleva muchas cosas: ahí su ruta es 'journal'.
    `SELECT c.entity_id AS id, c.path, c.new_value AS copy FROM audit_log a CROSS JOIN audit_log_changes c ON c.action_id = a.id
     WHERE a.workspace_id = ? AND ((a.action = 'journal' AND a.entity_type = 'journal_entry' AND c.entity_id = a.entity_id AND c.path IN ('*', 'voided'))
       OR (a.entity_type = 'review' AND c.path = 'journal'))`,
    [workspaceId],
  );
  const copies = new Map<Id, Record<string, unknown>>();
  // Los dos trozos suman la fila: lo que se creó y, si se anuló, cuándo y por qué.
  for (const r of [...recorded].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) copies.set(r.id, { ...copies.get(r.id), ...parse<Record<string, unknown>>(r.copy) });
  for (const row of rows) {
    const copy = copies.get(row.id);
    copies.delete(row.id);
    const same = copy !== undefined && COLUMNS.journal_entries.every((c) => copy[c] === row[c]) && JSON.stringify(copy['lines']) === row.lines;
    if (!same) problems.add({ code: 'journal_changed', journalEntryId: row.id });
  }
  for (const journalEntryId of copies.keys()) problems.add({ code: 'journal_changed', journalEntryId });
}

/**
 * Lo presentado: lo firma alguien, así que se compara con la copia que lleva su acción ('file' sobre 'filing', con la
 * fila entera en '*'). Anularlo es otra acción ('void'); el resto de la fila no cambia nunca.
 */
async function checkFilings(tx: SqlExecutor, workspaceId: Id, problems: ProblemSink): Promise<void> {
  const rows = await tx.all<FilingRecord>(`SELECT ${selectColumns('filings')} FROM filings WHERE workspace_id = ? ORDER BY created_at, id`, [workspaceId]);
  const history = await tx.all<{ action: string; id: string; copy: string | null }>(
    `SELECT a.action, a.entity_id AS id, (SELECT c.new_value FROM audit_log_changes c WHERE c.action_id = a.id AND c.path = '*') AS copy
     FROM audit_log a WHERE a.workspace_id = ? AND a.entity_type = 'filing' AND a.action IN ('file', 'void')`,
    [workspaceId],
  );
  const copies = new Map(history.filter((h) => h.action === 'file').map((h) => [h.id, parse<Record<string, SqlValue>>(h.copy)]));
  const voided = new Set(history.filter((h) => h.action === 'void').map((h) => h.id));
  for (const row of rows) {
    const copy = copies.get(row.id);
    copies.delete(row.id);
    const faithful = copy && COLUMNS.filings.every((c) => c === 'voided_at' || c === 'void_reason' || copy[c] === row[c]);
    if (!faithful || voided.has(row.id) !== (row.voided_at !== null)) problems.add({ code: 'filing_changed', filingId: row.id });
  }
  for (const filingId of copies.keys()) problems.add({ code: 'filing_changed', filingId });
}

/**
 * Facturas, cotizaciones y notas de crédito emitidas: contra la copia íntegra que guardó emitirlas (invoice-copy.ts), con
 * sus líneas. Lo único que cambia después es anularlas, y eso también tiene su acción. Un borrador no se mira: todavía
 * no dice nada; pero uno que ya se había emitido no puede volver a serlo.
 */
async function checkInvoices(tx: SqlExecutor, workspaceId: Id, problems: ProblemSink): Promise<void> {
  const rows = await tx.all<InvoiceRecord & { lines: string }>(
    `SELECT ${selectColumns('invoices', 'i')}, ${linesJsonSql('i.id')} AS lines FROM invoices i WHERE i.workspace_id = ? AND i.status <> 'draft' ORDER BY i.created_at, i.id`,
    [workspaceId],
  );
  const history = await tx.all<{ action: string; id: string; copy: string | null }>(
    `SELECT a.action, a.entity_id AS id, (SELECT c.new_value FROM audit_log_changes c WHERE c.action_id = a.id AND c.entity_id = a.entity_id
       AND c.path = CASE a.action WHEN 'issue' THEN '*' ELSE 'void_reason' END) AS copy
     FROM audit_log a WHERE a.workspace_id = ? AND a.entity_type = 'invoice' AND a.action IN ('issue', 'void')`,
    [workspaceId],
  );
  const copies = new Map(history.filter((h) => h.action === 'issue').map((h) => [h.id, parse<Record<string, unknown>>(h.copy)]));
  const voided = new Map(history.filter((h) => h.action === 'void').map((h) => [h.id, parse<string>(h.copy)]));
  const report = (r: Record<string, unknown>) =>
    problems.add({ code: 'invoice_changed', invoiceId: r['id'] as Id, kind: r['kind'] as InvoiceKind, number: r['number'] == null ? null : Number(r['number']) });
  for (const row of rows) {
    const copy = copies.get(row.id);
    copies.delete(row.id);
    const { lines, ...columns } = row;
    const faithful = copy && Object.entries(copy).every(([c, v]) => (c === 'lines' ? JSON.stringify(v) === lines : v === columns[c as keyof InvoiceRecord]));
    // Sin acción que la anule, `voided` no tiene motivo: null, como la fila de una que sigue en pie.
    if (!faithful || voided.has(row.id) !== (row.status === 'voided') || (voided.get(row.id) ?? null) !== row.void_reason) report(copy ?? columns);
  }
  for (const [id, copy] of copies) report({ ...copy, id });
}

type Link = { invoiceId: Id; amountMinor: Minor };

/** Lo que el historial dejó escrito de una línea de deuda. */
interface EntryCopy {
  debtId: Id;
  kind: string;
  amountMinor: Minor | null;
  transactionId: Id | null;
  links: readonly Link[];
  voided: boolean;
}

const linkKey = (links: readonly Link[]): string => links.map((l) => `${l.invoiceId}:${l.amountMinor}`).sort().join();

/**
 * Lo cobrado de cada factura no se guarda en ninguna parte: sale de los cobros de su deuda y de a qué factura dijo cada
 * uno que iba (`invoice_payments`). Nada de eso va encadenado, así que cada cobro se compara con lo que el historial dejó
 * escrito de él: cuánto era, de qué movimiento, qué pagaba y si sigue en pie.
 */
async function checkCollections(tx: SqlExecutor, workspaceId: Id, problems: ProblemSink): Promise<void> {
  const invoices = await tx.all<{ id: Id; number: number | null; debt: Id }>(
    'SELECT n.id, n.number, x.debt_id AS debt FROM invoices n JOIN debt_entries x ON x.id = n.debt_entry_id WHERE n.workspace_id = ? ORDER BY n.created_at, n.id',
    [workspaceId],
  );
  if (invoices.length === 0) return;
  const history = await tx.all<{ action: Id; debt: Id; path: string; value: string | null }>(
    `SELECT a.id AS action, c.entity_id AS debt, c.path, c.new_value AS value
     FROM audit_log a LEFT JOIN audit_chain k ON k.action_id = a.id JOIN audit_log_changes c ON c.action_id = a.id
     WHERE a.workspace_id = ? AND c.path >= 'entry:' AND c.path < 'entry;' ORDER BY k.pos, a.at, a.id, c.ord`,
    [workspaceId],
  );
  const copies = new Map<Id, EntryCopy>();
  // Al pasar un cobro a otro movimiento (movement-guard.ts) su alta no trae fecha ni reparto: son los del que anula justo antes.
  let replaced: { action: Id; copy: EntryCopy } | undefined;
  for (const h of history) {
    const id = h.path.slice('entry:'.length);
    const value = parse<string | { kind?: string; amountMinor: Minor | null; date?: IsoDate; transactionId: Id | null; invoices?: Link[] }>(h.value);
    if (typeof value === 'string') {
      const copy = copies.get(id);
      if (copy === undefined) continue;
      copy.voided = value === 'voided';
      if (copy.voided) replaced = { action: h.action, copy };
    } else if (value?.kind !== undefined) {
      const from = value.date === undefined && replaced?.action === h.action ? replaced.copy : undefined;
      copies.set(id, {
        debtId: h.debt, kind: value.kind, transactionId: value.transactionId, voided: false,
        amountMinor: from ? from.amountMinor : value.amountMinor,
        links: from ? from.links : (value.invoices ?? []),
      });
    }
  }
  const debts = new Set(invoices.map((i) => i.debt));
  const rows = await tx.all<{ id: Id; debt: Id; amount: number | null; movement: Id | null; voided: number; links: string }>(
    `SELECT e.id, e.debt_id AS debt, e.amount_minor AS amount, e.transaction_id AS movement, e.voided_at IS NOT NULL AS voided,
       (SELECT json_group_array(json_object('invoiceId', p.invoice_id, 'amountMinor', p.amount_minor)) FROM invoice_payments p WHERE p.debt_entry_id = e.id) AS links
     FROM debt_entries e WHERE e.kind = 'payment' AND e.debt_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify([...debts])],
  );
  const bad = new Set<Id>();
  // Un cobro que no decía a qué factura iba cubre lo más viejo: se señalan las de su deuda.
  const blame = (debtId: Id, links: readonly Link[]) => {
    const named = links.map((l) => l.invoiceId);
    for (const i of invoices) if (named.length > 0 ? named.includes(i.id) : i.debt === debtId) bad.add(i.id);
  };
  for (const row of rows) {
    const copy = copies.get(row.id);
    copies.delete(row.id);
    const links = JSON.parse(row.links) as Link[];
    const same =
      copy !== undefined && copy.kind === 'payment' && copy.debtId === row.debt && copy.transactionId === row.movement &&
      copy.amountMinor === (row.amount === null ? null : Number(row.amount)) && copy.voided === (Number(row.voided) === 1) && linkKey(copy.links) === linkKey(links);
    if (!same) blame(row.debt, [...links, ...(copy?.links ?? [])]);
  }
  // Lo que el historial nombra y ya no está entre los cobros de esa deuda.
  for (const copy of copies.values()) if (copy.kind === 'payment' && debts.has(copy.debtId)) blame(copy.debtId, copy.links);
  for (const i of invoices) if (bad.has(i.id)) problems.add({ code: 'collection_changed', invoiceId: i.id, number: i.number === null ? null : Number(i.number) });
}

/** El desglose es JSON dentro de JSON: se compara por contenido. */
const sameBreakdown = (a: SqlValue | undefined, b: string | null): boolean =>
  JSON.stringify(parse(a as string | null)) === JSON.stringify(parse(b));

/**
 * Contenido de los adjuntos contra su huella, de uno en uno: nunca hay más de una foto en memoria. Devuelve las
 * huellas malas. `checked` recuerda las vistas, para que el final solo mire lo que se añadió entretanto.
 */
async function checkContents(
  ex: Pick<SqlExecutor, 'get' | 'all'>,
  workspaceId: Id,
  checked: Set<string>,
  bad: Set<string>,
  step: (bytes: number) => void,
): Promise<void> {
  const files = await ex.all<{ sha256: string }>('SELECT DISTINCT sha256 FROM attachments WHERE workspace_id = ? ORDER BY sha256', [workspaceId]);
  for (const { sha256 } of files) {
    if (checked.has(sha256)) continue;
    const blob = await ex.get<{ bytes: Uint8Array }>('SELECT bytes FROM attachment_blobs WHERE sha256 = ?', [sha256]);
    if (blob === undefined || sha256Hex(blob.bytes) !== sha256) bad.add(sha256);
    checked.add(sha256);
    step(blob?.bytes.length ?? 0);
  }
}

/** Fichas de los adjuntos: contra la última copia que lleva el historial del movimiento. */
async function checkAttachments(tx: SqlExecutor, workspaceId: Id, bad: ReadonlySet<string>, problems: ProblemSink): Promise<number> {
  const rows = await tx.all<AttachmentRecord>(`SELECT ${selectColumns('attachments')} FROM attachments WHERE workspace_id = ? ORDER BY id`, [workspaceId]);
  const recorded = await tx.all<{ path: string; copy: string | null }>(
    `SELECT c.path, c.new_value AS copy FROM audit_log a JOIN audit_chain k ON k.action_id = a.id AND k.scope = a.workspace_id
       JOIN audit_log_changes c ON c.action_id = a.id
     WHERE a.workspace_id = ? AND (a.action IN ('attach', 'detach') OR a.message IN (SELECT value FROM json_each(?)))
       AND c.path LIKE 'attachment:%' ORDER BY k.pos`, // pasar movimientos a otra cuenta, de uno o en bloque, se lleva sus fotos
    [workspaceId, JSON.stringify(ACCOUNT_MOVES)],
  );
  const copies = new Map(recorded.map((r) => [r.path.slice('attachment:'.length), r.copy]));
  for (const row of rows) {
    const copy = parse<Record<string, unknown>>(copies.get(row.id));
    copies.delete(row.id);
    if (bad.has(row.sha256) || copy === null || canonicalJson(copy) !== canonicalJson(attachmentCopy(row))) {
      problems.add({ code: 'attachment_changed', attachmentId: row.id, transactionId: row.transaction_id });
    }
  }
  for (const attachmentId of copies.keys()) problems.add({ code: 'attachment_missing', attachmentId });
  return rows.length;
}

/** Códigos que ya no dicen lo que decían, que apuntan a otra cadena o que se borraron (el historial los nombra). */
async function checkCodes(tx: SqlExecutor, workspaceId: Id, problems: ProblemSink): Promise<void> {
  const rows = await tx.all<VerificationCodeRecord>(
    `SELECT ${selectColumns('verification_codes')} FROM verification_codes WHERE workspace_id = ? ORDER BY created_at, id`, [workspaceId]);
  const known = new Set(rows.map((r) => r.code));
  for (const r of rows) if (!(await codeStands(tx, r))) problems.add({ code: 'code_orphan', verificationCode: r.code });
  // Los códigos no viajan al importar un espacio: solo cuentan los emitidos desde entonces.
  const issued = await tx.all<{ code: string | null }>(
    `SELECT a.params ->> '$.code' AS code FROM audit_chain c JOIN audit_log a ON a.id = c.action_id
     WHERE c.scope = :ws AND (a.message = '${ISSUE_MESSAGE}' OR (a.action = 'close' AND a.entity_type = 'closing'))
       AND c.pos > COALESCE((SELECT MAX(i.pos) FROM audit_chain i JOIN audit_log b ON b.id = i.action_id
                             WHERE i.scope = :ws AND b.action = 'workspace_import'), 0)`,
    { ws: workspaceId },
  );
  for (const { code } of issued) if (code !== null && !known.has(code)) problems.add({ code: 'code_orphan', verificationCode: code });
}

/** Tablas que entran en la huella además de los movimientos, sin lo que solo es aspecto u orden en pantalla. */
export const FINGERPRINT_TABLES = [
  'accounts', 'fields', 'field_options', 'debts', 'debt_entries', 'schedules', 'schedule_field_values',
  'schedule_occurrences', 'period_closings', 'cash_counts', 'contacts', 'taxes', 'invoices', 'invoice_lines',
  'invoice_payments', 'statements', 'statement_lines', 'statement_items', 'ledger_accounts', 'ledger_links',
  'journal_entries', 'journal_lines', 'budget_lines', 'goals', 'goal_moves', 'attachments', 'transaction_groups',
  'option_taxes', 'option_fiscal', 'debt_entry_taxes', 'fiscal_profiles', 'vouchers', 'voucher_links', 'fiscal_sequences',
  'filings', 'ledger_notes', 'subscriptions', 'card_terms', 'sans', 'san_members', 'san_payments',
] as const;
const COSMETIC = new Set(['color', 'icon', 'sort_order', 'show_in_list', 'updated_at']);
const PARENT: Partial<Record<(typeof FINGERPRINT_TABLES)[number], string>> = {
  field_options: 'field_id IN (SELECT id FROM fields WHERE workspace_id = ?)',
  debt_entries: 'debt_id IN (SELECT id FROM debts WHERE workspace_id = ?)',
  schedule_field_values: 'schedule_id IN (SELECT id FROM schedules WHERE workspace_id = ?)',
  schedule_occurrences: 'schedule_id IN (SELECT id FROM schedules WHERE workspace_id = ?)',
  invoice_lines: 'invoice_id IN (SELECT id FROM invoices WHERE workspace_id = ?)',
  invoice_payments: 'invoice_id IN (SELECT id FROM invoices WHERE workspace_id = ?)',
  statement_lines: 'statement_id IN (SELECT id FROM statements WHERE workspace_id = ?)',
  statement_items: 'statement_id IN (SELECT id FROM statements WHERE workspace_id = ?)',
  journal_lines: 'entry_id IN (SELECT id FROM journal_entries WHERE workspace_id = ?)',
  goal_moves: 'goal_id IN (SELECT id FROM goals WHERE workspace_id = ?)',
  transaction_groups: 'transaction_id IN (SELECT id FROM transactions WHERE workspace_id = ?)',
  option_taxes: 'tax_id IN (SELECT id FROM taxes WHERE workspace_id = ?)',
  option_fiscal: 'option_id IN (SELECT o.id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ?)',
  debt_entry_taxes: 'tax_id IN (SELECT id FROM taxes WHERE workspace_id = ?)',
  voucher_links: 'voucher_id IN (SELECT id FROM vouchers WHERE workspace_id = ?)',
  ledger_notes: 'ledger_account_id IN (SELECT id FROM ledger_accounts WHERE workspace_id = ?)',
  subscriptions: 'schedule_id IN (SELECT id FROM schedules WHERE workspace_id = ?)',
  card_terms: 'account_id IN (SELECT id FROM accounts WHERE workspace_id = ?)',
  san_members: 'san_id IN (SELECT id FROM sans WHERE workspace_id = ?)',
  san_payments: 'san_id IN (SELECT id FROM sans WHERE workspace_id = ?)',
};

/**
 * Huella corta del libro, para comparar dos dispositivos o un respaldo restaurado leyéndola en voz alta. Cubre lo
 * que hay ahora: moneda, cuentas, campos y opciones, todos los movimientos (también anulados) con sus números y
 * valores e impuestos, deudas, fijos, cierres, arqueos y contabilidad (facturas, conciliaciones, asientos, fotos por
 * su huella; perfil fiscal, comprobantes y lo presentado), suscripciones, cortes de tarjeta y sanes. No cubre lo que es de cada equipo (colores, orden, vistas,
 * ajustes, contraseña), ni las preguntas del contador (hablan del libro, no lo cambian), ni el historial: imprimir un
 * informe deja una acción, y eso no hace distintos dos libros iguales. Un
 * espacio importado estrena ids, así que su huella no es la del original. Son 40 bits: basta para notar una
 * diferencia, no para resistir a quien busque a propósito dos libros con la misma.
 */
async function fingerprintOf(tx: SqlExecutor, workspaceId: Id, current: ReadonlyMap<Id, MovementState>): Promise<string> {
  const parts: unknown[] = [1, await tx.get('SELECT id, name, currency_code, minor_digits FROM workspaces WHERE id = ?', [workspaceId])];
  for (const table of FINGERPRINT_TABLES) {
    const columns = COLUMNS[table].filter((c) => !COSMETIC.has(c));
    // Las claves van delante y la más larga tiene cuatro columnas: el orden no depende de cómo se guardaron.
    const order = columns.slice(0, 4).map((_, i) => i + 1).join(', ');
    const rows = await tx.all(
      `SELECT ${columns.join(', ')} FROM ${table} WHERE ${PARENT[table] ?? 'workspace_id = ?'} ORDER BY ${order}`, [workspaceId]);
    // Una tabla vacía no cuenta: así, una tabla nueva no cambia la huella de los libros que no la usan.
    if (rows.length > 0) parts.push([table, rows.map((r) => columns.map((c) => r[c] ?? null))]);
  }
  const seals = [...current.keys()].sort().map((id) => current.get(id)!.seal).join('');
  parts.push(sha256Hex(seals));
  const short = base32Of(sha256Hex(JSON.stringify(parts)), 8);
  return `${short.slice(0, 4)}-${short.slice(4)}`;
}

/** El libro se reemplazó mientras se verificaba (restaurar un respaldo): hay que empezar de nuevo. */
class LedgerReplaced extends Error {}

async function attempt(driver: SqlDriver, clock: Clock, workspaceId: Id | null, opts: VerifyOptions): Promise<IntegrityReport> {
  const scope = scopeOf(workspaceId);
  const problems = new ProblemSink();
  const walk = new ChainWalk(scope, problems);
  const current = new Map<Id, MovementState>();
  const checkedFiles = new Set<string>();
  const badFiles = new Set<string>();
  let fileWork = 0;
  const size = await driver.get<{ ws: number; actions: number; movements: number; bytes: number }>(
    `SELECT (SELECT COUNT(*) FROM workspaces WHERE id = :s) AS ws,
            (SELECT COUNT(*) FROM audit_chain WHERE scope = :s) AS actions,
            (SELECT COUNT(*) FROM transactions WHERE workspace_id = :s) AS movements,
            (SELECT COALESCE(SUM(size), 0) FROM (SELECT size FROM attachments WHERE workspace_id = :s GROUP BY sha256)) AS bytes`,
    { s: scope },
  );
  if (workspaceId !== null && Number(size?.ws ?? 0) === 0) throw new DomainError('not_found', { entity: 'workspace', id: workspaceId });
  const total = Math.max(1, Number(size?.actions ?? 0) + Number(size?.movements ?? 0) + Math.ceil(Number(size?.bytes ?? 0) / BYTES_PER_STEP));
  const advance = () => {
    opts.signal?.throwIfAborted();
    opts.onProgress?.({ done: Math.min(total, walk.actions + current.size + Math.floor(fileWork / BYTES_PER_STEP)), total });
  };

  advance();
  while ((await walkBatch(driver, scope, walk)) !== null) advance();

  if (workspaceId !== null) {
    for (let after = ''; ; ) {
      // Sin transacción entre las dos lecturas: si algo cambia en medio, el final lo vuelve a leer.
      // «+» para que recorra por id: con el índice del espacio, SQLite ordenaría el libro entero en cada lote.
      const ids = await readSeals(driver, `SELECT * FROM transactions WHERE +workspace_id = ? AND id > ? ORDER BY id LIMIT ${BATCH}`, [workspaceId, after], current);
      advance();
      if (ids.length < BATCH) break;
      after = ids.reduce((max, id) => (id > max ? id : max), after);
    }
    await checkContents(driver, workspaceId, checkedFiles, badFiles, (bytes) => {
      fileWork += bytes;
      advance();
    });
  }

  const report = await driver.transaction(async (tx) => {
    if (walk.pos > 0) {
      const link = await tx.get<{ hash: string }>('SELECT hash FROM audit_chain WHERE scope = ? AND pos = ?', [scope, walk.pos]);
      if (link?.hash !== walk.hash) throw new LedgerReplaced();
    }
    const changed = new Set<Id>();
    for (let ids = await walkBatch(tx, scope, walk); ids !== null; ids = await walkBatch(tx, scope, walk)) {
      for (const id of ids) changed.add(id);
    }
    if (changed.size > 0) {
      await readSeals(tx, 'SELECT * FROM transactions WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))', [scope, JSON.stringify([...changed])], current);
    }
    await checkUnchained(tx, scope, problems);
    let attachments = 0;
    if (workspaceId !== null) {
      compareMovements(walk.latest, current, problems);
      await checkSeq(tx, workspaceId, problems);
      await checkClosings(tx, workspaceId, problems);
      await checkCounts(tx, workspaceId, problems);
      await checkStatements(tx, workspaceId, problems);
      await checkJournals(tx, workspaceId, problems);
      await checkFilings(tx, workspaceId, problems);
      await checkInvoices(tx, workspaceId, problems);
      await checkCollections(tx, workspaceId, problems);
      await checkCodes(tx, workspaceId, problems);
      await checkContents(tx, workspaceId, checkedFiles, badFiles, () => undefined);
      attachments = await checkAttachments(tx, workspaceId, badFiles, problems);
    }
    // La cadena cubre desde que se activó sobre datos previos; si nació con el espacio, desde el principio.
    const since = await tx.get<{ at: string }>(
      `SELECT a.at FROM audit_chain c JOIN audit_log a ON a.id = c.action_id
       WHERE c.scope = ? ORDER BY a.action IN ('seal', 'workspace_import') DESC, CASE WHEN a.action IN ('seal', 'workspace_import') THEN -c.pos ELSE c.pos END LIMIT 1`,
      [scope],
    );
    return {
      ok: problems.count === 0,
      checkedAt: clock.now().toISOString(),
      actions: walk.actions,
      movements: current.size,
      attachments,
      since: since?.at ?? null,
      head: walk.pos === 0 ? null : { pos: walk.pos, hash: walk.hash },
      fingerprint: workspaceId === null ? '' : await fingerprintOf(tx, workspaceId, current),
      problems: problems.sample(),
      problemCount: problems.count,
    };
  });
  opts.onProgress?.({ done: total, total });
  return report;
}

/** Verifica un espacio, o el historial de instalación con null. No escribe nada. */
export async function verifyLedger(driver: SqlDriver, clock: Clock, workspaceId: Id | null, opts: VerifyOptions = {}): Promise<IntegrityReport> {
  for (let tries = 0; ; tries++) {
    try {
      return await attempt(driver, clock, workspaceId, opts);
    } catch (e) {
      if (!(e instanceof LedgerReplaced) || tries >= 2) throw e;
    }
  }
}

// ── Cadena de un respaldo, antes de importarlo ───────────────────────────────────────

type FileTable = { columns: readonly string[]; rows: readonly SqlValue[][] };
export type ChainTables = Record<
  'transactions' | 'transaction_field_values' | 'transaction_taxes' | 'audit_log' | 'audit_log_changes' | 'audit_chain' | 'audit_seals',
  FileTable
>;

/**
 * Comprueba la cadena y los sellos de un espacio dentro de un respaldo, en memoria y sin escribir. null: el
 * respaldo no trae cadena (es anterior a ella). `pause` cede el hilo entre lotes.
 */
export async function verifyTables(
  tables: ChainTables,
  workspaceId: Id,
  pause: () => Promise<void> = async () => undefined,
): Promise<{ pos: number; hash: string; ok: boolean } | null> {
  const records = <T>(t: FileTable, keep?: { column: string; value: SqlValue }): T[] => {
    const at = keep === undefined ? -1 : t.columns.indexOf(keep.column);
    const rows = keep === undefined ? t.rows : t.rows.filter((r) => r[at] === keep.value);
    return rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c, r[i] ?? null])) as T);
  };
  const chain = records<AuditChainRecord>(tables.audit_chain, { column: 'scope', value: workspaceId }).sort((a, b) => a.pos - b.pos);
  if (chain.length === 0) return null;
  const log = records<AuditLogRecord>(tables.audit_log, { column: 'workspace_id', value: workspaceId });
  const actions = new Map(log.map((a) => [a.id, a]));
  const changes = groupBy(records<AuditChangeRecord>(tables.audit_log_changes).sort((a, b) => a.ord - b.ord), (c) => c.action_id);
  const seals = groupBy(records<AuditSealRecord>(tables.audit_seals), (s) => s.action_id);
  const values = groupBy(records<FieldValueRecord>(tables.transaction_field_values), (v) => v.transaction_id);
  const taxes = groupBy(records<TransactionTaxRecord>(tables.transaction_taxes), (x) => x.transaction_id);
  const problems = new ProblemSink();
  const walk = new ChainWalk(workspaceId, problems);
  for (const [i, link] of chain.entries()) {
    if (i % BATCH === BATCH - 1) await pause();
    walk.step(link, actions.get(link.action_id), changes.get(link.action_id) ?? [], pairsOf(seals.get(link.action_id)));
    actions.delete(link.action_id);
  }
  for (const actionId of actions.keys()) problems.add({ code: 'action_unchained', actionId });
  const current = new Map<Id, MovementState>();
  for (const [i, t] of records<TransactionRecord>(tables.transactions, { column: 'workspace_id', value: workspaceId }).entries()) {
    if (i % BATCH === BATCH - 1) await pause();
    current.set(t.id, { seal: sealOf(t, values.get(t.id) ?? [], sealedTaxes(taxes.get(t.id))), accountId: t.account_id, seq: t.seq });
  }
  compareMovements(walk.latest, current, problems);
  return { pos: walk.pos, hash: walk.hash, ok: problems.count === 0 };
}
