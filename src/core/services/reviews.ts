// Trabajar sobre el libro de un cliente sin quedarse con él. El libro bueno es siempre el suyo:
//
// - El contador abre el archivo como COPIA: mismos ids, misma cadena, mismos códigos, así que su huella es la del
//   original. La copia lleva una marca con el último eslabón que trajo.
// - Al devolver no sale un libro sino propuestas (review/). El cliente ve cada una y decide; lo que él tocó después
//   choca y no se aplica solo.
// - Cuando llega un libro más nuevo, sustituye a la copia y lo que quedaba sin devolver se vuelve a poner encima.
import { encryptText, decryptText, isEncryptedEnvelope, type BackupKey, type CryptoOptions } from '../crypto';
import { DomainError } from '../errors';
import { TABLE_NAMES } from '../events';
import { chainHead } from '../integrity/seal';
import { verifyTables } from '../integrity/verify';
import type { SqlExecutor, SqlValue } from '../ports';
import { applyJudged, applyQuestions, judge, proposalOf, type Judged } from '../review/apply';
import { collectChanges, type Collected } from '../review/collect';
import { isReview, MAX_OPS, MAX_QUESTIONS, parseReview, REVIEW_FORMAT, REVIEW_VERSION } from '../review/parse';
import type { ChainPoint, NotReturned, Proposal, ReviewFile, ReviewOp, ReviewQuestion } from '../review/types';
import type { Id, IsoDate, Mutation, Timestamp } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import { BACKUP_TABLES, COPY_KEY, enterMaintenance, envelopeOf, isBookZip, insertRows, leaveMaintenance, rowsOfWorkspace, type BackupFile, type BackupInput, type BackupService, type PhotoReader } from './backup';
import type { SafetyCopy } from './copies';
import { loadWorkspaceContext } from './validation';
import { purgeRows, requireWorkspace } from './workspaces';

export type { ChainPoint, NotReturned, Proposal, ProposalLine, ProposalState, ProposalValue, ReviewFile, ReviewOp, ReviewOption, ReviewQuestion } from '../review/types';

/** Qué es un archivo, sin abrirlo del todo. `locked`: cifrado; hay que pedir la contraseña para saberlo. */
export type FileKind = 'backup' | 'review' | 'locked' | 'unknown';

/** Marca de un espacio que es la copia del libro de un cliente. */
export interface BookCopy {
  workspaceId: Id;
  /** Cuándo se abrió aquí el último libro recibido y cuándo lo guardó el cliente. */
  receivedAt: Timestamp;
  bookAt: Timestamp;
  /** Su cadena y sus sellos cuadraban al recibirlo. */
  verified: boolean;
  /** Devoluciones que salieron de este libro. */
  returns: Array<{ id: Id; at: Timestamp; count: number }>;
  /** Se tocó algo después de recibirlo o de la última devolución. */
  unsent: boolean;
}
interface CopyMark extends Omit<BookCopy, 'workspaceId' | 'returns' | 'unsent'> {
  base: ChainPoint;
  /** `pos`: hasta qué eslabón de la copia llegaba. 0 en las de un libro anterior: sus posiciones ya no son estas. */
  returns: Array<{ id: Id; at: Timestamp; count: number; pos: number }>;
}

export interface BookCheck {
  workspaceId: Id;
  name: string;
  bookAt: Timestamp;
  transactions: number;
  /** new: aún no está aquí. same: es el que ya hay. newer: sustituye a la copia. */
  status: 'new' | 'same' | 'newer';
  verified: boolean;
  /** Con 'newer': cambios sin devolver que se vuelven a poner encima, y lo que se pierde porque no se puede devolver. */
  pending: number;
  lost: NotReturned[];
}
export interface OpenedBook extends BookCheck {
  /** Cambios que se volvieron a poner. */
  reapplied: number;
  /** Los que ya no se pueden poner: el cliente tocó lo mismo. Se quedan como los tiene él. */
  clashes: Proposal[];
  /** Copia de lo que había, cuando se sustituyó un libro. */
  copy: SafetyCopy | null;
}

export interface ReviewDraft {
  copy: BookCopy;
  /** Lo que se devolvería, con el estado que tendría si el cliente no ha tocado nada. */
  proposals: Proposal[];
  questions: ReviewQuestion[];
  left: NotReturned[];
  closeThrough: IsoDate | null;
}
export interface ReviewExport {
  file: ReviewFile;
  text: string;
  encrypted: boolean;
  suggestedName: string;
}

export interface ReviewPreview {
  file: ReviewFile;
  workspaceName: string;
  /** Cuándo se aplicó, si ya se aplicó. */
  appliedAt: Timestamp | null;
  proposals: Proposal[];
  /** Preguntas nuevas para el cliente. */
  questions: ReviewQuestion[];
}
export interface ReviewDecisions {
  /** Propuestas listas que no se quieren. */
  reject?: readonly number[];
  /** Conflictos que se resuelven con lo del contador. Los demás se quedan como están. */
  take?: readonly number[];
}
export interface ReviewOutcome {
  applied: number;
  rejected: number;
  clashes: number;
  blocked: number;
  questions: number;
}

export interface ReviewsService {
  /** Mira qué es un archivo antes de pedir nada. */
  kindOf(input: BackupInput, opts?: { password?: BackupKey }): Promise<FileKind>;

  // ── Contador ──
  /** Qué pasaría al abrir este libro. No escribe nada. `workspaceId`, si el archivo trae varios. */
  checkBook(input: BackupInput, opts?: { password?: BackupKey; workspaceId?: Id }): Promise<BookCheck>;
  /** Abre el libro de un cliente como copia para revisar, o pone al día la que ya había. */
  openBook(input: BackupInput, opts?: { password?: BackupKey; workspaceId?: Id }): Promise<OpenedBook>;
  /** null: el espacio es de este equipo, no una copia. */
  copyOf(workspaceId: Id): Promise<BookCopy | null>;
  copies(): Promise<BookCopy[]>;
  /** Lo que se ha cambiado en la copia desde que llegó el libro. */
  draft(workspaceId: Id): Promise<ReviewDraft>;
  /** Arma el archivo de propuestas y anota en la copia que salió. Con contraseña, cifrado. */
  export(workspaceId: Id, input: { from: string; period: string; closeThrough?: IsoDate | null; password?: string }): Promise<ReviewExport>;

  // ── Cliente ──
  /** Lee una devolución contra el libro de este equipo. No escribe nada. */
  read(input: BackupInput, opts?: { password?: BackupKey }): Promise<ReviewPreview>;
  /** Aplica lo decidido en una sola acción de historial. Las preguntas se guardan siempre. */
  apply(file: ReviewFile, decisions?: ReviewDecisions): Promise<Mutation<ReviewOutcome>>;
}

/** Tamaño de un archivo que no se intenta ni leer. */
const MAX_REVIEW_CHARS = 60_000_000;

const markOf = (value: string | undefined): CopyMark | null => (value === undefined ? null : (JSON.parse(value) as CopyMark));
async function publicCopy(tx: Pick<SqlExecutor, 'get'>, workspaceId: Id, m: CopyMark): Promise<BookCopy> {
  const seen = Math.max(m.base.pos, m.returns.at(-1)?.pos ?? 0);
  const later = await tx.get('SELECT 1 FROM audit_chain WHERE scope = ? AND pos > ? LIMIT 1', [workspaceId, seen]);
  return {
    workspaceId, receivedAt: m.receivedAt, bookAt: m.bookAt, verified: m.verified, returns: m.returns.map(({ id, at, count }) => ({ id, at, count })), unsent: later !== undefined,
  };
}

async function readMark(tx: Pick<SqlExecutor, 'get'>, workspaceId: Id): Promise<CopyMark | null> {
  return markOf((await tx.get<{ value: string }>('SELECT value FROM settings WHERE scope_id = ? AND key = ?', [workspaceId, COPY_KEY]))?.value);
}
async function writeMark(tx: SqlExecutor, workspaceId: Id, mark: CopyMark, now: string): Promise<void> {
  await tx.run(
    `INSERT INTO settings (scope_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [workspaceId, COPY_KEY, JSON.stringify(mark), now],
  );
}

/** Desde qué eslabón de la copia faltan cosas por devolver, sabiendo qué devoluciones trae ya el libro del cliente. */
function pendingSince(mark: CopyMark, applied: ReadonlySet<SqlValue>): number {
  return mark.returns.reduce((pos, r) => (applied.has(r.id) ? Math.max(pos, r.pos) : pos), mark.base.pos);
}

/** Lo que una versión anterior perdería sin decirlo pide la versión 2; lo demás se sigue abriendo en las de antes. */
const versionFor = (ops: readonly ReviewOp[]): ReviewFile['formatVersion'] =>
  ops.some((o) => o.op === 'taxes' || o.op === 'option' || (o.op === 'add' && 'taxes' in o.draft)) ? REVIEW_VERSION : 1;

const isEmpty = (c: Collected): boolean => c.ops.length === 0 && c.questions.length === 0;

export function createReviewsService(deps: CoreDeps, backup: BackupService, options: { encryption?: CryptoOptions } = {}): ReviewsService {
  const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  // ── Abrir un libro ──

  interface Incoming {
    file: BackupFile;
    photo: PhotoReader;
    workspaceId: Id;
    rows: ReturnType<typeof rowsOfWorkspace>;
    head: ChainPoint;
    check: BookCheck;
    mark: CopyMark | null;
    since: number;
  }

  async function examine(input: BackupInput, opts: { password?: BackupKey; workspaceId?: Id }): Promise<Incoming> {
    const { file, photo } = await backup.read(input, opts.password === undefined ? {} : { password: opts.password });
    const workspaceId = opts.workspaceId ?? (file.workspaceIds.length === 1 ? file.workspaceIds[0] : undefined);
    const rows = workspaceId === undefined ? undefined : rowsOfWorkspace(file, workspaceId, { chain: true });
    const source = rows?.workspaces.rows[0];
    if (workspaceId === undefined || rows === undefined || source === undefined) throw new DomainError('not_found', { entity: 'workspace', id: workspaceId ?? null });
    const chain = await verifyTables(file.tables, workspaceId, pause);
    if (chain === null) throw new DomainError('book_without_chain');
    const head: ChainPoint = { pos: chain.pos, hash: chain.hash };
    const check: BookCheck = {
      workspaceId,
      name: String(source[rows.workspaces.columns.indexOf('name')]),
      bookAt: file.createdAt,
      transactions: rows.transactions.rows.length,
      status: 'new',
      verified: chain.ok,
      pending: 0,
      lost: [],
    };
    return readTx(deps, async (tx) => {
      const exists = await tx.get('SELECT id FROM workspaces WHERE id = ?', [workspaceId]);
      if (exists === undefined) return { file, photo, workspaceId, rows, head, check, mark: null, since: 0 };
      const mark = await readMark(tx, workspaceId);
      if (mark === null) throw new DomainError('book_is_yours', { workspaceId });
      if (mark.base.pos === head.pos && mark.base.hash === head.hash) return { file, photo, workspaceId, rows, head, check: { ...check, status: 'same' }, mark, since: 0 };
      // El que llega continúa al de la copia si contiene su último eslabón.
      const [posAt, hashAt] = ['pos', 'hash'].map((c) => rows.audit_chain.columns.indexOf(c)) as [number, number];
      const continues = rows.audit_chain.rows.some((r) => r[posAt] === mark.base.pos && r[hashAt] === mark.base.hash);
      if (!continues) {
        const link = await tx.get<{ hash: string }>('SELECT hash FROM audit_chain WHERE scope = ? AND pos = ?', [workspaceId, head.pos]);
        if (head.pos < mark.base.pos && link?.hash === head.hash) throw new DomainError('book_older', { bookAt: mark.bookAt });
        throw new DomainError('book_other_history', { workspaceId });
      }
      const actionAt = rows.audit_log.columns.indexOf('action');
      const entityAt = rows.audit_log.columns.indexOf('entity_id');
      const since = pendingSince(mark, new Set(rows.audit_log.rows.filter((r) => r[actionAt] === 'review_apply').map((r) => r[entityAt] ?? null)));
      const { ops, questions, left } = await collectChanges(tx, await loadWorkspaceContext(tx, workspaceId), mark.base, since);
      return { file, photo, workspaceId, rows, head, check: { ...check, status: 'newer', pending: ops.length + questions.length, lost: left }, mark, since };
    });
  }

  async function openBook(input: BackupInput, opts: { password?: BackupKey; workspaceId?: Id } = {}): Promise<OpenedBook> {
    const { file, photo, workspaceId, rows, head, check, mark, since } = await examine(input, opts);
    if (check.status === 'same') return { ...check, reapplied: 0, clashes: [], copy: null };
    const copy = check.status === 'newer' ? await backup.copyBefore('review') : null;
    const at = (table: keyof typeof rows, column: string) => rows[table].columns.indexOf(column);
    const m = await mutate(deps, workspaceId, 'reviews.openBook', async (ctx) => {
      const now = ctx.clock.now().toISOString();
      const pending = mark === null ? null : await collectChanges(ctx.tx, await loadWorkspaceContext(ctx.tx, workspaceId), mark.base, since);
      const order = await ctx.tx.get<{ n: number | null }>(
        'SELECT COALESCE((SELECT sort_order FROM workspaces WHERE id = ?), (SELECT MAX(sort_order) + 1 FROM workspaces), 0) AS n', [workspaceId]);
      const row = rows.workspaces.rows[0]!;
      row[at('workspaces', 'sort_order')] = Number(order?.n ?? 0);
      row[at('workspaces', 'archived_at')] = null;

      await enterMaintenance(ctx.tx, now);
      if (mark !== null) await purgeRows(ctx.tx, workspaceId);
      await ctx.tx.run('DELETE FROM sys_unsealed WHERE transaction_id NOT IN (SELECT id FROM transactions)');
      for (const table of BACKUP_TABLES) await insertRows(ctx.tx, table, rows[table], photo);
      await leaveMaintenance(ctx.tx, [workspaceId]);
      await writeMark(ctx.tx, workspaceId, { base: head, receivedAt: now, bookAt: file.createdAt, verified: check.verified, returns: (mark?.returns ?? []).map((r) => ({ ...r, pos: 0 })) }, now);
      ctx.touch(...TABLE_NAMES);

      let reapplied = 0;
      let clashes: Judged[] = [];
      let changes: Awaited<ReturnType<typeof applyJudged>> = [];
      if (pending !== null && !isEmpty(pending)) {
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        const judgement = await judge(ctx.tx, ws, pending);
        const ready = judgement.items.filter((i) => i.state === 'ready');
        clashes = judgement.items.filter((i) => i.state === 'conflict' || i.state === 'blocked');
        changes = await applyJudged(ctx, ws, judgement, ready);
        const asked = await applyQuestions(ctx, workspaceId, pending.questions);
        reapplied = ready.length + asked;
      }
      const params = { name: check.name, transactions: check.transactions, bookAt: file.createdAt, basePos: head.pos, baseHash: head.hash };
      // Lo que se vuelve a poner es del libro y va en su historial. Abrirlo es cosa de este equipo: si fuera en el del
      // libro, la copia ya no acabaría donde acaba el del cliente.
      await ctx.audit.record(ctx.tx, {
        ...(reapplied > 0
          ? { workspaceId, action: 'edit', entityType: 'review', entityId: null, message: 'audit.review.reapply', params: { ...params, count: reapplied }, changes }
          : { workspaceId: null, action: 'workspace_import', entityType: 'workspace', entityId: workspaceId, message: check.status === 'new' ? 'audit.review.open' : 'audit.review.renew', params, changes: [] }),
        accountId: null,
        batchId: null,
      });
      return { reapplied, clashes: clashes.map(proposalOf) };
    });
    await copy?.settle();
    return { ...check, ...m.value, copy: copy?.copy ?? null };
  }

  // ── Devolver ──

  async function requireMark(tx: SqlExecutor, workspaceId: Id): Promise<CopyMark> {
    await requireWorkspace(tx, workspaceId);
    const mark = await readMark(tx, workspaceId);
    if (mark === null) throw new DomainError('book_is_yours', { workspaceId });
    return mark;
  }

  /** Último cierre que hizo el contador en su copia. */
  async function closedInCopy(tx: SqlExecutor, workspaceId: Id, base: ChainPoint): Promise<IsoDate | null> {
    const row = await tx.get<{ d: IsoDate | null }>(
      `SELECT MAX(p.through_date) AS d FROM period_closings p WHERE p.workspace_id = :ws AND p.reopened_at IS NULL AND p.id IN (
         SELECT a.entity_id FROM audit_chain c JOIN audit_log a ON a.id = c.action_id WHERE c.scope = :ws AND c.pos > :base AND a.action = 'close')`,
      { ws: workspaceId, base: base.pos },
    );
    return row?.d ?? null;
  }

  async function parseText(input: BackupInput, password: BackupKey | undefined): Promise<unknown> {
    if ((typeof input === 'string' ? input.length : input.size) > MAX_REVIEW_CHARS) throw new DomainError('review_invalid', { reason: 'size' });
    const parse = (t: string): unknown => {
      try {
        return JSON.parse(t);
      } catch {
        throw new DomainError('review_invalid', { reason: 'json' });
      }
    };
    const raw = parse(typeof input === 'string' ? input : await input.text());
    if (!isEncryptedEnvelope(raw)) return raw;
    if (password === undefined || password === '') throw new DomainError('password_required');
    return parse(await decryptText(password, raw));
  }

  /** La devolución frente al libro de este equipo. */
  async function locate(tx: SqlExecutor, file: ReviewFile): Promise<{ name: string; appliedAt: Timestamp | null }> {
    const ws = await tx.get<{ name: string }>('SELECT name FROM workspaces WHERE id = ?', [file.workspaceId]);
    if (ws === undefined) throw new DomainError('review_other_book');
    if ((await readMark(tx, file.workspaceId)) !== null) throw new DomainError('review_not_yours');
    const link = await tx.get<{ hash: string }>('SELECT hash FROM audit_chain WHERE scope = ? AND pos = ?', [file.workspaceId, file.base.pos]);
    if (link?.hash !== file.base.hash) throw new DomainError('review_other_book');
    const applied = await tx.get<{ at: string }>("SELECT at FROM audit_log WHERE workspace_id = ? AND action = 'review_apply' AND entity_id = ?", [file.workspaceId, file.id]);
    return { name: ws.name, appliedAt: applied?.at ?? null };
  }

  return {
    async kindOf(input, opts = {}) {
      const locked = opts.password === undefined || opts.password === '';
      // Un ZIP de Cuadra, suelto o cifrado por bloques, solo puede ser un libro: una devolución es siempre un texto.
      const envelope = await envelopeOf(input);
      if (envelope === 'zip') return typeof input !== 'string' && (await isBookZip(input)) ? 'backup' : 'unknown';
      if (envelope === 'sealed') return locked ? 'locked' : 'backup';
      const text = typeof input === 'string' ? input : await input.text();
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return 'unknown';
      }
      if (isEncryptedEnvelope(raw)) {
        if (locked) return 'locked';
        raw = await parseText(text, opts.password);
      }
      if (isReview(raw)) return 'review';
      return typeof raw === 'object' && raw !== null && (raw as { format?: unknown }).format === 'cuadra-backup' ? 'backup' : 'unknown';
    },

    checkBook: async (input, opts = {}) => (await examine(input, opts)).check,
    openBook,

    async copyOf(workspaceId) {
      const mark = await readMark(deps.driver, workspaceId);
      return mark === null ? null : publicCopy(deps.driver, workspaceId, mark);
    },
    async copies() {
      const rows = await deps.driver.all<{ scope_id: Id; value: string }>(
        `SELECT s.scope_id, s.value FROM settings s JOIN workspaces w ON w.id = s.scope_id WHERE s.key = ? ORDER BY w.sort_order, w.id`, [COPY_KEY]);
      const out: BookCopy[] = [];
      for (const r of rows) out.push(await publicCopy(deps.driver, r.scope_id, markOf(r.value)!));
      return out;
    },

    async draft(workspaceId) {
      return readTx(deps, async (tx) => {
        const mark = await requireMark(tx, workspaceId);
        const ws = await loadWorkspaceContext(tx, workspaceId);
        const found = await collectChanges(tx, ws, mark.base);
        return { copy: await publicCopy(tx, workspaceId, mark), proposals: found.proposals, questions: found.questions, left: found.left, closeThrough: await closedInCopy(tx, workspaceId, mark.base) };
      });
    },

    async export(workspaceId, input) {
      const from = input.from.trim();
      const { file, pos } = await readTx(deps, async (tx) => {
        const mark = await requireMark(tx, workspaceId);
        const { ops, options: used, taxes, questions } = await collectChanges(tx, await loadWorkspaceContext(tx, workspaceId), mark.base);
        const closeThrough = input.closeThrough === undefined ? await closedInCopy(tx, workspaceId, mark.base) : input.closeThrough;
        if (ops.length === 0 && questions.length === 0 && closeThrough === null) throw new DomainError('review_empty');
        if (ops.length > MAX_OPS || questions.length > MAX_QUESTIONS) throw new DomainError('review_invalid', { reason: 'ops' });
        const head = await chainHead(tx, workspaceId);
        const raw: ReviewFile = {
          format: REVIEW_FORMAT, formatVersion: versionFor(ops), id: deps.ids.next(), workspaceId, base: mark.base, createdAt: deps.clock.now().toISOString(),
          period: input.period, from, ops, options: used, ...(taxes.length === 0 ? {} : { taxes }), questions, closeThrough,
        };
        return { file: raw, pos: head?.pos ?? mark.base.pos };
      });
      const json = JSON.stringify(file);
      const encrypted = input.password !== undefined && input.password !== '';
      const text = encrypted ? JSON.stringify(await encryptText(input.password!, json, options.encryption ?? {})) : json;
      // Se vuelve a abrir antes de darla por buena, como un respaldo.
      if (JSON.stringify(parseReview(await parseText(text, input.password))) !== JSON.stringify(parseReview(file))) throw new DomainError('review_invalid', { reason: 'verify' });
      await mutate(deps, workspaceId, 'reviews.export', async (ctx) => {
        const mark = await requireMark(ctx.tx, workspaceId);
        await writeMark(ctx.tx, workspaceId, { ...mark, returns: [...mark.returns, { id: file.id, at: file.createdAt, count: file.ops.length + file.questions.length, pos }] }, file.createdAt);
        ctx.touch('settings');
      });
      return { file, text, encrypted, suggestedName: `cuadra-revision-${input.period}.cuadra.json` };
    },

    async read(input, opts = {}) {
      const file = parseReview(await parseText(input, opts.password));
      return readTx(deps, async (tx) => {
        const { name, appliedAt } = await locate(tx, file);
        const ws = await loadWorkspaceContext(tx, file.workspaceId);
        const { items } = await judge(tx, ws, file);
        const known = new Set(
          (await tx.all<{ id: Id }>('SELECT q.id FROM json_each(?) j CROSS JOIN questions q ON q.id = j.value', [JSON.stringify(file.questions.map((q) => q.id))])).map((r) => r.id),
        );
        return { file, workspaceName: name, appliedAt, proposals: items.map(proposalOf), questions: file.questions.filter((q) => !known.has(q.id) && q.closedAt === null) };
      });
    },

    async apply(input, decisions = {}) {
      const file = parseReview(input);
      return mutate(deps, file.workspaceId, 'reviews.apply', async (ctx) => {
        const { appliedAt } = await locate(ctx.tx, file);
        if (appliedAt !== null) throw new DomainError('review_applied', { at: appliedAt });
        const ws = await loadWorkspaceContext(ctx.tx, file.workspaceId);
        const judgement = await judge(ctx.tx, ws, file);
        const reject = new Set(decisions.reject ?? []);
        const take = new Set(decisions.take ?? []);
        const chosen = judgement.items.filter((i) => (i.state === 'ready' ? !reject.has(i.index) : i.state === 'conflict' && take.has(i.index)));
        const changes = await applyJudged(ctx, ws, judgement, chosen);
        const questions = await applyQuestions(ctx, file.workspaceId, file.questions);
        const count = (state: Judged['state']) => judgement.items.filter((i) => i.state === state).length;
        const outcome: ReviewOutcome = {
          applied: chosen.length,
          rejected: judgement.items.filter((i) => i.state === 'ready' && reject.has(i.index)).length,
          clashes: judgement.items.filter((i) => i.state === 'conflict' && !take.has(i.index)).length,
          blocked: count('blocked'),
          questions,
        };
        // La base no deja repetir esta acción con el mismo archivo (audit_review_once).
        await ctx.audit.record(ctx.tx, {
          workspaceId: file.workspaceId, action: 'review_apply', entityType: 'review', entityId: file.id, accountId: null, batchId: null,
          message: 'audit.review.apply', params: { from: file.from, period: file.period, sentAt: file.createdAt, ...outcome }, changes,
        });
        return outcome;
      });
    },
  };
}
