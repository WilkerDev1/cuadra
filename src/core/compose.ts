// Varias operaciones como una sola: o entran todas o ninguna. Y ensayarlas: hacerlas de verdad en una transacción que se
// deshace, para enseñar lo que pasaría sin una segunda versión de cada regla que pueda decir otra cosa.
//
// `fn` recibe los servicios de siempre sobre un driver atado a esa transacción, donde cada `transaction` es un
// SAVEPOINT. El `cuadra` de fuera no sirve ahí dentro: esperaría el cerrojo que tiene `compose`. El tipo no deja pasarlo,
// y si se cuela por un cierre y `fn` lo espera, el vigilante corta y lo que esperaba turno no se hace. Lo que se pida
// por fuera sin esperarlo no se distingue de lo que anota la persona a la vez, y se guarda: por eso las herramientas
// solo pueden recibir el de dentro (architecture.test.ts).
//
// Solo entra lo que se puede enseñar: cada paso deja su acción en el historial, y todo se espera antes de volver.
//
// Al aceptar se repite todo y se compara con la huella del ensayo, que no lleva lo que cambia siempre: ids y horas. Si
// algo salió distinto no se guarda, y se devuelve lo que saldría ahora.
import { writeMeta } from './author';
import { DomainError } from './errors';
import type { ChangeEvent, EventBus, TableName } from './events';
import { chainHead } from './integrity/seal';
import { Mutex } from './mutex';
import type { Clock, IdGen, SqlDriver, SqlExecutor, SqlValue } from './ports';
import { accountMoney } from './services/balances';
import { createAuditWriter, withChanges } from './services/audit';
import { loadDebts } from './services/debt-store';
import { sha256Hex } from './sha256';
import { selectColumns, type AuditLogRecord } from './sql/rows';
import type { Actor, AuditEntry, Id, IsoDate, Minor, Warning } from './types';
import { UowError, type CoreDeps } from './uow';

declare const BOUND: unique symbol;
/** Servicios atados a la transacción de `compose`. Los de fuera no llevan la marca y no se pueden pasar en su lugar. */
export type Bound<S> = S & { readonly [BOUND]: true };

export type ComposeOptions =
  | { workspaceId: Id; mode: 'rehearse' }
  /** `expect`: la huella (`print`) del ensayo que la persona vio. `null`: se guarda a la primera, sin haberlo enseñado y sin decir los saldos. */
  /** `join`: se suma a un grupo ya guardado, y se deshace con él. Para lo que llega tarde (el QR de la foto, leído al rato). */
  | { workspaceId: Id; mode: 'commit'; expect: string | null; join?: Id; also?: Also };

/**
 * Lo que se apunta en la misma transacción que lo guardado, y solo si se guarda: entran las dos cosas o ninguna. Devuelve
 * las tablas que toca. No deja historial propio: lo que hace no es del libro.
 */
export type Also = (tx: SqlExecutor, done: { group: Id; entries: readonly AuditEntry[] }) => Promise<readonly TableName[]>;

/** Una cuenta, deuda o apartado que se tocó. `null`: antes no existía. El de una cuenta es el de hoy, como en todas partes. */
export interface BalanceChange {
  type: 'account' | 'debt' | 'goal';
  id: Id;
  name: string;
  beforeMinor: Minor | null;
  afterMinor: Minor;
}

/** Qué salió distinto de lo que se enseñó. */
export type Difference =
  | { what: 'balance'; type: BalanceChange['type']; id: Id; name: string; shown: { beforeMinor: Minor | null; afterMinor: Minor } | null; now: { beforeMinor: Minor | null; afterMinor: Minor } | null }
  /** Una acción distinta, de más o de menos. `message`, el de su frase en el historial. */
  | { what: 'action'; message: string }
  | { what: 'movements' | 'warnings' };

export interface Composition<T> {
  /** Lo que devolvió `fn`. En un ensayo, los ids nuevos que lleve ya no existen. */
  value: T;
  group: Id;
  print: string;
  /** La huella sin lo que cambia de un ensayo a otro: dos ensayos con el mismo `content` enseñan lo mismo. */
  content: string;
  /** Lo que quedó en el historial, en orden: es lo que se enseña. */
  entries: AuditEntry[];
  balances: BalanceChange[];
  warnings: Warning[];
  /** Los movimientos tocados, como quedan, y lo que nació aquí. Es lo que mira quien decide si entra solo. */
  movements: WrittenMovement[];
  born: ReadonlySet<Id>;
  /** Los fijos tocados que quedan anotando solos. */
  automatic: ReadonlySet<Id>;
}
export interface WrittenMovement {
  id: Id;
  kind: string;
  status: string;
  amountMinor: Minor;
  transferGroupId: Id | null;
}
export type ComposeResult<T> =
  | (Composition<T> & { status: 'rehearsed' | 'committed' })
  /** No se guardó nada. Lo demás es el ensayo de ahora, con su huella, para volver a preguntar. */
  | (Composition<T> & { status: 'changed'; differences: Difference[] })
  /** Ya se había aceptado: no se repite. */
  | { status: 'already'; group: Id; entries: AuditEntry[] };

export type Compose<S> = <T>(actor: Actor | null, fn: (cuadra: Bound<S>) => Promise<T>, opts: ComposeOptions) => Promise<ComposeResult<T>>;

/** Lo que tarda como mucho `fn` sin tocar la base. Más es que espera algo que no va a llegar. */
const IDLE_MS = 5_000;

// ── Huella ───────────────────────────────────────────────────────────────────────────

const PRINT_VERSION = 1;
type PrintBalance = [key: string, name: string, before: Minor | null, after: Minor];
interface Print {
  v: number;
  group: Id;
  /** Dónde acababa el historial al ensayar: si el grupo ya se aceptó, está después. */
  pos: number;
  actions: Array<[message: string, hash: string]>;
  movements: string;
  warnings: string;
  balances: PrintBalance[];
}

function readPrint(text: string): Print {
  let p: Partial<Print> | null = null;
  try {
    p = JSON.parse(text) as Partial<Print> | null;
  } catch {
    // Se dice abajo.
  }
  if (p?.v !== PRINT_VERSION || typeof p.group !== 'string' || typeof p.pos !== 'number' || !Array.isArray(p.actions) || !Array.isArray(p.balances)) throw new UowError('la huella no es de un ensayo');
  return p as Print;
}

const ID = /[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const STAMP = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g;
const hash = (text: string) => sha256Hex(text).slice(0, 32);

/** Cambia cada id nacido aquí por su orden de aparición y cada hora de aquí por «@». */
function plainText(born: ReadonlySet<Id>, stamps: ReadonlySet<string>): (value: unknown) => string {
  const order = new Map<Id, string>();
  return (value) =>
    JSON.stringify(value)
      .replace(STAMP, (s) => (stamps.has(s) ? '@' : s))
      .replace(ID, (id) => {
        if (!born.has(id)) return id;
        if (!order.has(id)) order.set(id, `#${order.size + 1}`);
        return order.get(id)!;
      });
}

const contentOf = (p: Print): string => hash(JSON.stringify([p.actions, p.movements, p.warnings, p.balances]));

function compare(shown: Print, now: Print): Difference[] {
  const out: Difference[] = [];
  const was = new Map(shown.balances.map((b) => [b[0], b]));
  const is = new Map(now.balances.map((b) => [b[0], b]));
  for (const key of new Set([...was.keys(), ...is.keys()])) {
    const [a, b] = [was.get(key), is.get(key)];
    if (a !== undefined && b !== undefined && a[2] === b[2] && a[3] === b[3]) continue;
    const side = (x: PrintBalance | undefined) => (x === undefined ? null : { beforeMinor: x[2], afterMinor: x[3] });
    const [type, id] = key.split(':') as [BalanceChange['type'], Id];
    out.push({ what: 'balance', type, id, name: (b ?? a)![1], shown: side(a), now: side(b) });
  }
  for (let i = 0; i < Math.max(shown.actions.length, now.actions.length); i++) {
    const [a, b] = [shown.actions[i], now.actions[i]];
    if (a?.[0] !== b?.[0] || a?.[1] !== b?.[1]) out.push({ what: 'action', message: (b ?? a)![0] });
  }
  if (shown.movements !== now.movements) out.push({ what: 'movements' });
  if (shown.warnings !== now.warnings) out.push({ what: 'warnings' });
  return out;
}

// ── Lo que se tocó ───────────────────────────────────────────────────────────────────

const IN_IDS = 'IN (SELECT value FROM json_each(:ids))';

/** Cuentas, deudas y apartados detrás de unos ids de lo que sea. */
async function touchedBalances(tx: SqlExecutor, ids: readonly Id[]): Promise<Array<{ type: BalanceChange['type']; id: Id }>> {
  return tx.all<{ type: BalanceChange['type']; id: Id }>(
    `SELECT 'account' AS type, id FROM accounts WHERE id ${IN_IDS} UNION SELECT 'account', account_id FROM transactions WHERE id ${IN_IDS}
     UNION SELECT 'debt', id FROM debts WHERE id ${IN_IDS} UNION SELECT 'debt', debt_id FROM debt_entries WHERE id ${IN_IDS} OR transaction_id ${IN_IDS}
     UNION SELECT 'goal', id FROM goals WHERE id ${IN_IDS} UNION SELECT 'goal', goal_id FROM goal_moves WHERE id ${IN_IDS} ORDER BY 1, 2`,
    { ids: JSON.stringify(ids) },
  );
}

async function readBalances(tx: SqlExecutor, keys: ReadonlyArray<{ type: string; id: Id }>, today: IsoDate): Promise<Map<string, { name: string; minor: Minor }>> {
  const of = (type: string) => keys.filter((k) => k.type === type).map((k) => k.id);
  const [accounts, debts, goals] = [of('account'), of('debt'), of('goal')];
  const out = new Map<string, { name: string; minor: Minor }>();
  if (accounts.length > 0) {
    const money = await accountMoney(tx, accounts, today);
    for (const a of await tx.all<{ id: Id; name: string }>(`SELECT id, name FROM accounts WHERE id ${IN_IDS}`, { ids: JSON.stringify(accounts) })) {
      out.set(`account:${a.id}`, { name: a.name, minor: money.get(a.id)!.balanceMinor });
    }
  }
  if (debts.length > 0) for (const d of await loadDebts(tx, { ids: debts })) out.set(`debt:${d.id}`, { name: d.name, minor: d.balanceMinor });
  if (goals.length > 0) {
    const rows = await tx.all<{ id: Id; name: string; minor: number }>(
      `SELECT g.id, g.name, COALESCE((SELECT SUM(m.amount_minor) FROM goal_moves m WHERE m.goal_id = g.id), 0) AS minor FROM goals g WHERE g.id ${IN_IDS}`,
      { ids: JSON.stringify(goals) },
    );
    for (const g of rows) out.set(`goal:${g.id}`, { name: g.name, minor: Number(g.minor) });
  }
  return out;
}

/** Los movimientos tocados, enteros: una captura o una importación no los detalla en su historial. */
async function touchedMovements(tx: SqlExecutor, ids: readonly Id[]): Promise<Array<Record<string, SqlValue>>> {
  return tx.all(
    `SELECT ${selectColumns('transactions', 't')},
       (SELECT json_group_array(json_array(v.field_id, v.value_text, v.value_number, v.value_date, v.value_option_id, v.value_bool)) FROM (SELECT * FROM transaction_field_values WHERE transaction_id = t.id ORDER BY field_id) v) AS field_values,
       (SELECT json_group_array(json_array(x.tax_id, x.base_minor, x.amount_minor)) FROM (SELECT * FROM transaction_taxes WHERE transaction_id = t.id ORDER BY tax_id) x) AS taxes
     FROM transactions t WHERE t.id ${IN_IDS} ORDER BY t.account_id, t.seq`,
    { ids: JSON.stringify(ids) },
  );
}

// ── El driver atado ──────────────────────────────────────────────────────────────────

interface BoundDriver {
  driver: SqlDriver;
  /** Espera a lo que esté en marcha y no admite más. */
  close(): Promise<void>;
}

/** `tx` con forma de driver. Sus transacciones son SAVEPOINT y, como en un driver, van de una en una. */
function bindDriver(tx: SqlExecutor, info: SqlDriver['info'], onBusy: (busy: boolean) => void): BoundDriver {
  const queue = new Mutex();
  let closed: string | null = null;
  const serial = <T>(op: () => Promise<T>): Promise<T> => {
    onBusy(true);
    return queue
      .run(() => {
        if (closed !== null) throw new UowError(closed);
        return op();
      })
      .finally(() => onBusy(queue.pending > 0));
  };
  const refuse = (what: string) => () => Promise.reject(new UowError(`${what} no va dentro de compose`));
  const driver: SqlDriver = {
    info,
    all: (sql, params) => serial(() => tx.all(sql, params)),
    get: (sql, params) => serial(() => tx.get(sql, params)),
    run: (sql, params) => serial(() => tx.run(sql, params)),
    runMany: (sql, rows) => serial(() => tx.runMany(sql, rows)),
    ...(tx.runSeries ? { runSeries: (steps) => serial(() => tx.runSeries!(steps)) } : {}),
    transaction: (fn) =>
      serial(async () => {
        await tx.run('SAVEPOINT cuadra_step');
        try {
          const result = await fn(tx);
          await tx.run('RELEASE cuadra_step');
          return result;
        } catch (error) {
          try {
            await tx.run('ROLLBACK TO cuadra_step');
            await tx.run('RELEASE cuadra_step');
          } catch {
            // SQLite deshizo la transacción entera (disco lleno): lo que siguiera se guardaría suelto.
            closed = 'la transacción de compose se perdió';
          }
          throw error;
        }
      }),
    exec: refuse('exec'),
    exportBytes: refuse('exportBytes'),
    close: refuse('close'),
  };
  return {
    driver,
    close: () =>
      queue.run(() => {
        const lost = closed;
        closed = 'compose ya terminó';
        if (lost !== null) throw new UowError(lost);
      }),
  };
}

/** Corta si `fn` pasa demasiado sin tocar la base: tiene parado el libro entero. */
function watchIdle(ms: number, onStuck: () => void): { busy(on: boolean): void; race<T>(work: Promise<T>): Promise<T> } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let fail: (error: Error) => void;
  const idle = new Promise<never>((_, reject) => (fail = reject));
  const busy = (on: boolean) => {
    clearTimeout(timer);
    if (!on)
      timer = setTimeout(() => {
        onStuck();
        fail(new UowError('compose esperó algo que no llega: ¿se usó dentro el cuadra de fuera?'));
      }, ms);
  };
  return {
    busy,
    race: async (work) => {
      busy(false);
      try {
        return await Promise.race([work, idle]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Los servicios de dentro, contando las llamadas que aún no han vuelto. */
function counted<T>(value: T, count: (by: number) => void, owner?: unknown): T {
  if (typeof value === 'function') {
    return ((...args: unknown[]) => {
      const out: unknown = (value as (...a: unknown[]) => unknown).apply(owner, args);
      if (out instanceof Promise) {
        count(1);
        const done = () => count(-1);
        out.then(done, done);
      }
      return out;
    }) as T;
  }
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, counted(v, count, value)])) as T;
}

// ── compose ──────────────────────────────────────────────────────────────────────────

/** No es un fallo: es la manera de pedirle al driver que deshaga. */
class Undone extends Error {
  constructor(readonly result: unknown) {
    super('ensayo');
  }
}

export interface ComposeSetup {
  idleMs?: number;
  /** El grupo que se deshace: queda dicho en el historial. */
  undoes?: Id;
}

export function createCompose<S>(deps: CoreDeps, services: (core: CoreDeps) => S, setup: ComposeSetup = {}): Compose<S> {
  return async <T>(actor: Actor | null, fn: (cuadra: Bound<S>) => Promise<T>, opts: ComposeOptions): Promise<ComposeResult<T>> => {
    const { workspaceId } = opts;
    const shown = opts.mode === 'commit' && opts.expect !== null ? readPrint(opts.expect) : null;
    const group = shown?.group ?? (opts.mode === 'commit' ? opts.join : undefined) ?? deps.ids.next();
    const today = deps.clock.today();
    const events: ChangeEvent[] = [];
    const more = new Set<TableName>();

    /** Hace lo de `fn` dentro de `tx` y cuenta qué dejó. */
    async function play(tx: SqlExecutor) {
      const warnings: Warning[] = [];
      const born = new Set<Id>();
      const stamps = new Set<string>();
      let foreign = false;
      const clock: Clock = {
        ...(deps.clock.rules === undefined ? {} : { rules: deps.clock.rules }),
        today: () => deps.clock.today(),
        now: () => {
          const now = deps.clock.now();
          stamps.add(now.toISOString());
          return now;
        },
      };
      const ids: IdGen = {
        next: () => {
          const id = deps.ids.next();
          born.add(id);
          return id;
        },
      };
      const bus: EventBus = {
        size: 0,
        subscribe: () => () => undefined,
        emit: (e) => {
          if (e.workspaceId !== workspaceId) foreign = true;
          events.push({ ...e, action: e.action ?? null, facts: e.facts ?? [] });
        },
      };
      const watch = watchIdle(setup.idleMs ?? IDLE_MS, () => deps.onStuck?.());
      const bound = bindDriver(tx, deps.driver.info, watch.busy);
      const core: CoreDeps = {
        driver: bound.driver, clock, ids, events: bus, locale: deps.locale,
        audit: createAuditWriter({ clock, ids, meta: writeMeta({ actor, group, ...(setup.undoes === undefined ? {} : { undoes: setup.undoes }) }) }),
        onWarn: (w) => warnings.push(w),
        composing: setup.undoes === undefined,
      };
      let value: T;
      let pending = 0;
      try {
        value = await watch.race(fn(counted(services(core), (by) => (pending += by)) as Bound<S>));
        // Lo que sigue en marcha no saldría en lo que se enseña ni en la huella.
        if (pending > 0) throw new UowError('falta un await dentro de compose: algo seguía en marcha al terminar');
      } finally {
        await bound.close();
      }
      // Lo que se enseña es de un espacio: lo de otro, o de la instalación, pasaría sin verse.
      if (foreign) throw new DomainError('workspace_mismatch', { workspaceId });
      // Deshacer sí repone marcas que no llevan historial, como estaban.
      const silent = setup.undoes === undefined ? events.find((e) => e.action === null) : undefined;
      if (silent !== undefined) throw new UowError(`«${silent.reason}» no deja historial: no se puede enseñar ni deshacer, así que no va dentro de compose`);

      const order = events.flatMap((e) => e.action?.id ?? []);
      const entries = await entriesOf(tx, order);
      const ids_ = [...new Set([...born, ...entries.flatMap((e) => [...(e.entityId === null ? [] : [e.entityId]), ...e.changes.flatMap((c) => c.entityId ?? [])])])];
      const keys = await touchedBalances(tx, ids_);
      const after = await readBalances(tx, keys, today);
      const plain = plainText(born, stamps);
      const actions = entries.map((e): [string, string] => [e.message, hash(plain([e.action, e.entityType, e.entityId, e.accountId, e.batchId, e.message, e.params, e.changes]))]);
      const movements = await touchedMovements(tx, ids_);
      const automatic = new Set((await tx.all<{ id: Id }>(`SELECT id FROM schedules WHERE mode = 'auto' AND id ${IN_IDS}`, { ids: JSON.stringify(ids_) })).map((r) => r.id));
      const written = movements.map((m): WrittenMovement => ({
        id: m['id'] as Id, kind: m['kind'] as string, status: m['status'] as string, amountMinor: Number(m['amount_minor']), transferGroupId: m['transfer_group_id'] as Id | null,
      }));
      return {
        value, entries, warnings, keys, after, written, born, automatic,
        /** La clave de un saldo en la huella: lo recién creado, por su orden. */
        key: (k: { type: string; id: Id }) => JSON.parse(plain(`${k.type}:${k.id}`)) as string,
        print: { v: PRINT_VERSION, group, actions, movements: hash(plain(movements)), warnings: hash(plain(warnings)) },
      };
    }

    async function perform(tx: SqlExecutor): Promise<ComposeResult<T>> {
      const pos = (await chainHead(tx, workspaceId))?.pos ?? 0;
      if (shown !== null) {
        const saved = await tx.all<{ id: Id }>(
          `SELECT a.id FROM audit_chain c JOIN audit_log a ON a.id = c.action_id
           WHERE c.scope = ? AND c.pos > ? AND a.meta ->> '$.grupo' = ? ORDER BY c.pos`,
          [workspaceId, shown.pos, group],
        );
        if (saved.length > 0) throw new Undone({ status: 'already', group, entries: await entriesOf(tx, saved.map((r) => r.id)) } satisfies ComposeResult<T>);
      }
      // Los saldos de antes: al aceptar, los que ya se saben; si resulta que son otros, no se guarda y se leen luego.
      const known = shown === null ? [] : shown.balances.map(([key]) => key.split(':') as [string, Id]).filter(([, id]) => !id.startsWith('#')).map(([type, id]) => ({ type, id }));
      const early = await readBalances(tx, known, today);

      await tx.run('SAVEPOINT cuadra_compose');
      const run = await play(tx);
      const settle = (before: ReadonlyMap<string, { minor: Minor }>, status: 'rehearsed' | 'committed') => {
        const balances = run.keys.map((k): BalanceChange => {
          const { name, minor } = run.after.get(`${k.type}:${k.id}`)!;
          return { ...k, name, beforeMinor: before.get(`${k.type}:${k.id}`)?.minor ?? null, afterMinor: minor };
        });
        const print: Print = { ...run.print, pos, balances: balances.map((b) => [run.key(b), b.name, b.beforeMinor, b.afterMinor]) };
        return { print, result: { status, value: run.value, group, print: JSON.stringify(print), content: contentOf(print), entries: run.entries, balances, warnings: run.warnings, movements: run.written, born: run.born, automatic: run.automatic } };
      };
      if (opts.mode === 'commit') {
        const done = settle(early, 'committed');
        const keep = async (result: ComposeResult<T>): Promise<ComposeResult<T>> => {
          for (const table of (await opts.also?.(tx, { group, entries: done.result.entries })) ?? []) more.add(table);
          return result;
        };
        if (shown === null) return keep({ ...done.result, balances: [] });
        if (compare(shown, done.print).length === 0) return keep(done.result);
      }
      await tx.run('ROLLBACK TO cuadra_compose');
      const { print, result } = settle(await readBalances(tx, run.keys, today), 'rehearsed');
      throw new Undone(shown === null ? result : { ...result, status: 'changed', differences: compare(shown, print) });
    }

    let result: ComposeResult<T>;
    try {
      result = await deps.driver.transaction(perform);
    } catch (error) {
      if (error instanceof Undone) return error.result as ComposeResult<T>;
      throw error;
    }
    const tables = [...new Set([...events.flatMap((e) => e.tables), ...more])] satisfies TableName[];
    const actions = events.flatMap((e) => e.action ?? []);
    if (tables.length > 0) {
      deps.events.emit({ workspaceId, tables, reason: 'compose', action: actions.length === 1 ? actions[0]! : null, facts: events.flatMap((e) => e.facts) });
    }
    return result;
  };
}

/** Acciones con sus líneas, en el orden pedido. */
export async function entriesOf(tx: SqlExecutor, ids: readonly Id[]): Promise<AuditEntry[]> {
  if (ids.length === 0) return [];
  const rows = await tx.all<AuditLogRecord>(`SELECT ${selectColumns('audit_log')} FROM audit_log WHERE id ${IN_IDS}`, { ids: JSON.stringify(ids) });
  const by = new Map((await withChanges(tx, rows)).map((e) => [e.id, e]));
  return ids.flatMap((id) => by.get(id) ?? []);
}
