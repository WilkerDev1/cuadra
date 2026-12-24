// El driver de Tauri con un `invoke` simulado que registra las llamadas (sin ventana ni Rust).
import { describe, expect, it } from 'vitest';
import { DomainError } from '../../core/errors';
import { DataError, SqlError } from '../errors';
import { openTauriDriver, saveFileDialog, type TauriInvoke } from './tauriDriver';

interface Call {
  cmd: string;
  args?: Record<string, unknown> | Uint8Array;
  options?: unknown;
}

function fake(handler: (cmd: string, args?: Record<string, unknown>) => unknown | Promise<unknown>) {
  const calls: Call[] = [];
  const invoke: TauriInvoke = async <T>(cmd: string, args?: Record<string, unknown> | Uint8Array, options?: unknown) => {
    calls.push({ cmd, ...(args === undefined ? {} : { args }), ...(options === undefined ? {} : { options }) });
    return (await handler(cmd, args instanceof Uint8Array ? undefined : args)) as T;
  };
  return { calls, invoke };
}

const open = (cmd: string): unknown => (cmd === 'db_open' ? { sqlite_version: '3.54.1', path: '/x/cuadra.sqlite3' } : undefined);

describe('tauriDriver', () => {
  it('abre con db_open e informa kind tauri, persistente y versión', async () => {
    const { calls, invoke } = fake(open);
    const db = await openTauriDriver({ invoke });
    expect(calls).toEqual([{ cmd: 'db_open' }]);
    expect(db.info).toEqual({ kind: 'tauri', persistent: true, sqliteVersion: '3.54.1' });
  });

  it('all/get/run envían sql y params; get devuelve la primera fila o undefined', async () => {
    const { calls, invoke } = fake((cmd) => {
      if (cmd === 'db_all') return [{ id: 1, name: 'a' }, { id: 2, name: 'b' }];
      if (cmd === 'db_run') return { changes: 3 };
      return open(cmd);
    });
    const db = await openTauriDriver({ invoke });
    expect(await db.all('SELECT * FROM t WHERE x = ?', [7])).toEqual([{ id: 1, name: 'a' }, { id: 2, name: 'b' }]);
    expect(await db.get('SELECT * FROM t')).toEqual({ id: 1, name: 'a' });
    expect(await db.run('UPDATE t SET a = :a', { a: 1 })).toEqual({ changes: 3 });
    expect(calls.slice(1)).toEqual([
      { cmd: 'db_all', args: { sql: 'SELECT * FROM t WHERE x = ?', params: [7] } },
      { cmd: 'db_all', args: { sql: 'SELECT * FROM t', params: null } },
      { cmd: 'db_run', args: { sql: 'UPDATE t SET a = :a', params: { a: 1 } } },
    ]);
  });

  it('runSeries manda todas las sentencias en una sola llamada', async () => {
    const { calls, invoke } = fake((cmd) => (cmd === 'db_run_series' ? { changes: [1, 2] } : open(cmd)));
    const db = await openTauriDriver({ invoke });
    expect(await db.runSeries!([{ sql: 'A', params: [new Uint8Array([1])] }, { sql: 'B' }])).toEqual({ changes: [1, 2] });
    expect(calls.slice(1)).toEqual([{ cmd: 'db_run_series', args: { steps: [{ sql: 'A', params: [{ $blob: 'AQ==' }] }, { sql: 'B', params: null }] } }]);
  });

  it('get sin filas devuelve undefined', async () => {
    const { invoke } = fake((cmd) => (cmd === 'db_all' ? [] : open(cmd)));
    const db = await openTauriDriver({ invoke });
    expect(await db.get('SELECT 1 WHERE 0')).toBeUndefined();
  });

  it('los BLOB viajan en base64 y vuelven como Uint8Array', async () => {
    const { calls, invoke } = fake((cmd) => (cmd === 'db_all' ? [{ b: { $blob: 'AQL/' } }] : cmd === 'db_run' ? { changes: 1 } : open(cmd)));
    const db = await openTauriDriver({ invoke });
    await db.run('INSERT INTO t VALUES (?)', [new Uint8Array([9, 8])]);
    expect(calls[1]).toEqual({ cmd: 'db_run', args: { sql: 'INSERT INTO t VALUES (?)', params: [{ $blob: 'CQg=' }] } });
    const row = await db.get<{ b: Uint8Array }>('SELECT b FROM t');
    expect(row!.b).toBeInstanceOf(Uint8Array);
    expect(Array.from(row!.b)).toEqual([1, 2, 255]);
  });

  it.each([0, 1, 511, 512, 513, 1024, 70_001])('un BLOB de %i bytes llega en base64 sin perder ninguno', async (size) => {
    const { calls, invoke } = fake((cmd) => (cmd === 'db_run' ? { changes: 1 } : open(cmd)));
    const db = await openTauriDriver({ invoke });
    const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 31 + (i >> 8)) % 256);
    await db.run('INSERT INTO t VALUES (?)', [bytes]);
    const [sent] = (calls[1]!.args as { params: { $blob: string }[] }).params;
    expect(sent!.$blob).toBe(Buffer.from(bytes).toString('base64'));
  });

  it('runMany manda una fila de parámetros por elemento', async () => {
    const { calls, invoke } = fake((cmd) => (cmd === 'db_run_many' ? { changes: 2 } : open(cmd)));
    const db = await openTauriDriver({ invoke });
    expect(await db.runMany('INSERT INTO t VALUES (?, ?)', [[1, 'a'], [2, null]])).toEqual({ changes: 2 });
    expect(calls[1]).toEqual({ cmd: 'db_run_many', args: { sql: 'INSERT INTO t VALUES (?, ?)', rows: [[1, 'a'], [2, null]] } });
  });

  it('transaction: BEGIN IMMEDIATE, sentencias, COMMIT; si fn lanza, ROLLBACK', async () => {
    const { calls, invoke } = fake((cmd) => (cmd === 'db_run' ? { changes: 1 } : open(cmd)));
    const db = await openTauriDriver({ invoke });
    await db.transaction(async (tx) => {
      await tx.run('INSERT INTO t VALUES (1)');
    });
    expect(calls.slice(1).map((c) => (c.cmd === 'db_exec' ? String((c.args as { sql: string }).sql) : c.cmd))).toEqual(['BEGIN IMMEDIATE', 'db_run', 'COMMIT']);

    calls.length = 0;
    await expect(
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO t VALUES (2)');
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(calls.map((c) => (c.cmd === 'db_exec' ? String((c.args as { sql: string }).sql) : c.cmd))).toEqual(['BEGIN IMMEDIATE', 'db_run', 'ROLLBACK']);
  });

  it('el mutex serializa: una llamada suelta espera a que termine la transacción', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { invoke } = fake(async (cmd, args) => {
      if (cmd === 'db_exec') order.push(`exec:${String(args?.sql)}`);
      if (cmd === 'db_all') {
        order.push('all');
        return [];
      }
      if (cmd === 'db_run') {
        await gate;
        order.push('run');
        return { changes: 1 };
      }
      return open(cmd);
    });
    const db = await openTauriDriver({ invoke });
    const tx = db.transaction(async (t) => {
      await t.run('INSERT INTO t VALUES (1)');
    });
    const outside = db.all('SELECT 1');
    await Promise.resolve();
    release();
    await Promise.all([tx, outside]);
    expect(order).toEqual(['exec:BEGIN IMMEDIATE', 'run', 'exec:COMMIT', 'all']);
  });

  it('los errores de Rust { message, code } pasan a SqlError con su código', async () => {
    const { invoke } = fake((cmd) => {
      if (cmd === 'db_run') throw { message: 'UNIQUE constraint failed: t.id', code: 1555 };
      return open(cmd);
    });
    const db = await openTauriDriver({ invoke });
    const err = await db.run('INSERT INTO t VALUES (1)').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SqlError);
    expect((err as SqlError).resultCode).toBe(1555);
  });

  it('un RAISE de trigger llega como DomainError con su código', async () => {
    const { invoke } = fake((cmd) => {
      if (cmd === 'db_run') throw { message: 'delete_forbidden', code: 1811 };
      return open(cmd);
    });
    const db = await openTauriDriver({ invoke });
    const err = await db.run('DELETE FROM t').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe('delete_forbidden');
  });

  it('exec, exportBytes (ArrayBuffer o lista) y close', async () => {
    let asList = false;
    const { calls, invoke } = fake((cmd) => {
      if (cmd === 'db_export') return asList ? [83, 81] : new Uint8Array([83, 81, 76]).buffer;
      return open(cmd);
    });
    const db = await openTauriDriver({ invoke });
    await db.exec('CREATE TABLE t (a)');
    expect(Array.from(await db.exportBytes())).toEqual([83, 81, 76]);
    asList = true;
    expect(Array.from(await db.exportBytes())).toEqual([83, 81]);
    await db.close();
    expect(calls.map((c) => c.cmd)).toEqual(['db_open', 'db_exec', 'db_export', 'db_export', 'db_close']);
    await expect(db.all('SELECT 1')).rejects.toBeInstanceOf(DataError);
  });

  it('saveFileDialog manda el archivo por partes y en orden, y devuelve la ruta (o null al cancelar)', async () => {
    const { calls, invoke } = fake((cmd) => (cmd === 'save_begin' ? '/home/u/año.cuadra.zip' : undefined));
    const bytes = new Uint8Array(2 * 1024 * 1024 + 5).map((_, i) => i % 251);
    expect(await saveFileDialog('año.cuadra.zip', new Blob([bytes]), { invoke })).toBe('/home/u/año.cuadra.zip');
    expect(calls.map((c) => c.cmd)).toEqual(['save_begin', 'save_chunk', 'save_chunk', 'save_chunk', 'save_end']);
    expect(calls[0]).toEqual({ cmd: 'save_begin', args: { name: 'año.cuadra.zip' } });
    const parts = calls.slice(1, 4).map((c) => c.args as Uint8Array<ArrayBuffer>);
    expect(parts.map((p) => p.byteLength)).toEqual([1024 * 1024, 1024 * 1024, 5]);
    expect(Buffer.compare(new Uint8Array(await new Blob(parts).arrayBuffer()), bytes)).toBe(0);
    const cancelled = fake(() => null);
    expect(await saveFileDialog('x.csv', new Blob(['x']), { invoke: cancelled.invoke })).toBeNull();
    expect(cancelled.calls).toHaveLength(1);
  });

  it('si se llena el disco a mitad, abandona el archivo y el fallo llega a quien guarda', async () => {
    const { calls, invoke } = fake((cmd) => (cmd === 'save_begin' ? '/x' : cmd === 'save_chunk' ? Promise.reject({ message: 'disco lleno' }) : undefined));
    await expect(saveFileDialog('x.zip', new Blob(['abc']), { invoke })).rejects.toThrow('disco lleno');
    expect(calls.map((c) => c.cmd)).toEqual(['save_begin', 'save_chunk', 'save_cancel']);
  });
});
