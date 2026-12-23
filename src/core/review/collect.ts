// Qué cambió el contador en su copia desde un punto de la cadena, dicho como propuestas. Sale del historial y del
// estado actual: lo que fue y volvió no es un cambio.
import type { SqlExecutor, SqlValue } from '../ports';
import { groupFieldValues, selectColumns, type FieldValueRecord, type QuestionRecord, type TransactionRecord } from '../sql/rows';
import type { AppliesTo, FieldValue, Id } from '../types';
import { loadBooks } from '../books/context';
import { readJournal } from '../books/facts';
import { fieldValueEquals, type WorkspaceContext } from '../services/validation';
import { movementRef, type ChainPoint, type NotReturned, type Proposal, type ProposalLine, type ReviewOp, type ReviewOption, type ReviewQuestion } from './types';

export interface Collected {
  ops: ReviewOp[];
  /** Una por propuesta: qué decía el libro que llegó y qué se propone. */
  proposals: Proposal[];
  options: ReviewOption[];
  questions: ReviewQuestion[];
  left: NotReturned[];
}

/** Acciones que son del equipo del contador o que ya viajan de otra forma: no se echan de menos en la devolución. */
const NOT_BOOK = new Set(['transaction', 'transfer', 'batch', 'option', 'question', 'closing', 'view', 'code', 'report', 'review', 'workspace', 'settings', 'signal', 'journal_entry']);

/** Valor de una línea del historial: un objeto, o solo el id de la opción si fue una fusión. */
const historyValue = (json: string | null): FieldValue | null => {
  const v = json === null ? null : (JSON.parse(json) as FieldValue | string | null);
  return typeof v === 'string' ? { type: 'list', optionId: v } : v;
};
const historyText = (json: string | null): string | null => (json === null ? null : (JSON.parse(json) as string | null));

export async function readQuestions(tx: SqlExecutor, where: string, params: Record<string, SqlValue>): Promise<ReviewQuestion[]> {
  const rows = await tx.all<QuestionRecord & { items: string }>(
    `SELECT ${selectColumns('questions', 'q')},
       (SELECT json_group_array(i.transaction_id) FROM question_items i WHERE i.question_id = q.id) AS items
     FROM questions q WHERE ${where} ORDER BY q.asked_at, q.id`,
    params,
  );
  return rows.map((q) => ({
    id: q.id, text: q.text, askedAt: q.asked_at, answer: q.answer, answeredAt: q.answered_at, closedAt: q.closed_at,
    transactionIds: (JSON.parse(q.items) as string[]).sort(),
  }));
}

/** `base`: lo último del cliente que hay en la copia. `since`: desde dónde contar (después de lo que ya aceptó). */
export async function collectChanges(tx: SqlExecutor, ws: WorkspaceContext, base: ChainPoint, since: number = base.pos): Promise<Collected> {
  const scope = ws.workspace.id;
  const at = { ws: scope, since };
  const touched = (
    await tx.all<{ id: Id }>(
      `SELECT DISTINCT s.transaction_id AS id FROM audit_chain c JOIN audit_seals s ON s.action_id = c.action_id
       WHERE c.scope = :ws AND c.pos > :since ORDER BY 1`,
      at,
    )
  ).map((r) => r.id);
  const ids = JSON.stringify(touched);
  const rows = await tx.all<TransactionRecord>(
    `SELECT ${selectColumns('transactions', 't')} FROM json_each(?) j CROSS JOIN transactions t ON t.id = j.value ORDER BY t.id`, [ids]);
  const values = groupFieldValues(
    await tx.all<FieldValueRecord>(
      `SELECT ${selectColumns('transaction_field_values', 'v')} FROM json_each(?) j CROSS JOIN transaction_field_values v ON v.transaction_id = j.value`, [ids]),
  );
  // Sello del cliente: el último hasta la base. Un alta suya no tiene: vale el primero de la copia.
  const seals = new Map<Id, { seal: string; pos: number }>();
  for (const s of await tx.all<{ id: Id; hash: string; pos: number }>(
    `SELECT s.transaction_id AS id, s.hash, c.pos FROM json_each(:ids) j CROSS JOIN audit_seals s ON s.transaction_id = j.value
     JOIN audit_chain c ON c.action_id = s.action_id WHERE c.scope = :ws ORDER BY c.pos`,
    { ids, ws: scope },
  )) {
    if (Number(s.pos) <= base.pos || !seals.has(s.id)) seals.set(s.id, { seal: s.hash, pos: Number(s.pos) });
  }
  // Valor de antes de cada cosa que cambió: el de la primera línea que la toca.
  const before = new Map<Id, Map<string, string | null>>();
  for (const l of await tx.all<{ entity_id: Id; path: string; old_value: string | null }>(
    `SELECT l.entity_id, l.path, l.old_value FROM audit_chain c JOIN audit_log_changes l ON l.action_id = c.action_id
     WHERE c.scope = :ws AND c.pos > :since AND l.entity_id IN (SELECT value FROM json_each(:ids)) ORDER BY c.pos, l.ord`,
    { ...at, ids },
  )) {
    const paths = before.get(l.entity_id) ?? new Map<string, string | null>();
    before.set(l.entity_id, paths);
    if (!paths.has(l.path)) paths.set(l.path, l.old_value);
  }
  const newAccounts = new Set(
    (
      await tx.all<{ id: Id }>(
        `SELECT a.entity_id AS id FROM audit_chain c JOIN audit_log a ON a.id = c.action_id
         WHERE c.scope = :ws AND c.pos > :base AND a.entity_type = 'account' AND a.action = 'create'`,
        { ws: scope, base: base.pos },
      )
    ).map((r) => r.id),
  );

  const ops: ReviewOp[] = [];
  const proposals: Proposal[] = [];
  const propose = (op: ReviewOp, t: TransactionRecord, lines: ProposalLine[], toAccountId: Id | null = null) => {
    proposals.push({
      index: ops.length, op: op.op, state: 'ready', reason: null, toAccountId, lines, entry: null,
      movement: movementRef(t),
    });
    ops.push(op);
  };
  const left = new Map<string, NotReturned>();
  const leave = (what: string, transactionId?: Id, count = 1) => {
    const item = left.get(what) ?? { what, count: 0, transactionIds: [] };
    left.set(what, item);
    item.count += count;
    if (transactionId !== undefined) item.transactionIds.push(transactionId);
  };
  const usedOptions = new Set<Id>();
  const byGroup = new Map(rows.filter((r) => r.transfer_group_id !== null && r.direction === 'in').map((r) => [r.transfer_group_id!, r]));

  for (const t of rows) {
    // De una transferencia habla su lado de salida.
    if (t.transfer_group_id !== null && t.direction === 'in') continue;
    const current = values.get(t.id) ?? {};
    const seal = seals.get(t.id)!;
    if (seal.pos > base.pos && seal.pos > since) {
      if (t.status !== 'active') continue; // lo anotó y lo anuló: no pasó nada
      const other = t.transfer_group_id === null ? undefined : byGroup.get(t.transfer_group_id);
      if (t.kind === 'opening') {
        leave('opening', t.id);
        continue;
      }
      if (newAccounts.has(t.account_id) || (other !== undefined && newAccounts.has(other.account_id))) {
        leave('new_account', t.id);
        continue;
      }
      const common = { amountMinor: Number(t.amount_minor), date: t.date, description: t.description, notes: t.notes, values: current };
      propose(
        other === undefined
          ? { op: 'add', id: t.id, draft: { accountId: t.account_id, kind: t.kind as 'income' | 'expense', ...common } }
          : { op: 'add', id: t.id, otherId: other.id, draft: { fromAccountId: t.account_id, toAccountId: other.account_id, ...common } },
        t,
        Object.entries(current).map(([k, v]) => ({ path: `field:${k}`, old: null, new: v })),
        other?.account_id ?? null,
      );
      for (const v of Object.values(current)) if (v.type === 'list') usedOptions.add(v.optionId);
      continue;
    }
    const paths = before.get(t.id) ?? new Map<string, string | null>();
    const was = (path: string, now: string): string | null => (paths.has(path) ? historyText(paths.get(path)!) : now);
    const target = { transactionId: t.id, seal: seal.seal };
    if (was('status', t.status) !== t.status) {
      // Anulado: lo demás que se le cambiara ya no importa.
      if (t.status === 'voided') {
        propose({ op: 'void', ...target, reason: t.void_reason }, t, [
          { path: 'status', old: 'active', new: 'voided' },
          ...(t.void_reason === null ? [] : [{ path: 'void_reason', old: null, new: t.void_reason }]),
        ]);
        continue;
      }
      leave('restore', t.id);
    }
    if (paths.has('amount_minor') && Number(JSON.parse(paths.get('amount_minor')!)) !== Number(t.amount_minor)) leave('amount', t.id);
    if (was('date', t.date) !== t.date) leave('date', t.id);
    if (was('kind', t.kind) !== t.kind) leave('kind', t.id);
    const changed: Record<Id, FieldValue | null> = {};
    const fieldLines: ProposalLine[] = [];
    for (const [path, old] of paths) {
      if (!path.startsWith('field:')) continue;
      const fieldId = path.slice('field:'.length);
      const now = current[fieldId] ?? null;
      if (fieldValueEquals(historyValue(old), now)) continue;
      changed[fieldId] = now;
      fieldLines.push({ path, old: historyValue(old), new: now });
      if (now?.type === 'list') usedOptions.add(now.optionId);
    }
    if (fieldLines.length > 0) propose({ op: 'classify', ...target, values: changed }, t, fieldLines);
    const texts = (['description', 'notes'] as const).filter((k) => was(k, t[k]) !== t[k]);
    if (texts.length > 0) {
      propose({ op: 'note', ...target, ...Object.fromEntries(texts.map((k) => [k, t[k]])) }, t, texts.map((k) => ({ path: k, old: was(k, t[k]), new: t[k] })));
    }
  }

  // Asientos de ajuste: los que anotó y siguen en pie. Anular uno del cliente no viaja.
  const entries = await tx.all<{ id: Id; path: string }>(
    `SELECT DISTINCT l.entity_id AS id, l.path FROM audit_chain c JOIN audit_log a ON a.id = c.action_id JOIN audit_log_changes l ON l.action_id = a.id
     WHERE c.scope = :ws AND c.pos > :since AND ((a.entity_type = 'journal_entry' AND l.path IN ('*', 'voided')) OR (a.entity_type = 'review' AND l.path = 'journal'))`,
    at,
  );
  if (entries.length > 0) {
    const mine = new Set(entries.filter((e) => e.path !== 'voided').map((e) => e.id));
    for (const e of entries) if (e.path === 'voided' && !mine.has(e.id)) leave('journal_void');
    const { chart } = await loadBooks(tx, scope);
    for (const j of await readJournal(tx, 'j.id IN (SELECT value FROM json_each(?)) AND j.voided_at IS NULL ORDER BY j.date, j.number', [JSON.stringify([...mine])])) {
      const lines = j.lines.map((l) => {
        const { code, name, class: cls } = chart.byId.get(l.ledgerAccountId)!;
        return { ledgerAccountId: l.ledgerAccountId, code, name, class: cls, debitMinor: l.debitMinor, creditMinor: l.creditMinor, note: l.note };
      });
      const { id, date, memo, totalMinor } = j;
      proposals.push({ index: ops.length, op: 'journal', state: 'ready', reason: null, movement: null, toAccountId: null, lines: [], entry: { id, date, memo, totalMinor, lines } });
      ops.push({ op: 'journal', id, date, memo, lines });
    }
  }

  for (const r of await tx.all<{ entity_type: string; n: number }>(
    `SELECT a.entity_type, COUNT(DISTINCT COALESCE(a.entity_id, a.id)) AS n FROM audit_chain c JOIN audit_log a ON a.id = c.action_id
     WHERE c.scope = :ws AND c.pos > :since GROUP BY a.entity_type ORDER BY a.entity_type`,
    at,
  )) {
    if (!NOT_BOOK.has(r.entity_type)) leave(r.entity_type, undefined, Number(r.n));
  }

  const options = [...usedOptions].flatMap((id): ReviewOption[] => {
    const o = ws.options.get(id);
    return o === undefined ? [] : [{ id, fieldId: o.field_id, label: o.label, color: o.color, appliesTo: o.applies_to as AppliesTo }];
  });
  const questions = await readQuestions(
    tx,
    `q.workspace_id = :ws AND q.id IN (SELECT l.entity_id FROM audit_chain c JOIN audit_log a ON a.id = c.action_id
       JOIN audit_log_changes l ON l.action_id = a.id WHERE c.scope = :ws AND c.pos > :since AND a.entity_type = 'question')`,
    at,
  );
  return { ops, proposals, options, questions, left: [...left.values()] };
}

