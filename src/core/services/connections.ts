// Conexiones con otras IA (ARCHITECTURE.md 3.21): qué programa de fuera puede leer, de qué espacios, y qué se llevó.
// Cada una tiene su clave. Aquí solo queda su huella: la clave se enseña una vez, al conectar.
//
// Persistencia: settings con scope_id = '' y claves `sys.connections*`. Son del aparato: no viajan en un respaldo ni los
// toca una restauración. Quitar una la deja apuntada con su fecha: así su programa recibe «se quitó» y no «no existe».
//
// Apuntar lo que sale no emite un ChangeEvent: no cambia el libro, y volver a pedir todas las consultas por cada pregunta
// de fuera sería caro. Quien lo enseña se suscribe aquí.
import { DomainError } from '../errors';
import { sha256Hex } from '../sha256';
import { cleanText } from '../text';
import type { SqlExecutor } from '../ports';
import type { Id, Timestamp } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';

/** Lo que puede hacer una conexión. Los niveles que escriben se suman aquí y en `GRANT_RISKS` (agent/gateway.ts). */
export const GRANTS = ['read'] as const;
export type Grant = (typeof GRANTS)[number];
/** Por dónde llega: el protocolo de los programas de IA o el comando de la terminal. */
export const FACES = ['mcp', 'cli'] as const;
export type Face = (typeof FACES)[number];

export interface Connection {
  id: Id;
  /** Qué programa es, para su icono y su archivo: `claude`, `terminal`, `other`. */
  program: string;
  name: string;
  grant: Grant;
  spaces: readonly Id[];
  createdAt: Timestamp;
  /** La última vez que llamó con su clave. null: todavía no. */
  seenAt: Timestamp | null;
  /** Quién dijo ser al llamar: «claude-code 2.1». Lo escribe él: es un dato, no una prueba. */
  client: string | null;
  removedAt: Timestamp | null;
  /** Todo lo que se ha llevado, también lo que ya no cabe en la lista. */
  total: { calls: number; rows: number };
  /** Cuadra puso su entrada (o la clave de la terminal) donde va: hay algo que reabrir y que quitar. Si no, son líneas que pega la persona. */
  written: boolean;
}
/** Algo que salió. Nada de lo que decía: qué se pidió, de qué espacio y cuántas filas. */
export interface Outgoing {
  at: Timestamp;
  tool: string;
  space: Id | null;
  /** Cuántas filas, o fichas, se llevó. 0: solo cifras sueltas, o nada. */
  rows: number;
  face: Face;
  /** No se pudo dar lo que pidió: salió el porqué, que puede nombrar cosas del libro. */
  failed?: true;
}

export interface ConnectionsService {
  /** Las que valen, de la más nueva a la más vieja; con `removed`, también las quitadas. */
  list(opts?: { removed?: boolean }): Promise<Connection[]>;
  /** Lo último que salió por ella, lo más nuevo primero. Como mucho `MAX_OUTGOING`. */
  outgoing(id: Id): Promise<Outgoing[]>;
  /** Da la clave UNA vez: después solo queda su huella. */
  add(input: { program: string; name: string; spaces: readonly Id[]; grant?: Grant }): Promise<{ connection: Connection; key: string }>;
  setSpaces(id: Id, spaces: readonly Id[]): Promise<void>;
  /** Corta en el acto: la siguiente llamada con esa clave ya no pasa. */
  remove(id: Id): Promise<void>;
  /** Cuadra la dejó puesta en el programa o en la terminal. */
  markWritten(id: Id): Promise<void>;
  /** Una clave nueva para quien no llegó a pegar la suya: la anterior deja de valer. */
  renewKey(id: Id): Promise<string>;
  /** De quién es una clave, también si ya se quitó. null: de nadie. */
  resolve(key: string): Promise<Connection | null>;
  /** Llamó, aunque no se llevara nada. */
  contact(id: Id, client: string | null): Promise<void>;
  /**
   * Apunta lo que está a punto de salir. Va antes de contestar: si no se puede apuntar, no sale. `false`: entre medias se
   * quitó la conexión o alguno de los espacios de los que habla (`spaces`), y tampoco sale.
   */
  record(id: Id, out: Omit<Outgoing, 'at'>, how: { spaces: readonly Id[]; client: string | null }): Promise<boolean>;
  subscribe(listener: () => void): () => void;
}

export const MAX_OUTGOING = 300;
const MAX_NAME = 60;
const MAX_CLIENT = 80;
const LIST_KEY = 'sys.connections';
const outKey = (id: Id) => `sys.connections.out.${id}`;
/** Contactos sin nada que apuntar: como mucho uno por minuto llega a la base. */
const CONTACT_MS = 60_000;

interface Stored extends Connection {
  keyHash: string;
}

const KEY_SHAPE = /^cuadra_[A-Za-z0-9_-]{43}$/;
/** 256 bits al azar: con eso basta una huella simple, no hay nada que adivinar probando. */
function newKey(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const base64 = btoa(String.fromCharCode(...bytes));
  return `cuadra_${base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const count = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);
const textOr = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Lo que no se entiende no cuenta como conexión: en la duda, no pasa nadie. */
function readStored(raw: unknown): Stored | null {
  if (!isObj(raw)) return null;
  const { id, program, name, grant, keyHash, createdAt } = raw;
  if (typeof id !== 'string' || typeof program !== 'string' || typeof name !== 'string' || typeof keyHash !== 'string' || typeof createdAt !== 'string') return null;
  const known = GRANTS.find((g) => g === grant);
  if (known === undefined) return null;
  const total = isObj(raw['total']) ? raw['total'] : {};
  return {
    id, program, name, grant: known, keyHash, createdAt,
    spaces: strings(raw['spaces']),
    seenAt: textOr(raw['seenAt']),
    client: textOr(raw['client']),
    removedAt: textOr(raw['removedAt']),
    total: { calls: count(total['calls']), rows: count(total['rows']) },
    written: raw['written'] === true,
  };
}

const publicOf = ({ keyHash: _hash, ...connection }: Stored): Connection => connection;

const UPSERT =
  "INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', ?, ?, ?) ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at";
/** Lo que se apunta en cada llamada de un programa: no despierta todo lo que lee ajustes, y su pantalla se entera por `subscribe`. */
const UPSERT_QUIET = `${UPSERT} /* avisa connections.subscribe */`;

async function readJson(ex: SqlExecutor, key: string): Promise<unknown> {
  const row = await ex.get<{ value: string }>("SELECT value FROM settings WHERE scope_id = '' AND key = ?", [key]);
  if (row === undefined) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}
const readList = async (ex: SqlExecutor): Promise<Stored[]> => {
  const raw = await readJson(ex, LIST_KEY);
  return Array.isArray(raw) ? raw.flatMap((r) => readStored(r) ?? []) : [];
};
/**
 * Quita de las conexiones los espacios que ya no existen. Lo llama quien borra libros (eliminar para siempre, restaurar un
 * respaldo), en su misma transacción: si un día vuelve uno con el mismo id, hay que darlo otra vez.
 */
export async function dropGoneSpaces(tx: SqlExecutor, at: Timestamp): Promise<void> {
  const list = await readList(tx);
  if (list.length === 0) return;
  const here = new Set((await tx.all<{ id: Id }>('SELECT id FROM workspaces')).map((w) => w.id));
  let changed = false;
  for (const c of list) {
    const left = c.spaces.filter((id) => here.has(id));
    if (left.length === c.spaces.length) continue;
    c.spaces = left;
    changed = true;
  }
  if (changed) await tx.run(UPSERT, [LIST_KEY, JSON.stringify(list), at]);
}
const readOut = async (ex: SqlExecutor, id: Id): Promise<Outgoing[]> => {
  const raw = await readJson(ex, outKey(id));
  return Array.isArray(raw) ? (raw as Outgoing[]) : [];
};

const cleanLine = (text: string, max: number): string => [...cleanText(text)].slice(0, max).join('').trim();

export function createConnectionsService(deps: CoreDeps): ConnectionsService {
  const listeners = new Set<() => void>();
  const contacts = new Map<Id, { at: number; client: string | null }>();
  const now = () => deps.clock.now();

  function publish(): void {
    for (const l of [...listeners]) {
      try {
        l();
      } catch {
        // Un suscriptor roto no rompe a los demás.
      }
    }
  }

  const write = async (tx: SqlExecutor, key: string, value: unknown, sql = UPSERT_QUIET): Promise<void> => {
    await tx.run(sql, [key, JSON.stringify(value), now().toISOString()]);
  };

  type Note = {
    message: 'connections.audit.added' | 'connections.audit.spaces' | 'connections.audit.removed' | 'connections.audit.granted' | 'connections.audit.revoked' | 'connections.audit.renewed';
    name: string;
    changes?: { path: string; old: unknown; new: unknown }[];
  };
  /**
   * Cambia la lista entera de una vez. `fn` devuelve qué queda en el historial; null si no cambió nada. Con `space` la
   * entrada va en el historial de ese libro, que es el que se ve; sin él, en el del aparato.
   */
  async function change(reason: string, space: Id | null, fn: (list: Stored[], tx: SqlExecutor) => Promise<Note | null>): Promise<void> {
    await mutate(deps, space, reason, async (ctx) => {
      const list = await readList(ctx.tx);
      const note = await fn(list, ctx.tx);
      if (note === null) return;
      await write(ctx.tx, LIST_KEY, list, UPSERT);
      ctx.touch('settings');
      await ctx.audit.record(ctx.tx, {
        workspaceId: space, action: 'config', entityType: 'settings', entityId: null, accountId: null, batchId: null,
        message: note.message, params: { name: note.name }, changes: note.changes ?? [],
      });
    });
    publish();
  }

  const exists = async (tx: SqlExecutor, space: Id): Promise<boolean> => (await tx.get('SELECT 1 FROM workspaces WHERE id = ?', [space])) !== undefined;

  // Un espacio por guardado (I-10): el permiso y su entrada en el historial de ese libro, en la misma transacción.
  const give = (id: Id, space: Id): Promise<void> =>
    change('connections.grant', space, async (list, tx) => {
      const c = active(list, id);
      if (c.spaces.includes(space) || !(await exists(tx, space))) return null;
      c.spaces = [...c.spaces, space];
      return { message: 'connections.audit.granted', name: c.name };
    });
  /** De una conexión quitada no se vacía la lista: su ficha sigue diciendo qué leía. */
  const take = (id: Id, space: Id): Promise<void> =>
    change('connections.revoke', space, async (list, tx) => {
      const c = list.find((x) => x.id === id);
      if (c === undefined || !c.spaces.includes(space) || !(await exists(tx, space))) return null;
      if (c.removedAt === null) c.spaces = c.spaces.filter((s) => s !== space);
      return { message: 'connections.audit.revoked', name: c.name };
    });

  async function remove(id: Id): Promise<void> {
    let had: Id[] = [];
    // Primero se corta, de una vez; después se anota en el historial de cada libro.
    await change('connections.remove', null, async (list) => {
      const c = active(list, id);
      c.removedAt = now().toISOString();
      had = [...c.spaces];
      return { message: 'connections.audit.removed', name: c.name };
    });
    for (const space of had) await take(id, space);
  }

  /**
   * Los que quedan dados. Uno que ya tenía y no existe se cae solo: no impide cambiar los demás. Uno nuevo tiene que existir
   * y, con `fresh` (al conectar), no estar archivado: esos no se ofrecen, así que nadie lo vio marcado.
   */
  async function checkSpaces(tx: SqlExecutor, spaces: readonly Id[], { had = [], fresh = false }: { had?: readonly Id[]; fresh?: boolean } = {}): Promise<Id[]> {
    const ids: Id[] = [];
    for (const id of new Set(spaces)) {
      const row = await tx.get<{ archived_at: string | null }>('SELECT archived_at FROM workspaces WHERE id = ?', [id]);
      if (row === undefined) {
        if (had.includes(id)) continue;
        throw new DomainError('not_found', { entity: 'workspace', id });
      }
      if (fresh && row.archived_at !== null) throw new DomainError('workspace_archived', { id });
      ids.push(id);
    }
    if (ids.length === 0) throw new DomainError('invalid_setting', { key: 'spaces' });
    return ids;
  }
  const active = (list: Stored[], id: Id): Stored => {
    const found = list.find((c) => c.id === id && c.removedAt === null);
    if (found === undefined) throw new DomainError('not_found', { entity: 'connection', id });
    return found;
  };
  const touchSeen = (c: Stored, client: string | null): void => {
    c.seenAt = now().toISOString();
    if (client !== null) c.client = cleanLine(client, MAX_CLIENT) || c.client;
  };

  return {
    async list({ removed = false } = {}) {
      return (await readList(deps.driver)).filter((c) => removed || c.removedAt === null).reverse().map(publicOf);
    },
    outgoing: (id) => readOut(deps.driver, id),

    async add({ program, name, spaces, grant = 'read' }) {
      const clean = cleanLine(name, MAX_NAME);
      if (clean === '') throw new DomainError('name_required');
      const key = newKey();
      const stored: Stored = {
        id: deps.ids.next(), program, name: clean, grant, spaces: [], createdAt: now().toISOString(),
        seenAt: null, client: null, removedAt: null, total: { calls: 0, rows: 0 }, written: false, keyHash: sha256Hex(key),
      };
      let ids: Id[] = [];
      await change('connections.add', null, async (list, tx) => {
        ids = await checkSpaces(tx, spaces, { fresh: true });
        list.push({ ...stored });
        return { message: 'connections.audit.added', name: clean };
      });
      try {
        for (const space of ids) await give(stored.id, space);
      } catch (error) {
        // A medias no se queda: la clave aún no la tiene nadie.
        await remove(stored.id);
        throw error;
      }
      return { connection: publicOf({ ...stored, spaces: ids }), key };
    },
    async setSpaces(id, spaces) {
      const { old, next } = await readTx(deps, async (tx) => {
        const c = active(await readList(tx), id);
        return { old: c.spaces, next: await checkSpaces(tx, spaces, { had: c.spaces }) };
      });
      if (next.length === old.length && next.every((s) => old.includes(s))) return;
      // Primero se quita: si algo se corta a medias, se lee de menos y no de más.
      for (const space of old) if (!next.includes(space)) await take(id, space);
      for (const space of next) if (!old.includes(space)) await give(id, space);
      await change('connections.spaces', null, async (list, tx) => {
        const c = active(list, id);
        const here: Id[] = [];
        for (const space of c.spaces) if (await exists(tx, space)) here.push(space);
        c.spaces = here;
        return { message: 'connections.audit.spaces', name: c.name, changes: [{ path: 'connection:spaces', old, new: next }] };
      });
    },
    remove,
    async markWritten(id) {
      await mutate(deps, null, 'connections.written', async ({ tx }) => {
        const list = await readList(tx);
        active(list, id).written = true;
        await write(tx, LIST_KEY, list);
      });
      publish();
    },
    async renewKey(id) {
      const key = newKey();
      await change('connections.renew', null, async (list) => {
        const c = active(list, id);
        // La de antes deja de valer, y con ella lo que se supiera de quien la usaba.
        Object.assign(c, { keyHash: sha256Hex(key), written: false, seenAt: null, client: null });
        return { message: 'connections.audit.renewed', name: c.name };
      });
      return key;
    },

    async resolve(key) {
      if (!KEY_SHAPE.test(key)) return null;
      const hash = sha256Hex(key);
      const found = (await readList(deps.driver)).find((c) => c.keyHash === hash);
      return found === undefined ? null : publicOf(found);
    },
    async contact(id, client) {
      const at = now().getTime();
      const last = contacts.get(id);
      if (last !== undefined && at - last.at < CONTACT_MS && last.client === client) return;
      contacts.set(id, { at, client });
      const seen = await mutate(deps, null, 'connections.contact', async ({ tx }) => {
        const list = await readList(tx);
        const c = list.find((x) => x.id === id && x.removedAt === null);
        if (c === undefined) return false;
        touchSeen(c, client);
        await write(tx, LIST_KEY, list);
        return true;
      });
      if (seen.value) publish();
    },
    async record(id, out, { spaces, client }) {
      const done = await mutate(deps, null, 'connections.record', async ({ tx }) => {
        const list = await readList(tx);
        const c = list.find((x) => x.id === id && x.removedAt === null);
        if (c === undefined || !spaces.every((s) => c.spaces.includes(s))) return false;
        touchSeen(c, client);
        c.total = { calls: c.total.calls + 1, rows: c.total.rows + out.rows };
        await write(tx, LIST_KEY, list);
        await write(tx, outKey(id), [{ at: c.seenAt, ...out }, ...(await readOut(tx, id))].slice(0, MAX_OUTGOING));
        return true;
      });
      if (done.value) publish();
      return done.value;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
