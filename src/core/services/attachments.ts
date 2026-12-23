// Fotos y PDF de un movimiento (ARCHITECTURE.md 3.13).
//
// - El contenido se guarda una sola vez por huella SHA-256 (attachment_blobs); `attachments` dice de quién es. Listar
//   no lee las fotos: el contenido se pide de una en una con read().
// - Quitar no borra: se oculta y se puede recuperar. El historial guarda la huella, así que la verificación nota un
//   archivo cambiado, ocultado por fuera o que falta (integrity/verify.ts).
// - Lo que se adjunta a una parte de una compra dividida es del recibo: queda en la primera y se ve desde todas. En una
//   transferencia, desde los dos lados.
// - No tocan cifras: se puede añadir el recibo que faltaba a un movimiento de un periodo cerrado. Quitarlo, no.
import {
  attachmentCopy,
  attachmentName,
  MAX_ATTACHMENT_BYTES,
  MAX_MOVEMENT_ATTACHMENTS,
  MAX_MOVEMENT_BYTES,
  sniffMime,
  type AttachmentMime,
} from '../attachments';
import { DomainError } from '../errors';
import { assertOpenDates, closedThrough } from '../integrity/period';
import type { SqlExecutor } from '../ports';
import { sha256Hex } from '../sha256';
import { insertSql, recordValues, selectColumns, type AttachmentRecord } from '../sql/rows';
import type { Id, IsoDate, Mutation, Timestamp } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import { kinSql } from './receipts';
import { requireWorkspace } from './workspaces';

export interface Attachment {
  id: Id;
  workspaceId: Id;
  /** El movimiento que lo guarda: en una compra dividida, el primero. */
  transactionId: Id;
  name: string;
  mime: AttachmentMime;
  sizeBytes: number;
  /** En píxeles; null en PDF o si no se sabe. */
  width: number | null;
  height: number | null;
  sha256: string;
  createdAt: Timestamp;
  /** Quitado: ya no se enseña, pero sigue guardado. */
  removedAt: Timestamp | null;
}

/** Un archivo ya preparado (en la app, por preparePhoto). El tipo se saca del contenido. */
export interface NewAttachment {
  name: string;
  bytes: Uint8Array;
  width?: number | null;
  height?: number | null;
}

export interface AttachmentUsage {
  files: number;
  sizeBytes: number;
  /** Los quitados siguen ocupando. */
  removedFiles: number;
  removedBytes: number;
  /** Lo que de verdad ocupan juntos: la misma foto en dos movimientos se guarda una vez. */
  storedBytes: number;
}

export interface AttachmentsService {
  /**
   * Adjunta uno o varios en una sola acción. Lo que ese movimiento ya tenía no se repite, y si estaba quitado, vuelve.
   * Devuelve lo que queda adjunto por cada archivo, en el mismo orden.
   */
  add(transactionId: Id, files: readonly NewAttachment[]): Promise<Mutation<Attachment[]>>;
  /** Del más viejo al más nuevo, sin leer el contenido. */
  list(transactionId: Id, opts?: { includeRemoved?: boolean }): Promise<Attachment[]>;
  read(id: Id): Promise<{ attachment: Attachment; bytes: Uint8Array }>;
  remove(id: Id): Promise<Mutation<Attachment>>;
  restore(id: Id): Promise<Mutation<Attachment>>;
  /** Cuántos tiene cada movimiento, para el clip de un listado. Los que no tienen no salen. */
  counts(transactionIds: readonly Id[]): Promise<Map<Id, number>>;
  /** Espacio usado por un espacio, o por todos si no se dice cuál. */
  usage(workspaceId?: Id): Promise<AttachmentUsage>;
}

const toAttachment = (r: AttachmentRecord): Attachment => ({
  id: r.id,
  workspaceId: r.workspace_id,
  transactionId: r.transaction_id,
  name: r.name,
  mime: r.mime as AttachmentMime,
  sizeBytes: Number(r.size),
  width: r.width === null ? null : Number(r.width),
  height: r.height === null ? null : Number(r.height),
  sha256: r.sha256,
  createdAt: r.created_at,
  removedAt: r.removed_at,
});

const MB = 1024 * 1024;

const pixels = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null);

type Prepared = { name: string; bytes: Uint8Array; mime: AttachmentMime; sha256: string; width: number | null; height: number | null };

function prepare(file: NewAttachment): Prepared {
  const details = { name: file.name, bytes: file.bytes.length };
  if (file.bytes.length === 0) throw new DomainError('attachment_type', { ...details, reason: 'empty' });
  const mime = sniffMime(file.bytes);
  if (mime === 'image/heic') throw new DomainError('attachment_type', { ...details, reason: 'heic' });
  if (mime === null) throw new DomainError('attachment_type', details);
  if (file.bytes.length > MAX_ATTACHMENT_BYTES) {
    throw new DomainError('attachment_too_large', { ...details, reason: 'file', maxMb: MAX_ATTACHMENT_BYTES / MB });
  }
  return { name: attachmentName(file.name, mime), bytes: file.bytes, mime, sha256: sha256Hex(file.bytes), width: pixels(file.width), height: pixels(file.height) };
}

type Holder = { id: string; workspace_id: string; seq: number; date: IsoDate; status: string; description: string; account_id: string };

/** El movimiento que guarda los adjuntos: la cabeza del recibo, la salida de la transferencia o él mismo. */
async function holderOf(tx: SqlExecutor, transactionId: Id): Promise<Holder> {
  const row = await tx.get<Holder>(
    `SELECT id, workspace_id, seq, date, status, description, account_id FROM transactions WHERE id IN (${kinSql(':id')})
     ORDER BY kind = 'transfer' AND direction = 'in', seq LIMIT 1`,
    { id: transactionId },
  );
  if (!row) throw new DomainError('not_found', { entity: 'transaction', id: transactionId });
  return row;
}

/** Sin los quitados va por índice (attachments_tx); con ellos recorre las fichas, que son pocas y cortas. */
const ofKin = (tx: SqlExecutor, transactionId: Id, includeRemoved: boolean): Promise<AttachmentRecord[]> =>
  tx.all<AttachmentRecord>(
    `SELECT ${selectColumns('attachments', 'a')} FROM attachments a WHERE a.transaction_id IN (${kinSql(':id')})
       ${includeRemoved ? '' : 'AND a.removed_at IS NULL'} ORDER BY a.created_at, a.id`,
    { id: transactionId },
  );

async function requireRow(tx: Pick<SqlExecutor, 'get'>, id: Id): Promise<AttachmentRecord> {
  const row = await tx.get<AttachmentRecord>(`SELECT ${selectColumns('attachments')} FROM attachments WHERE id = ?`, [id]);
  if (!row) throw new DomainError('not_found', { entity: 'attachment', id });
  return row;
}

async function assertWorkspaceOpen(tx: SqlExecutor, workspaceId: Id): Promise<void> {
  if ((await requireWorkspace(tx, workspaceId)).archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
}

/** Cabe en el movimiento, contando solo lo que se ve. */
function assertRoom(current: readonly AttachmentRecord[], added: readonly AttachmentRecord[]): void {
  const all = [...current, ...added];
  if (all.length > MAX_MOVEMENT_ATTACHMENTS) throw new DomainError('attachment_too_large', { reason: 'count', max: MAX_MOVEMENT_ATTACHMENTS });
  const bytes = all.reduce((sum, r) => sum + Number(r.size), 0);
  if (bytes > MAX_MOVEMENT_BYTES) throw new DomainError('attachment_too_large', { reason: 'movement', maxMb: MAX_MOVEMENT_BYTES / MB, bytes });
}

const entryOf = (holder: Holder, action: 'attach' | 'detach', message: string) =>
  ({ workspaceId: holder.workspace_id, action, entityType: 'transaction', entityId: holder.id, accountId: holder.account_id, batchId: null, message }) as const;

/** Disco lleno (13) o el navegador que se niega a crecer (10, error de escritura). */
const isFull = (e: unknown): boolean => {
  const code = (e as { resultCode?: unknown }).resultCode;
  return typeof code === 'number' && ((code & 0xff) === 13 || (code & 0xff) === 10);
};

export function createAttachmentsService(deps: CoreDeps): AttachmentsService {
  /** Oculta o recupera. Si ya estaba así, no escribe nada. */
  async function setRemoved(id: Id, removed: boolean): Promise<Mutation<Attachment>> {
    const { workspace_id: workspaceId } = await requireRow(deps.driver, id);
    return mutate(deps, workspaceId, removed ? 'attachments.remove' : 'attachments.restore', async (ctx) => {
      const before = await requireRow(ctx.tx, id);
      if ((before.removed_at !== null) === removed) return toAttachment(before);
      await assertWorkspaceOpen(ctx.tx, workspaceId);
      const holder = await holderOf(ctx.tx, before.transaction_id);
      if (removed) assertOpenDates(await closedThrough(ctx.tx, workspaceId), [holder.date], { id: holder.id });
      else assertRoom(await ofKin(ctx.tx, holder.id, false), [before]);
      const after = { ...before, removed_at: removed ? ctx.clock.now().toISOString() : null };
      await ctx.tx.run('UPDATE attachments SET removed_at = ? WHERE id = ?', [after.removed_at, id]);
      await ctx.audit.record(ctx.tx, {
        ...entryOf(holder, removed ? 'detach' : 'attach', removed ? 'audit.attachment.remove' : 'audit.attachment.restore'),
        params: { seq: holder.seq, name: before.name, description: holder.description },
        changes: [{ entityId: holder.id, path: `attachment:${id}`, old: attachmentCopy(before), new: attachmentCopy(after) }],
      });
      ctx.touch('attachments');
      return toAttachment(after);
    });
  }

  return {
    async add(transactionId, files) {
      const prepared = files.map(prepare);
      const found = await deps.driver.get<{ ws: string }>('SELECT workspace_id AS ws FROM transactions WHERE id = ?', [transactionId]);
      if (!found) throw new DomainError('not_found', { entity: 'transaction', id: transactionId });
      const workspaceId = found.ws;
      try {
        return await mutate(deps, workspaceId, 'attachments.add', async (ctx) => {
          await assertWorkspaceOpen(ctx.tx, workspaceId);
          const holder = await holderOf(ctx.tx, transactionId);
          if (holder.status === 'voided') throw new DomainError('already_voided', { id: holder.id });
          const had = await ofKin(ctx.tx, transactionId, true);
          const known = new Map(had.map((r) => [r.sha256, r]));
          const now = ctx.clock.now().toISOString();
          const born: AttachmentRecord[] = [];
          const back = new Set<AttachmentRecord>();
          for (const p of prepared) {
            const same = known.get(p.sha256);
            if (same === undefined) {
              const record = {
                id: ctx.ids.next(), workspace_id: workspaceId, transaction_id: holder.id, sha256: p.sha256, name: p.name, mime: p.mime,
                size: p.bytes.length, width: p.width, height: p.height, removed_at: null, created_at: now,
              };
              born.push(record);
              known.set(p.sha256, record);
            } else if (same.removed_at !== null) back.add(same);
          }
          const added = [...born, ...back];
          const value = prepared.map((p) => toAttachment({ ...known.get(p.sha256)!, removed_at: null }));
          if (added.length === 0) return value;
          assertRoom(had.filter((r) => r.removed_at === null), added);

          // La misma foto en otro movimiento: su contenido ya está y no vuelve a viajar.
          const stored = await ctx.tx.all<{ sha256: string }>(
            'SELECT sha256 FROM attachment_blobs WHERE sha256 IN (SELECT value FROM json_each(?))', [JSON.stringify(born.map((r) => r.sha256))]);
          const missing = new Set(born.map((r) => r.sha256));
          for (const { sha256 } of stored) missing.delete(sha256);
          for (const p of prepared) {
            if (missing.delete(p.sha256)) await ctx.tx.run(insertSql('attachment_blobs'), recordValues('attachment_blobs', { sha256: p.sha256, bytes: p.bytes }));
          }
          if (born.length > 0) await ctx.tx.runMany(insertSql('attachments'), born.map((r) => recordValues('attachments', r)));
          if (back.size > 0) await ctx.tx.runMany('UPDATE attachments SET removed_at = NULL WHERE id = ?', [...back].map((r) => [r.id]));
          await ctx.audit.record(ctx.tx, {
            ...entryOf(holder, 'attach', 'audit.attachment.add'),
            params: { seq: holder.seq, count: added.length, name: added[0]!.name, description: holder.description },
            changes: added.map((r) => ({
              entityId: holder.id,
              path: `attachment:${r.id}`,
              old: r.removed_at === null ? null : attachmentCopy(r),
              new: attachmentCopy({ ...r, removed_at: null }),
            })),
          });
          ctx.touch('attachments');
          return value;
        });
      } catch (error) {
        if (isFull(error)) throw new DomainError('attachment_too_large', { reason: 'storage' });
        throw error;
      }
    },

    async list(transactionId, opts = {}) {
      return readTx(deps, async (tx) => {
        await holderOf(tx, transactionId);
        return (await ofKin(tx, transactionId, opts.includeRemoved === true)).map(toAttachment);
      });
    },

    async read(id) {
      const row = await deps.driver.get<AttachmentRecord & { bytes: Uint8Array }>(
        `SELECT ${selectColumns('attachments', 'a')}, b.bytes FROM attachments a JOIN attachment_blobs b ON b.sha256 = a.sha256 WHERE a.id = ?`,
        [id],
      );
      if (!row) throw new DomainError('not_found', { entity: 'attachment', id });
      return { attachment: toAttachment(row), bytes: row.bytes };
    },

    remove: (id) => setRemoved(id, true),
    restore: (id) => setRemoved(id, false),

    async counts(transactionIds) {
      const rows = await deps.driver.all<{ id: string; n: number }>(
        `SELECT t.id, (SELECT COUNT(*) FROM attachments a WHERE a.removed_at IS NULL AND a.transaction_id IN (${kinSql('t.id')})) AS n
         FROM transactions t WHERE t.id IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(transactionIds)],
      );
      return new Map(rows.filter((r) => r.n > 0).map((r) => [r.id, Number(r.n)]));
    },

    async usage(workspaceId) {
      const row = await deps.driver.get<{ files: number; bytes: number; gone: number; gone_bytes: number; stored: number }>(
        `WITH mine AS (SELECT sha256, size, removed_at FROM attachments WHERE :ws IS NULL OR workspace_id = :ws)
         SELECT COUNT(*) FILTER (WHERE removed_at IS NULL) AS files, COALESCE(SUM(size) FILTER (WHERE removed_at IS NULL), 0) AS bytes,
           COUNT(*) FILTER (WHERE removed_at IS NOT NULL) AS gone, COALESCE(SUM(size) FILTER (WHERE removed_at IS NOT NULL), 0) AS gone_bytes,
           (SELECT COALESCE(SUM(size), 0) FROM (SELECT size FROM mine GROUP BY sha256)) AS stored FROM mine`,
        { ws: workspaceId ?? null },
      );
      return {
        files: Number(row?.files ?? 0), sizeBytes: Number(row?.bytes ?? 0), removedFiles: Number(row?.gone ?? 0),
        removedBytes: Number(row?.gone_bytes ?? 0), storedBytes: Number(row?.stored ?? 0),
      };
    },
  };
}
