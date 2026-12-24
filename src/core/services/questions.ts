// Preguntas del contador sobre movimientos: «¿De qué fue esto?». Son la conversación sobre el libro, no el libro: no
// entran en su huella y una abierta no impide cerrar. Lo preguntado no cambia; se contesta, se cierra o se vuelve a abrir.
//
// Contestar eligiendo categoría hace las dos cosas en una acción: clasifica los movimientos y deja la respuesta escrita.
import { DomainError } from '../errors';
import { movementRef, type MovementRef } from '../review/types';
import { MAX_ANSWER_LENGTH, MAX_QUESTION_LENGTH } from '../review/parse';
import type { SqlExecutor, SqlValue } from '../ports';
import { selectColumns, type QuestionRecord, type TransactionRecord } from '../sql/rows';
import type { FieldValue, Id, Mutation, Timestamp } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import { entriesOf } from '../compose';
import { planRestore, planValues, writeValues } from './bulk';
import { charLength, loadWorkspaceContext } from './validation';
import { requireWorkspace } from './workspaces';

export interface Question {
  id: Id;
  workspaceId: Id;
  text: string;
  askedAt: Timestamp;
  answer: string | null;
  answeredAt: Timestamp | null;
  closedAt: Timestamp | null;
  /** Los movimientos por los que pregunta, del más viejo al más nuevo. De una transferencia, el lado que se marcó. */
  movements: MovementRef[];
}

/** open: sin contestar. answered: contestada y sin cerrar. closed: el contador ya la vio. */
export type QuestionState = 'open' | 'answered' | 'closed';
export const questionState = (q: Pick<Question, 'answer' | 'closedAt'>): QuestionState => (q.closedAt !== null ? 'closed' : q.answer === null ? 'open' : 'answered');

export type QuestionAnswer =
  | { text: string }
  /** Elegir una opción (la categoría) para todos sus movimientos. La respuesta es su nombre. */
  | { fieldId: Id; optionId: Id; text?: string };

export interface QuestionsService {
  /** Sin `state`, las que no están cerradas. Las más viejas primero. */
  list(workspaceId: Id, opts?: { state?: QuestionState | 'all'; transactionId?: Id }): Promise<Question[]>;
  get(id: Id): Promise<Question>;
  counts(workspaceId: Id): Promise<{ open: number; answered: number }>;
  ask(input: { workspaceId: Id; transactionIds: readonly Id[]; text: string }): Promise<Mutation<Question>>;
  /** Se puede corregir mientras no se cierre. */
  answer(id: Id, answer: QuestionAnswer): Promise<Mutation<{ question: Question; /** Movimientos que no se pudieron clasificar (mes cerrado…). */ skipped: number }>>;
  /**
   * La vuelta atrás de la última respuesta: la pregunta vuelve a como estaba y los movimientos que aquella clasificó,
   * a lo que tenían. Lo que alguien cambió después se respeta. Con `answered`, la de esa acción del historial (Deshacer).
   */
  retract(id: Id, answered?: Id): Promise<Mutation<{ question: Question; skipped: number }>>;
  close(ids: readonly Id[]): Promise<Mutation<{ closed: number }>>;
  reopen(id: Id): Promise<Mutation<Question>>;
}

/** Más que esto se pregunta de palabra. */
export const MAX_QUESTION_MOVEMENTS = 200;

function cleanText(value: unknown, max: number, field: 'text' | 'answer'): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') throw new DomainError('name_required', { field });
  if (charLength(text) > max) throw new DomainError('text_too_long', { reason: 'notes', max });
  return text;
}

async function readAll(tx: SqlExecutor, where: string, params: Record<string, SqlValue>): Promise<Question[]> {
  const rows = await tx.all<QuestionRecord>(`SELECT ${selectColumns('questions', 'q')} FROM questions q WHERE ${where} ORDER BY q.asked_at, q.id`, params);
  if (rows.length === 0) return [];
  const items = await tx.all<TransactionRecord & { question_id: Id }>(
    `SELECT i.question_id, ${selectColumns('transactions', 't')} FROM json_each(?) j CROSS JOIN question_items i ON i.question_id = j.value
     JOIN transactions t ON t.id = i.transaction_id ORDER BY t.date, t.recorded_at, t.id`,
    [JSON.stringify(rows.map((r) => r.id))],
  );
  const movements = new Map<Id, MovementRef[]>();
  for (const { question_id, ...t } of items) movements.set(question_id, [...(movements.get(question_id) ?? []), movementRef(t)]);
  return rows.map((q) => ({
    id: q.id, workspaceId: q.workspace_id, text: q.text, askedAt: q.asked_at, answer: q.answer, answeredAt: q.answered_at, closedAt: q.closed_at,
    movements: movements.get(q.id) ?? [],
  }));
}

async function readOne(tx: SqlExecutor, id: Id): Promise<Question> {
  const [q] = await readAll(tx, 'q.id = :id', { id });
  if (q === undefined) throw new DomainError('not_found', { entity: 'question', id });
  return q;
}

const STATE_SQL: Record<QuestionState, string> = {
  open: 'q.closed_at IS NULL AND q.answer IS NULL',
  answered: 'q.closed_at IS NULL AND q.answer IS NOT NULL',
  closed: 'q.closed_at IS NOT NULL',
};

export function createQuestionsService(deps: CoreDeps): QuestionsService {
  async function workspaceOf(id: Id): Promise<Id> {
    const row = await deps.driver.get<{ w: Id }>('SELECT workspace_id AS w FROM questions WHERE id = ?', [id]);
    if (row === undefined) throw new DomainError('not_found', { entity: 'question', id });
    return row.w;
  }
  const record = (
    ctx: UowCtx,
    workspaceId: Id,
    action: 'create' | 'edit',
    entityId: Id | null,
    message: string,
    params: Record<string, unknown>,
    changes: Array<{ entityId?: Id; path: string; old?: unknown; new?: unknown }>,
  ) => ctx.audit.record(ctx.tx, { workspaceId, action, entityType: 'question', entityId, accountId: null, batchId: null, message, params, changes });

  return {
    async list(workspaceId, opts = {}) {
      return readTx(deps, (tx) => {
        const where = ['q.workspace_id = :ws'];
        const params: Record<string, SqlValue> = { ws: workspaceId };
        if (opts.state === undefined) where.push('q.closed_at IS NULL');
        else if (opts.state !== 'all') where.push(STATE_SQL[opts.state]);
        if (opts.transactionId !== undefined) {
          where.push('q.id IN (SELECT question_id FROM question_items WHERE transaction_id = :tx)');
          params['tx'] = opts.transactionId;
        }
        return readAll(tx, where.join(' AND '), params);
      });
    },

    get: (id) => readTx(deps, (tx) => readOne(tx, id)),

    async counts(workspaceId) {
      const row = await deps.driver.get<{ open: number; answered: number }>(
        'SELECT COALESCE(SUM(answer IS NULL), 0) AS open, COALESCE(SUM(answer IS NOT NULL), 0) AS answered FROM questions WHERE workspace_id = ? AND closed_at IS NULL',
        [workspaceId],
      );
      return { open: Number(row?.open ?? 0), answered: Number(row?.answered ?? 0) };
    },

    async ask(input) {
      const text = cleanText(input.text, MAX_QUESTION_LENGTH, 'text');
      const ids = [...new Set(input.transactionIds)];
      if (ids.length === 0 || ids.length > MAX_QUESTION_MOVEMENTS) throw new DomainError('batch_empty', { max: MAX_QUESTION_MOVEMENTS });
      return mutate(deps, input.workspaceId, 'questions.ask', async (ctx) => {
        await requireWorkspace(ctx.tx, input.workspaceId);
        const id = ctx.ids.next();
        await ctx.tx.run('INSERT INTO questions (id, workspace_id, text, asked_at) VALUES (?, ?, ?, ?)', [id, input.workspaceId, text, ctx.clock.now().toISOString()]);
        const { changes } = await ctx.tx.run(
          'INSERT INTO question_items (question_id, transaction_id) SELECT ?, t.id FROM json_each(?) j CROSS JOIN transactions t ON t.id = j.value WHERE t.workspace_id = ?',
          [id, JSON.stringify(ids), input.workspaceId],
        );
        if (changes !== ids.length) throw new DomainError('not_found', { entity: 'transaction' });
        const asked = await readOne(ctx.tx, id);
        const [first] = asked.movements;
        // Sin línea por movimiento: preguntar no le cambia nada. Por cuál se pregunta se dice con sus palabras.
        const about = first === undefined ? {} : { about: first.description, amountMinor: first.amountMinor };
        await record(ctx, input.workspaceId, 'create', id, 'audit.question.ask', { text, count: ids.length, ...about }, [{ entityId: id, path: '*', new: { text, transactionIds: ids } }]);
        ctx.touch('questions', 'question_items');
        return asked;
      });
    },

    async answer(id, answer) {
      return mutate(deps, await workspaceOf(id), 'questions.answer', async (ctx) => {
        const q = await readOne(ctx.tx, id);
        if (q.closedAt !== null) throw new DomainError('question_closed', { id });
        let text: string;
        let skipped = 0;
        const changes: Array<{ entityId?: Id; path: string; old?: unknown; new?: unknown }> = [];
        if ('optionId' in answer) {
          const ws = await loadWorkspaceContext(ctx.tx, q.workspaceId);
          const value: FieldValue = { type: 'list', optionId: answer.optionId };
          const plan = await planValues(ctx.tx, ws, q.movements.map((m) => m.id), { [answer.fieldId]: value });
          text = answer.text === undefined || answer.text.trim() === '' ? ws.options.get(answer.optionId)!.label : cleanText(answer.text, MAX_ANSWER_LENGTH, 'answer');
          skipped = plan.result.skipped.reduce((n, s) => n + s.count, 0);
          if (plan.writes.length > 0) await writeValues(ctx, plan.writes);
          changes.push(...plan.writes.map((w) => ({ entityId: w.id, path: `field:${w.fieldId}`, old: w.old, new: w.value })));
        } else {
          text = cleanText(answer.text, MAX_ANSWER_LENGTH, 'answer');
        }
        if (text !== q.answer) {
          await ctx.tx.run('UPDATE questions SET answer = ?, answered_at = ? WHERE id = ?', [text, ctx.clock.now().toISOString(), id]);
          changes.unshift({ entityId: id, path: 'answer', old: q.answer, new: text });
          ctx.touch('questions');
        }
        if (changes.length === 0) return { question: q, skipped };
        await record(ctx, q.workspaceId, 'edit', id, 'audit.question.answer', { text: q.text, answer: text }, changes);
        return { question: await readOne(ctx.tx, id), skipped };
      });
    },

    async retract(id, answered) {
      return mutate(deps, await workspaceOf(id), 'questions.retract', async (ctx) => {
        const q = await readOne(ctx.tx, id);
        if (q.closedAt !== null) throw new DomainError('question_closed', { id });
        const last = answered !== undefined ? { id: answered } : await ctx.tx.get<{ id: Id }>(
          "SELECT a.id FROM audit_log a JOIN audit_chain k ON k.action_id = a.id WHERE a.workspace_id = ? AND a.entity_id = ? AND a.message = 'audit.question.answer' ORDER BY k.pos DESC LIMIT 1",
          [q.workspaceId, id],
        );
        const lines = last === undefined ? [] : (await entriesOf(ctx.tx, [last.id]))[0]!.changes;
        const said = lines.find((l) => l.entityId === id && l.path === 'answer');
        // Ya no es la respuesta que hay: no queda nada suyo que quitar.
        if (said !== undefined && said.new !== q.answer) return { question: q, skipped: 0 };

        const moved = lines.filter((l) => l.entityId != null && l.path.startsWith('field:'));
        const ws = await loadWorkspaceContext(ctx.tx, q.workspaceId);
        const plan = await planRestore(
          ctx.tx,
          ws,
          moved.map((l) => ({ id: l.entityId!, fieldId: l.path.slice('field:'.length), from: (l.new ?? null) as FieldValue | null, to: (l.old ?? null) as FieldValue | null })),
        );
        if (plan.writes.length > 0) await writeValues(ctx, plan.writes);
        const changes: Array<{ entityId?: Id; path: string; old?: unknown; new?: unknown }> = plan.writes.map((w) => ({ entityId: w.id, path: `field:${w.fieldId}`, old: w.old, new: w.value }));
        if (said !== undefined) {
          const before = (said.old ?? null) as string | null;
          await ctx.tx.run('UPDATE questions SET answer = ?, answered_at = ? WHERE id = ?', [before, before === null ? null : ctx.clock.now().toISOString(), id]);
          changes.unshift({ entityId: id, path: 'answer', old: q.answer, new: before });
          ctx.touch('questions');
        }
        const skipped = plan.result.skipped.reduce((n, s) => n + s.count, 0);
        if (changes.length === 0) return { question: q, skipped };
        await record(ctx, q.workspaceId, 'edit', id, 'audit.question.retract', { text: q.text }, changes);
        return { question: await readOne(ctx.tx, id), skipped };
      });
    },

    async close(ids) {
      const first = ids[0];
      if (first === undefined) throw new DomainError('batch_empty');
      const workspaceId = await workspaceOf(first);
      return mutate(deps, workspaceId, 'questions.close', async (ctx) => {
        const open = await ctx.tx.all<{ id: Id }>(
          'SELECT q.id FROM json_each(?) j CROSS JOIN questions q ON q.id = j.value WHERE q.workspace_id = ? AND q.closed_at IS NULL ORDER BY q.id', [JSON.stringify([...new Set(ids)]), workspaceId]);
        if (open.length === 0) return { closed: 0 };
        const now = ctx.clock.now().toISOString();
        await ctx.tx.run('UPDATE questions SET closed_at = ? WHERE id IN (SELECT value FROM json_each(?))', [now, JSON.stringify(open.map((q) => q.id))]);
        // Cada una con su línea y la acción a su nombre si es una sola: así la devolución sabe cuáles cambiaron.
        const one = open.length === 1 ? await readOne(ctx.tx, open[0]!.id) : null;
        const said = one === null ? {} : { text: one.text, ...(one.answer === null ? {} : { answer: one.answer }) };
        await record(ctx, workspaceId, 'edit', one?.id ?? null, 'audit.question.close', { count: open.length, ...said }, [
          ...open.map((q) => ({ entityId: q.id, path: 'closed_at', old: null, new: now })),
          ...(one === null ? [] : [{ entityId: one.id, path: 'text', new: one.text }]),
        ]);
        ctx.touch('questions');
        return { closed: open.length };
      });
    },

    async reopen(id) {
      return mutate(deps, await workspaceOf(id), 'questions.reopen', async (ctx) => {
        const q = await readOne(ctx.tx, id);
        if (q.closedAt === null) return q;
        await ctx.tx.run('UPDATE questions SET closed_at = NULL WHERE id = ?', [id]);
        const said = { text: q.text, ...(q.answer === null ? {} : { answer: q.answer }) };
        await record(ctx, q.workspaceId, 'edit', id, 'audit.question.reopen', { count: 1, ...said }, [{ entityId: id, path: 'closed_at', old: q.closedAt, new: null }, { entityId: id, path: 'text', new: q.text }]);
        ctx.touch('questions');
        return { ...q, closedAt: null };
      });
    },
  };
}
