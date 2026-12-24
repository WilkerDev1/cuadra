// La imagen de un libro por el driver nativo, por el camino entero: el núcleo instala un ejemplo a través del driver
// serie y del de Tauri contra un gemelo de Rust (los comandos db_* sobre node:sqlite, con su temporal y su ATTACH),
// y se le rompe cada paso. Lo que hace Rust de verdad lo prueba `src-tauri/src/image.rs`.
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createCuadra, type DemoBuilder, type DemoBuildRequest, type DemoProfileId } from '../../core';
import { FixedClock } from '../../core/dates';
import { digestBook, dumpBook } from '../../test/demoBook';
import { scratchBuilder } from '../../test/demoBuilder';
import { migrate } from '../migrate';
import { openTauriDriver, type TauriInvoke } from './tauriDriver';

const NOW = '2026-06-15T12:00:00Z';

/** Un comando que se quiere roto: falla la primera vez que `when` diga que sí. */
interface Fault {
  cmd: string;
  when?: (args: Record<string, unknown> | Uint8Array | undefined) => boolean;
}

function twin(binaryIpc: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'cuadra-twin-'));
  const db = new DatabaseSync(join(dir, 'libro.sqlite3'));
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL');
  const image = join(dir, 'imagen.sqlite3');
  let parts: Uint8Array[] | null = null;
  let attached: string | null = null;
  let fault: Fault | null = null;
  const calls: string[] = [];
  const sent: Array<Record<string, unknown> | Uint8Array | undefined> = [];

  const value = (v: unknown): SQLInputValue =>
    typeof v === 'object' && v !== null ? Buffer.from((v as { $blob: string }).$blob, 'base64') : (v as SQLInputValue);
  const run = (sql: string, params: unknown, method: 'all' | 'run') => {
    const stmt = db.prepare(sql);
    const fn = stmt[method].bind(stmt) as (...a: unknown[]) => unknown;
    if (params === null || params === undefined) return fn();
    if (Array.isArray(params)) return fn(...params.map(value));
    return fn(Object.fromEntries(Object.entries(params as object).map(([k, v]) => [k, value(v)])));
  };
  const out = (row: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? { $blob: Buffer.from(v).toString('base64') } : v]));
  const drop = () => {
    if (attached !== null) db.exec(`DETACH DATABASE ${attached}`);
    attached = null;
    parts = null;
    rmSync(image, { force: true });
  };

  const commands: Record<string, (a: Record<string, unknown>, raw: unknown) => unknown> = {
    db_open: () => ({ sqlite_version: '3.54.1', path: 'x', binary_ipc: binaryIpc }),
    db_all: (a) => (run(a['sql'] as string, a['params'], 'all') as Record<string, unknown>[]).map(out),
    db_run: (a) => ({ changes: Number((run(a['sql'] as string, a['params'], 'run') as { changes: number }).changes) }),
    db_run_many: (a) => ({ changes: (a['rows'] as unknown[]).reduce<number>((n, p) => n + Number((run(a['sql'] as string, p, 'run') as { changes: number }).changes), 0) }),
    db_run_series: (a) => ({ changes: (a['steps'] as Array<{ sql: string; params: unknown }>).map((s) => Number((run(s.sql, s.params, 'run') as { changes: number }).changes)) }),
    db_exec: (a) => void db.exec(a['sql'] as string),
    db_image_begin: () => {
      drop();
      parts = [];
    },
    db_image_chunk: (a, raw) => {
      if (parts === null) throw { message: 'no hay ninguna imagen a medio recibir' };
      parts.push(raw instanceof Uint8Array ? raw.slice() : Buffer.from(a['data'] as string, 'base64'));
    },
    db_image_attach: (a) => {
      const bytes = Buffer.concat(parts ?? []);
      if (bytes.length !== a['len']) throw { message: 'la imagen llegó incompleta' };
      writeFileSync(image, bytes);
      db.exec(`ATTACH DATABASE '${image}' AS ${a['alias'] as string}`);
      attached = a['alias'] as string;
    },
    db_image_detach: drop,
    db_close: () => undefined,
  };

  const invoke: TauriInvoke = async <T>(cmd: string, args?: Record<string, unknown> | Uint8Array) => {
    calls.push(cmd);
    if (cmd.startsWith('db_image_')) sent.push(args);
    if (fault?.cmd === cmd && (fault.when?.(args) ?? true)) {
      fault = null;
      // La copia se queda a medias de verdad: media serie hecha, y la transacción es la que la deshace.
      if (cmd === 'db_run_series') {
        const steps = (args as { steps: unknown[] }).steps;
        commands['db_run_series']!({ steps: steps.slice(0, Math.ceil(steps.length / 2)) }, undefined);
      }
      throw { message: `roto en ${cmd}`, code: null };
    }
    const raw = args instanceof Uint8Array ? args : undefined;
    return (await commands[cmd]!(raw === undefined ? ((args ?? {}) as Record<string, unknown>) : {}, raw)) as T;
  };

  return {
    invoke,
    calls,
    sent,
    break: (next: Fault) => void (fault = next),
    pendingFault: () => fault,
    clean: () => ({
      temporaries: readdirSync(dir).filter((f) => f === 'imagen.sqlite3').length,
      databases: db.prepare("SELECT count(*) AS n FROM pragma_database_list WHERE name <> 'temp'").get()!['n'],
    }),
    dispose: () => {
      db.close();
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    },
  };
}

const CLEAN = { temporaries: 0, databases: 1 };

/** Cada libro se arma una sola vez: instalarlo no lo toca. */
const built = new Map<string, ReturnType<DemoBuilder>>();
const builder =
  (image: boolean): DemoBuilder =>
  (request, onProgress) => {
    const key = `${request.profile} ${image}`;
    let book = built.get(key);
    if (book === undefined) built.set(key, (book = scratchBuilder({ ...request, image } as DemoBuildRequest, onProgress)));
    return book;
  };

const open: Array<() => void> = [];
afterEach(() => {
  for (const dispose of open.splice(0)) dispose();
});

async function app({ image = true, binaryIpc = true } = {}) {
  const native = twin(binaryIpc);
  open.push(native.dispose);
  const clock = new FixedClock(NOW);
  const driver = await openTauriDriver({ invoke: native.invoke });
  await migrate(driver, { now: () => clock.now() });
  const cuadra = createCuadra({ driver, clock, locale: 'es-DO', demoBuilder: builder(image) });
  return { native, driver, cuadra };
}

describe('la imagen de un libro por el driver de Tauri', () => {
  let byRows: ReturnType<typeof digestBook>;
  beforeAll(async () => {
    const { cuadra, driver, native } = await app({ image: false });
    await cuadra.demo.seed('personal');
    byRows = digestBook(await dumpBook(driver));
    native.dispose();
    open.length = 0;
  }, 120_000);

  it.each([
    ['con cuerpo binario', true],
    ['en base64 y a trozos (Android)', false],
  ])('entra %s y deja el mismo libro que fila a fila', async (_, binaryIpc) => {
    const { cuadra, driver, native } = await app({ binaryIpc });
    await cuadra.demo.seed('personal');
    expect(digestBook(await dumpBook(driver))).toEqual(byRows);
    expect(native.clean()).toEqual(CLEAN);
    const chunks = native.sent.filter((a) => a instanceof Uint8Array || (a !== undefined && 'data' in a));
    if (binaryIpc) expect(chunks.map((a) => a instanceof Uint8Array)).toEqual([true]);
    else {
      expect(chunks.length).toBeGreaterThan(1);
      for (const a of chunks) expect((a as { data: string }).data.length).toBeLessThanOrEqual(Math.ceil((512 * 1024) / 3) * 4);
    }
    expect((await cuadra.integrity.verify((await cuadra.workspaces.list())[0]!.id)).ok).toBe(true);
  }, 60_000);

  const sql = (args: unknown): string => (args as { sql?: string } | undefined)?.sql ?? '';
  const faults: Array<[string, Fault]> = [
    ['al empezar', { cmd: 'db_image_begin' }],
    ['al mandar un trozo', { cmd: 'db_image_chunk' }],
    ['al adjuntar', { cmd: 'db_image_attach' }],
    ['al abrir la transacción', { cmd: 'db_exec', when: (a) => sql(a) === 'BEGIN IMMEDIATE' }],
    ['a media copia', { cmd: 'db_run_series', when: (a) => JSON.stringify(a).includes('demo_src') }],
    ['al salir de mantenimiento, copiado ya todo', { cmd: 'db_run', when: (a) => sql(a).startsWith('DELETE FROM settings') }],
    ['al confirmar', { cmd: 'db_exec', when: (a) => sql(a) === 'COMMIT' }],
  ];

  it.each(faults)('roto %s, la base queda como estaba y al reintentar entra entero', async (_, fault) => {
    const { cuadra, driver, native } = await app();
    const before = digestBook(await dumpBook(driver));
    native.break(fault);
    await expect(cuadra.demo.seed('personal' satisfies DemoProfileId)).rejects.toThrow('roto en');
    expect(native.pendingFault(), 'no se llegó a romper').toBeNull();
    expect(digestBook(await dumpBook(driver))).toEqual(before);
    expect(native.clean()).toEqual(CLEAN);
    await cuadra.demo.seed('personal');
    expect(digestBook(await dumpBook(driver))).toEqual(byRows);
    expect(native.clean()).toEqual(CLEAN);
  }, 60_000);

  it('si no se deja desadjuntar, el libro ya está y el siguiente la suelta antes de mandar el suyo', async () => {
    const { cuadra, native } = await app();
    native.break({ cmd: 'db_image_detach' });
    await cuadra.demo.seed('personal');
    expect(native.clean()).toEqual({ temporaries: 1, databases: 2 });
    await cuadra.demo.seed('despacho');
    expect(native.clean()).toEqual(CLEAN);
    expect((await cuadra.workspaces.list()).length).toBe(2);
  }, 60_000);
});
