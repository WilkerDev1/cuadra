// Lo que una IA dejó esperando en una tarjeta (ARCHITECTURE.md 3.22). Aceptar repite las mismas llamadas y compara con lo
// que se está viendo: si algo cambió, no guarda y enseña lo nuevo; aceptar dos veces no duplica. Guardar, descartar y
// caducar no escriben historial: hasta que se acepta no ha pasado nada en el libro.
//
// Aquí se apunta también lo que entró solo (`entered`): con eso se reconoce la misma llamada repetida y se cuentan los
// topes por hora. Se borra al mes.
import { usualLimit, type Why } from '../agent/decide';
import { runPlan, type Plan } from '../agent/plan';
import type { Also, BalanceChange, Compose, Composition, WrittenMovement } from '../compose';
import { addDays } from '../dates';
import { DomainError, isDomainError } from '../errors';
import type { Services } from '../index';
import type { SqlExecutor } from '../ports';
import type { Actor, AuditEntry, Id, Minor, Timestamp, Warning } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import { undoneGroups } from './audit';

export type AgentProposalStatus = 'pending' | 'accepted' | 'discarded' | 'expired' | 'entered';

/** Lo que salió al ensayar: es lo que dibuja la tarjeta. Los ids nuevos que lleva no existen hasta que se acepta. */
export interface AgentProposalPreview {
  /** Dos con el mismo `content` enseñan lo mismo. */
  content: string;
  entries: AuditEntry[];
  balances: BalanceChange[];
  warnings: Warning[];
  movements: WrittenMovement[];
  /** Lo que no se supo y quedó marcado, y lo que se rellenó por costumbre, ya en palabras. */
  unsure: string[];
  notes: string[];
}
export const previewOf = (c: Composition<unknown>, unsure: readonly string[] = [], notes: readonly string[] = []): AgentProposalPreview => ({
  content: c.content, entries: c.entries, balances: c.balances, warnings: c.warnings, movements: c.movements, unsure: [...unsure], notes: [...notes],
});

export interface AgentProposal {
  id: Id;
  workspaceId: Id;
  /** null: el asistente de dentro. */
  connectionId: Id | null;
  actor: Actor;
  tool: string;
  status: AgentProposalStatus;
  /** Por qué no entró solo. */
  why: Why[];
  preview: AgentProposalPreview;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  decidedAt: Timestamp | null;
  /** Lo que comparte en el historial, si entró: es lo que se deshace entero. */
  group: Id | null;
}

export interface AgentEntered extends AgentProposal {
  undone: boolean;
}

export type AgentProposalReview =
  /** `changed`: las que ya no salen como cuando se propusieron. `print` es lo que se le pasa a `accept`. */
  | { status: 'ready'; print: string; preview: AgentProposalPreview; changed: Id[] }
  /** El libro cambió y esa ya no se puede hacer. */
  | { status: 'broken'; id: Id; error: DomainError }
  /** Ya está así en el libro (la persona lo hizo a mano): no queda nada que aceptar, solo descartar. */
  | { status: 'nothing' }
  /** Alguna ya no está esperando. */
  | { status: 'gone' };
export type AgentProposalAccept =
  | { status: 'accepted'; group: Id; entries: AuditEntry[]; balances: BalanceChange[] }
  /** No se guardó nada: algo cambió desde que se vio. Lo nuevo, para volver a preguntar. */
  | { status: 'changed'; print: string; preview: AgentProposalPreview }
  | { status: 'already'; group: Id | null }
  | { status: 'broken'; id: Id; error: DomainError }
  | { status: 'nothing' }
  | { status: 'gone' };

export interface NewAgentProposal {
  workspaceId: Id;
  connectionId: Id | null;
  actor: Actor;
  tool: string;
  request: string;
  plan: Plan;
  preview: AgentProposalPreview;
  why: readonly Why[];
  status: 'pending' | 'entered';
  group: Id | null;
  reply: string;
  changes: number;
  voids: number;
}

export interface AgentProposalsService {
  /** Las que esperan, de la más nueva a la más vieja. */
  list(workspaceId: Id, opts?: { connectionId?: Id }): Promise<AgentProposal[]>;
  get(id: Id): Promise<AgentProposal>;
  /** Se ensayan ahora, para enseñarlas antes de aceptar. Varias, de una misma conexión y libro, como una sola. */
  review(ids: readonly Id[]): Promise<AgentProposalReview>;
  /** `print`: el de `review`, lo que la persona está viendo. */
  accept(ids: readonly Id[], print: string): Promise<AgentProposalAccept>;
  discard(ids: readonly Id[]): Promise<void>;
  /** Vuelven a esperar las que se descartaron, si no han caducado: es el «Deshacer» de descartar. */
  restore(ids: readonly Id[]): Promise<void>;
  /** Lo que entró solo después de `since` y sigue en pie o ya se deshizo (`undone`), de lo más nuevo a lo más viejo. */
  entered(workspaceId: Id, opts?: { since?: Timestamp | null }): Promise<AgentEntered[]>;
  // ── Para quien escribe por una IA (core/agent/write.ts) ──
  save(input: NewAgentProposal): Promise<Id>;
  /** Para apuntar lo que entra solo en la misma transacción que lo guarda: `also` de compose. */
  recording(input: Omit<NewAgentProposal, 'group'>): { id: Id; also: Also };
  setReply(id: Id, reply: string): Promise<void>;
  /** La misma llamada en los últimos diez minutos. `undone`: entró y después se deshizo. */
  recent(connectionId: Id | null, request: string): Promise<{ id: Id; status: AgentProposalStatus; reply: string; undone: boolean } | null>;
  /** Lo que entró solo en la última hora por esa conexión. */
  spent(connectionId: Id | null): Promise<{ changes: number; voids: number }>;
  /** El tope por movimiento que sale de lo normal de ese libro en el último año. null: aún no hay con qué saberlo. */
  usualLimit(workspaceId: Id): Promise<Minor | null>;
}

export const RETRY_MINUTES = 10;
export const PENDING_DAYS = 7;
const KEEP_DAYS = 30;
const MINUTE = 60_000;

type Row = {
  id: Id;
  workspace_id: Id;
  connection_id: Id | null;
  actor: string;
  tool: string;
  plan: string;
  preview: string;
  reasons: string;
  status: 'pending' | 'accepted' | 'discarded' | 'entered';
  group_id: Id | null;
  reply: string;
  created_at: Timestamp;
  expires_at: Timestamp;
  decided_at: Timestamp | null;
};

/** Se llama dentro de la transacción de quien guarda: lo que entra y su apunte, juntos. */
export async function insertProposal(tx: SqlExecutor, id: Id, input: NewAgentProposal, now: Date): Promise<void> {
  await tx.run('DELETE FROM agent_proposals WHERE created_at < ?', [new Date(now.getTime() - KEEP_DAYS * 24 * 60 * MINUTE).toISOString()]);
  await tx.run(
    `INSERT INTO agent_proposals (id, workspace_id, connection_id, actor, tool, request, plan, preview, reasons, status, group_id, reply, changes, voids, created_at, expires_at, decided_at)
     VALUES (:id, :workspaceId, :connectionId, :actor, :tool, :request, :plan, :preview, :reasons, :status, :group, :reply, :changes, :voids, :created, :expires, :decided)`,
    {
      id, workspaceId: input.workspaceId, connectionId: input.connectionId, actor: JSON.stringify(input.actor), tool: input.tool, request: input.request,
      plan: JSON.stringify(input.plan), preview: JSON.stringify(input.preview), reasons: JSON.stringify(input.why), status: input.status, group: input.group, reply: input.reply,
      changes: input.changes, voids: input.voids, created: now.toISOString(), expires: new Date(now.getTime() + PENDING_DAYS * 24 * 60 * MINUTE).toISOString(),
      decided: input.status === 'entered' ? now.toISOString() : null,
    },
  );
}

/** Lo que se iba a aceptar no escribe nada. */
class Nothing extends Error {}

/** Las que esperan en un libro, para Pendientes. */
export const waitingProposals = (tx: SqlExecutor, workspaceId: Id, now: Date): Promise<Array<{ id: Id; connectionId: Id | null; actor: string; tool: string; createdAt: Timestamp }>> =>
  tx.all(
    `SELECT id, connection_id AS connectionId, actor, tool, created_at AS createdAt FROM agent_proposals
     WHERE workspace_id = ? AND status = 'pending' AND expires_at > ? ORDER BY created_at DESC, id DESC`,
    [workspaceId, now.toISOString()],
  );

export function createAgentProposalsService(deps: CoreDeps, compose: Compose<Services>): AgentProposalsService {
  const now = () => deps.clock.now();
  const read = <T>(json: string): T => JSON.parse(json) as T;
  const toProposal = (r: Row): AgentProposal => ({
    id: r.id, workspaceId: r.workspace_id, connectionId: r.connection_id, actor: read<Actor>(r.actor), tool: r.tool,
    status: r.status === 'pending' && r.expires_at <= now().toISOString() ? 'expired' : r.status,
    why: read<Why[]>(r.reasons), preview: read<AgentProposalPreview>(r.preview), createdAt: r.created_at, expiresAt: r.expires_at, decidedAt: r.decided_at, group: r.group_id,
  });

  /** En el orden en que se propusieron, que es en el que se repiten. */
  const rowsOf = (ids: readonly Id[]): Promise<Row[]> =>
    readTx(deps, (tx) => tx.all<Row>('SELECT * FROM agent_proposals WHERE id IN (SELECT value FROM json_each(?)) ORDER BY created_at, id', [JSON.stringify(ids)]));
  const waiting = (r: Row): boolean => r.status === 'pending' && r.expires_at > now().toISOString();

  /** Las filas que se pueden ver o aceptar juntas, o null si alguna ya no. */
  async function together(ids: readonly Id[]): Promise<{ rows: Row[]; first: Row } | null> {
    const rows = await rowsOf(ids);
    const first = rows[0];
    if (first === undefined || rows.length !== new Set(ids).size || !rows.every(waiting)) return null;
    if (rows.some((r) => r.workspace_id !== first.workspace_id || r.connection_id !== first.connection_id)) throw new DomainError('workspace_mismatch', {});
    return { rows, first };
  }

  /** Repite los planes; `at.id` dice cuál estaba en marcha si uno ya no se puede. */
  const replay = (rows: readonly Row[], at: { id: Id }) => async (cuadra: Parameters<typeof runPlan>[0]) => {
    for (const r of rows) {
      at.id = r.id;
      await runPlan(cuadra, r.workspace_id, read<Plan>(r.plan));
    }
  };
  async function rehearse(rows: readonly Row[]): Promise<{ done: Composition<void> } | { broken: { id: Id; error: DomainError } }> {
    const at = { id: rows[0]!.id };
    try {
      const done = await compose(read<Actor>(rows[0]!.actor), replay(rows, at), { workspaceId: rows[0]!.workspace_id, mode: 'rehearse' });
      return { done: done as Composition<void> };
    } catch (error) {
      if (isDomainError(error)) return { broken: { id: at.id, error } };
      throw error;
    }
  }
  const words = (rows: readonly Row[]) => {
    const previews = rows.map((r) => read<AgentProposalPreview>(r.preview));
    return { previews, unsure: previews.flatMap((p) => p.unsure), notes: previews.flatMap((p) => p.notes) };
  };

  return {
    async list(workspaceId, { connectionId } = {}) {
      const rows = await readTx(deps, (tx) =>
        tx.all<Row>("SELECT * FROM agent_proposals WHERE workspace_id = ? AND status = 'pending' AND expires_at > ? ORDER BY created_at DESC, id DESC", [workspaceId, now().toISOString()]),
      );
      return rows.filter((r) => connectionId === undefined || r.connection_id === connectionId).map(toProposal);
    },
    async get(id) {
      const row = (await rowsOf([id]))[0];
      if (row === undefined) throw new DomainError('not_found', { entity: 'proposal', id });
      return toProposal(row);
    },
    async review(ids) {
      const found = await together(ids);
      if (found === null) return { status: 'gone' };
      const stored = words(found.rows);
      // Cada una por separado dice si ya no sale como se propuso; todas juntas, lo que se va a aceptar.
      const changed: Id[] = [];
      for (const [i, r] of found.rows.entries()) {
        const alone = await rehearse([r]);
        if ('broken' in alone) return { status: 'broken', ...alone.broken };
        if (alone.done.content !== stored.previews[i]!.content) changed.push(r.id);
      }
      const all = await rehearse(found.rows);
      if ('broken' in all) return { status: 'broken', ...all.broken };
      if (all.done.entries.length === 0) return { status: 'nothing' };
      return { status: 'ready', print: all.done.print, preview: previewOf(all.done, stored.unsure, stored.notes), changed };
    },
    async accept(ids, print) {
      const found = await together(ids);
      if (found === null) {
        const rows = await rowsOf(ids);
        return rows.length === new Set(ids).size && rows.every((r) => r.status === 'accepted') ? { status: 'already', group: rows[0]?.group_id ?? null } : { status: 'gone' };
      }
      const { rows, first } = found;
      const at = { id: first.id };
      try {
        const out = await compose(read<Actor>(first.actor), replay(rows, at), {
          workspaceId: first.workspace_id,
          mode: 'commit',
          expect: print,
          also: async (tx, { group, entries }) => {
            // Aceptada sin escribir nada diría «anotado» de algo que no hizo ella, con un grupo que no se puede deshacer.
            if (entries.length === 0) throw new Nothing();
            // Si entre medias se aceptó o se descartó, no entra nada.
            for (const r of rows) {
              const done = await tx.run("UPDATE agent_proposals SET status = 'accepted', group_id = ?, decided_at = ? WHERE id = ? AND status = 'pending'", [group, now().toISOString(), r.id]);
              if (done.changes !== 1) throw new DomainError('not_found', { entity: 'proposal', id: r.id });
            }
            return ['agent_proposals'];
          },
        });
        if (out.status === 'already') return { status: 'already', group: out.group };
        if (out.status === 'changed') {
          if (out.entries.length === 0) return { status: 'nothing' };
          const stored = words(rows);
          return { status: 'changed', print: out.print, preview: previewOf(out, stored.unsure, stored.notes) };
        }
        return { status: 'accepted', group: out.group, entries: out.entries, balances: out.balances };
      } catch (error) {
        if (error instanceof Nothing) return { status: 'nothing' };
        if (!isDomainError(error)) throw error;
        if (error.code === 'not_found' && error.details?.['entity'] === 'proposal') return { status: 'gone' };
        return { status: 'broken', id: at.id, error };
      }
    },
    async discard(ids) {
      const rows = await rowsOf(ids);
      for (const workspaceId of new Set(rows.map((r) => r.workspace_id))) {
        await mutate(deps, workspaceId, 'proposals.discard', async (ctx) => {
          await ctx.tx.run("UPDATE agent_proposals SET status = 'discarded', decided_at = ? WHERE workspace_id = ? AND status = 'pending' AND id IN (SELECT value FROM json_each(?))", [now().toISOString(), workspaceId, JSON.stringify(ids)]);
          ctx.touch('agent_proposals');
        });
      }
    },
    async restore(ids) {
      const rows = (await rowsOf(ids)).filter((r) => r.status === 'discarded');
      for (const workspaceId of new Set(rows.map((r) => r.workspace_id))) {
        await mutate(deps, workspaceId, 'proposals.restore', async (ctx) => {
          await ctx.tx.run("UPDATE agent_proposals SET status = 'pending', decided_at = NULL WHERE workspace_id = ? AND status = 'discarded' AND id IN (SELECT value FROM json_each(?))", [workspaceId, JSON.stringify(ids)]);
          ctx.touch('agent_proposals');
        });
      }
    },
    async entered(workspaceId, { since = null } = {}) {
      return readTx(deps, async (tx) => {
        const rows = await tx.all<Row>("SELECT * FROM agent_proposals WHERE workspace_id = ? AND status = 'entered' AND created_at > ? ORDER BY created_at DESC, id DESC", [workspaceId, since ?? '']);
        const undone = await undoneGroups(tx, workspaceId, rows.flatMap((r) => r.group_id ?? []));
        return rows.map((r) => ({ ...toProposal(r), undone: r.group_id !== null && undone.has(r.group_id) }));
      });
    },

    async save(input) {
      const id = deps.ids.next();
      await mutate(deps, input.workspaceId, 'proposals.save', async (ctx) => {
        await insertProposal(ctx.tx, id, input, now());
        ctx.touch('agent_proposals');
      });
      return id;
    },
    recording(input) {
      const id = deps.ids.next();
      return {
        id,
        also: async (tx, { group }) => {
          await insertProposal(tx, id, { ...input, group }, now());
          return ['agent_proposals'];
        },
      };
    },
    async setReply(id, reply) {
      const row = await deps.driver.get<{ workspace_id: Id }>('SELECT workspace_id FROM agent_proposals WHERE id = ?', [id]);
      if (row === undefined) return;
      await mutate(deps, row.workspace_id, 'proposals.reply', async (ctx) => {
        await ctx.tx.run('UPDATE agent_proposals SET reply = ? WHERE id = ?', [reply, id]);
        ctx.touch('agent_proposals');
      });
    },
    async recent(connectionId, request) {
      return readTx(deps, async (tx) => {
        const row = await tx.get<Row>('SELECT * FROM agent_proposals WHERE connection_id IS ? AND request = ? AND created_at > ? ORDER BY created_at DESC, id DESC LIMIT 1', [
          connectionId, request, new Date(now().getTime() - RETRY_MINUTES * MINUTE).toISOString(),
        ]);
        if (row === undefined) return null;
        const undone = row.group_id !== null && (await undoneGroups(tx, row.workspace_id, [row.group_id])).size > 0;
        return { id: row.id, status: toProposal(row).status, reply: row.reply, undone };
      });
    },
    async spent(connectionId) {
      const row = await readTx(deps, (tx) =>
        tx.get<{ changes: number; voids: number }>("SELECT COALESCE(SUM(changes), 0) AS changes, COALESCE(SUM(voids), 0) AS voids FROM agent_proposals WHERE connection_id IS ? AND status = 'entered' AND created_at > ?", [
          connectionId, new Date(now().getTime() - 60 * MINUTE).toISOString(),
        ]),
      );
      return { changes: Number(row?.changes ?? 0), voids: Number(row?.voids ?? 0) };
    },
    async usualLimit(workspaceId) {
      const rows = await readTx(deps, (tx) =>
        tx.all<{ amount_minor: number }>(
          "SELECT amount_minor FROM transactions WHERE workspace_id = ? AND status = 'active' AND kind <> 'opening' AND date >= ?",
          [workspaceId, addDays(deps.clock.today(), -365)],
        ),
      );
      return usualLimit(rows.map((r) => Number(r.amount_minor)));
    },
  };
}
