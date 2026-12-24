// Conexiones con otras IA (ARCHITECTURE.md 3.20): qué programa de fuera puede leer, de qué espacios, y qué se llevó.
// Cada una tiene su clave. Aquí solo queda su huella: la clave se enseña una vez, al conectar.
//
// Persistencia: settings con scope_id = '' y claves `sys.connections*`. Son del aparato: no viajan en un respaldo ni los
// toca una restauración. Quitar una la deja apuntada con su fecha: así su programa recibe «se quitó» y no «no existe».
//
// Apuntar lo que sale no emite un ChangeEvent: no cambia el libro, y volver a pedir todas las consultas por cada pregunta
// de fuera sería caro. Quien lo enseña se suscribe aquí.
import { DomainError } from '../errors';
import { sha256Hex } from '../sha256';
import type { SqlExecutor } from '../ports';
import type { Id, Timestamp } from '../types';
import { mutate, type CoreDeps } from '../uow';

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
}
/** Algo que salió. Nada de lo que decía: qué se pidió, de qué espacio y cuántas filas. */
export interface Outgoing {
  at: Timestamp;
  tool: string;
  space: Id | null;
  rows: number;
  face: Face;
}

export interface ConnectionsService {
  /** Las que valen, de la más nueva a la más vieja; con `removed`, también las quitadas. */
  list(opts?: { removed?: boolean }): Promise<Connection[]>;
  get(id: Id): Promise<Connection>;
  /** Lo último que salió por ella, lo más nuevo primero. Como mucho `MAX_OUTGOING`. */
  outgoing(id: Id): Promise<Outgoing[]>;
  /** Da la clave UNA vez: después solo queda su huella. */
  add(input: { program: string; name: string; spaces: readonly Id[]; grant?: Grant }): Promise<{ connection: Connection; key: string }>;
  setSpaces(id: Id, spaces: readonly Id[]): Promise<void>;
  /** Corta en el acto: la siguiente llamada con esa clave ya no pasa. */
  remove(id: Id): Promise<void>;
  /** De quién es una clave. null: de nadie. `refs`: por dónde iban sus referencias. */
  resolve(key: string): Promise<{ connection: Connection; refs: RefCounters } | null>;
  /** Llamó, aunque no se llevara nada. */
  contact(id: Id, client: string | null): Promise<void>;
  /**
   * Apunta lo que está a punto de salir. Va antes de contestar: si no se puede apuntar, no sale. `false`: entre medias se
   * quitó la conexión o alguno de los espacios de los que habla (`spaces`), y tampoco sale.
   */
  record(id: Id, out: Omit<Outgoing, 'at'>, how: { spaces: readonly Id[]; refs: RefCounters; client: string | null }): Promise<boolean>;
  subscribe(listener: () => void): () => void;
}
/** Hasta qué número llegó cada referencia (`mov` → 12): al volver a abrir la app no se reparten otra vez. */
export type RefCounters = Readonly<Record<string, number>>;

export const MAX_OUTGOING = 300;
const MAX_NAME = 60;
const MAX_CLIENT = 80;
const LIST_KEY = 'sys.connections';
const outKey = (id: Id) => `sys.connections.out.${id}`;
/** Contactos sin nada que apuntar: como mucho uno por minuto llega a la base. */
const CONTACT_MS = 60_000;

interface Stored extends Connection {
  keyHash: string;
  refs: Record<string, number>;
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
const counters = (v: unknown): Record<string, number> => (isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, n]) => [k, count(n)])) : {});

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
    refs: counters(raw['refs']),
  };
}

const publicOf = ({ keyHash: _hash, refs: _refs, ...connection }: Stored): Connection => connection;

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
const readOut = async (ex: SqlExecutor, id: Id): Promise<Outgoing[]> => {
  const raw = await readJson(ex, outKey(id));
  return Array.isArray(raw) ? (raw as Outgoing[]) : [];
};

const cleanLine = (text: string, max: number): string => [...text.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()].slice(0, max).join('');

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

  const write = async (tx: SqlExecutor, key: string, value: unknown): Promise<void> => {
    await tx.run(
      "INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', ?, ?, ?) ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      [key, JSON.stringify(value), now().toISOString()],
    );
  };

  type Note = { message: 'connections.audit.added' | 'connections.audit.spaces' | 'connections.audit.removed'; name: string; changes?: { path: string; old: unknown; new: unknown }[] };
  /** Cambia la lista entera de una vez. `fn` devuelve qué queda en el historial del aparato; null si no cambió nada. */
  async function change(reason: string, fn: (list: Stored[], tx: SqlExecutor) => Promise<Note | null>): Promise<void> {
    await mutate(deps, null, reason, async (ctx) => {
      const list = await readList(ctx.tx);
      const note = await fn(list, ctx.tx);
      if (note === null) return;
      await write(ctx.tx, LIST_KEY, list);
      await ctx.audit.record(ctx.tx, {
        workspaceId: null, action: 'config', entityType: 'settings', entityId: null, accountId: null, batchId: null,
        message: note.message, params: { name: note.name }, changes: note.changes ?? [],
      });
    });
    publish();
  }

  async function checkSpaces(tx: SqlExecutor, spaces: readonly Id[]): Promise<Id[]> {
    const ids = [...new Set(spaces)];
    if (ids.length === 0) throw new DomainError('invalid_setting', { key: 'spaces' });
    for (const id of ids) {
      if ((await tx.get('SELECT 1 FROM workspaces WHERE id = ?', [id])) === undefined) throw new DomainError('not_found', { entity: 'workspace', id });
    }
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
    async get(id) {
      const found = (await readList(deps.driver)).find((c) => c.id === id);
      if (found === undefined) throw new DomainError('not_found', { entity: 'connection', id });
      return publicOf(found);
    },
    outgoing: (id) => readOut(deps.driver, id),

    async add({ program, name, spaces, grant = 'read' }) {
      const clean = cleanLine(name, MAX_NAME);
      if (clean === '') throw new DomainError('name_required');
      const key = newKey();
      let connection: Connection | null = null;
      await change('connections.add', async (list, tx) => {
        const stored: Stored = {
          id: deps.ids.next(), program, name: clean, grant, spaces: await checkSpaces(tx, spaces), createdAt: now().toISOString(),
          seenAt: null, client: null, removedAt: null, total: { calls: 0, rows: 0 }, keyHash: sha256Hex(key), refs: {},
        };
        list.push(stored);
        connection = publicOf(stored);
        return { message: 'connections.audit.added', name: clean };
      });
      return { connection: connection!, key };
    },
    setSpaces: (id, spaces) =>
      change('connections.spaces', async (list, tx) => {
        const c = active(list, id);
        const next = await checkSpaces(tx, spaces);
        const old = c.spaces;
        if (next.length === old.length && next.every((s) => old.includes(s))) return null;
        c.spaces = next;
        return { message: 'connections.audit.spaces', name: c.name, changes: [{ path: 'connection:spaces', old, new: next }] };
      }),
    remove: (id) =>
      change('connections.remove', async (list) => {
        const c = active(list, id);
        c.removedAt = now().toISOString();
        return { message: 'connections.audit.removed', name: c.name };
      }),

    async resolve(key) {
      if (!KEY_SHAPE.test(key)) return null;
      const hash = sha256Hex(key);
      const found = (await readList(deps.driver)).find((c) => c.keyHash === hash);
      return found === undefined ? null : { connection: publicOf(found), refs: found.refs };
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
    async record(id, out, { spaces, refs, client }) {
      const done = await mutate(deps, null, 'connections.record', async ({ tx }) => {
        const list = await readList(tx);
        const c = list.find((x) => x.id === id && x.removedAt === null);
        if (c === undefined || !spaces.every((s) => c.spaces.includes(s))) return false;
        touchSeen(c, client);
        c.total = { calls: c.total.calls + 1, rows: c.total.rows + out.rows };
        for (const [prefix, n] of Object.entries(refs)) c.refs[prefix] = Math.max(c.refs[prefix] ?? 0, n);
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
