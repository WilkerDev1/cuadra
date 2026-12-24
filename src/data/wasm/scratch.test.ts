// La base aparte en memoria (openScratchDatabase): el anfitrión del worker llamado directamente, sin mensajes, y
// con las sentencias preparadas una sola vez.
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { afterEach, describe, expect, it } from 'vitest';
import { openScratchDatabase } from '../index';
import { LATEST_SCHEMA_VERSION } from '../migrations';
import { createCuadra } from '../../core';
import { FixedClock } from '../../core/dates';
import type { SqlDriver } from '../../core/ports';

let sqlite: Promise<Sqlite3Static> | null = null;
/** El SQLite de Node, contando cuántas veces se prepara cada sentencia. */
function counted(prepared: string[]): () => Promise<Sqlite3Static> {
  return async () => {
    const real = await (sqlite ??= sqlite3InitModule());
    class CountingDb extends real.oo1.DB {
      // oo1 prepara por aquí todo lo que no es `exec`.
      override prepare(sql: string) {
        prepared.push(sql);
        return super.prepare(sql);
      }
    }
    return Object.assign(Object.create(real) as Sqlite3Static, { oo1: { ...real.oo1, DB: CountingDb } });
  };
}

const open: SqlDriver[] = [];
afterEach(async () => {
  for (const d of open.splice(0)) await d.close();
});

async function scratch(prepared: string[] = []): Promise<SqlDriver> {
  const { driver, schemaVersion } = await openScratchDatabase(counted(prepared));
  expect(schemaVersion).toBe(LATEST_SCHEMA_VERSION);
  open.push(driver);
  return driver;
}

const T = '2026-06-15T12:00:00.000Z';
const insert = 'INSERT INTO workspaces (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)';

describe('openScratchDatabase', () => {
  it('nace migrada, en memoria, con claves foráneas y vacía', async () => {
    const db = await scratch();
    expect(await db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 });
    expect(await db.get('SELECT COUNT(*) AS n FROM workspaces')).toEqual({ n: 0 });
  });

  it('cada una es otra base', async () => {
    const [a, b] = [await scratch(), await scratch()];
    await a.run(insert, ['ws', 'W', T, T]);
    expect(await b.get('SELECT COUNT(*) AS n FROM workspaces')).toEqual({ n: 0 });
  });

  it('una sentencia repetida se prepara una vez, con sus parámetros de cada vez', async () => {
    const prepared: string[] = [];
    const db = await scratch(prepared);
    prepared.length = 0;
    await db.run(insert, ['a', 'A', T, T]);
    await db.run(insert, ['b', 'B', T, T]);
    const sql = 'SELECT name FROM workspaces WHERE id = :id';
    expect(await db.get(sql, { id: 'a' })).toEqual({ name: 'A' });
    expect(await db.get(sql, { id: 'b' })).toEqual({ name: 'B' });
    expect(await db.get(sql, { id: 'nadie' })).toBeUndefined();
    expect(prepared.filter((s) => s === insert)).toHaveLength(1);
    expect(prepared.filter((s) => s === sql)).toHaveLength(1);
  });

  it('un error no deja la sentencia rota para la vez siguiente', async () => {
    const db = await scratch();
    await db.run(insert, ['a', 'A', T, T]);
    await expect(db.run(insert, ['a', 'A', T, T])).rejects.toThrow(/UNIQUE/);
    await db.run(insert, ['b', 'B', T, T]);
    expect(await db.all('SELECT id FROM workspaces ORDER BY id')).toEqual([{ id: 'a' }, { id: 'b' }]);
  });

  it('runMany y runSeries son atómicos y la transacción deshace', async () => {
    const db = await scratch();
    await expect(db.runMany(insert, [['a', 'A', T, T], ['a', 'A', T, T]])).rejects.toThrow(/UNIQUE/);
    await expect(db.runSeries!([{ sql: insert, params: ['b', 'B', T, T] }, { sql: insert, params: ['b', 'B', T, T] }])).rejects.toThrow(/UNIQUE/);
    await expect(
      db.transaction(async (tx) => {
        await tx.run(insert, ['c', 'C', T, T]);
        throw new Error('no');
      }),
    ).rejects.toThrow('no');
    expect(await db.get('SELECT COUNT(*) AS n FROM workspaces')).toEqual({ n: 0 });
  });

  it('dos transacciones a la vez van una detrás de otra', async () => {
    const db = await scratch();
    const both = [1, 2].map((n) =>
      db.transaction(async (tx) => {
        await tx.run(insert, [`ws${n}`, 'W', T, T]);
        await new Promise((r) => setTimeout(r, 5));
      }),
    );
    await Promise.all(both);
    expect(await db.get('SELECT COUNT(*) AS n FROM workspaces')).toEqual({ n: 2 });
  });

  it('lo escrito fuera mientras hay una transacción abierta no se deshace con ella', async () => {
    const db = await scratch();
    let written: Promise<unknown> = Promise.resolve();
    await expect(
      db.transaction(async (tx) => {
        await tx.run(insert, ['dentro', 'D', T, T]);
        written = db.run(insert, ['fuera', 'F', T, T]);
        await new Promise((r) => setTimeout(r, 5));
        throw new Error('no');
      }),
    ).rejects.toThrow('no');
    await written;
    expect(await db.all('SELECT id FROM workspaces')).toEqual([{ id: 'fuera' }]);
  });

  it('los errores salen como los del libro abierto, también al preparar y al confirmar', async () => {
    const db = await scratch();
    await expect(db.get('SELECT * FROM no_existe')).rejects.toMatchObject({ name: 'SqlError' });
    await expect(
      db.transaction(async (tx) => {
        await tx.run('PRAGMA defer_foreign_keys = ON');
        await tx.run("INSERT INTO accounts (id, workspace_id, name, created_at, updated_at) VALUES ('a', 'nadie', 'A', ?, ?)", [T, T]);
      }),
    ).rejects.toMatchObject({ name: 'SqlError', resultCode: 787 });
    expect(await db.get('SELECT COUNT(*) AS n FROM accounts')).toEqual({ n: 0 });
  });

  it('cambiar el esquema no deja sentencias con las columnas de antes', async () => {
    const db = await scratch();
    await db.run(insert, ['a', 'A', T, T]);
    const sql = 'SELECT * FROM workspaces';
    expect(Object.keys((await db.get(sql))!)).not.toContain('nueva');
    await db.exec('ALTER TABLE workspaces ADD COLUMN nueva TEXT');
    expect(Object.keys((await db.get(sql))!)).toContain('nueva');
  });
});

// Más de 500 movimientos en una acción se sellan leyendo fila a fila, y verificar lee por JSON: tienen que ver lo mismo.
it('un texto pegado con la marca U+FEFF se verifica limpio y un respaldo no se la quita', async () => {
  const { driver, schemaVersion } = await openScratchDatabase();
  open.push(driver);
  const cuadra = createCuadra({ driver, clock: new FixedClock(T), locale: 'es-DO', schemaVersion });
  const ws = (await cuadra.workspaces.create({ name: 'W', currency: { code: 'DOP', minorDigits: 2 } })).value;
  const account = (await cuadra.accounts.create({ workspaceId: ws.id, name: 'Caja', type: 'cash' })).value;
  const field = (await cuadra.fields.create({ workspaceId: ws.id, key: 'ref', label: 'Ref', type: 'text' })).value;
  const marked = '\uFEFFA-001';
  await cuadra.transactions.createMany({
    workspaceId: ws.id,
    batch: { source: 'template', accountId: account.id, label: 'muchos' },
    drafts: Array.from({ length: 501 }, (_, i) => ({
      accountId: account.id,
      kind: 'expense' as const,
      amountMinor: 100,
      date: '2026-06-10',
      description: `gasto ${i}`,
      values: { [field.id]: { type: 'text' as const, value: i === 0 ? marked : 'A-002' } },
    })),
    audit: { action: 'batch_create', message: 'audit.batch.capture', params: {} },
  });
  const stored = "SELECT hex(value_text) AS h FROM transaction_field_values WHERE value_text <> 'A-002'";
  expect(await driver.all(stored)).toEqual([{ h: 'EFBBBF412D303031' }]);
  expect((await cuadra.integrity.verify(ws.id)).problems).toEqual([]);

  const { blob } = await cuadra.backup.export({ scope: 'all' });
  await cuadra.backup.restoreAll(blob, { confirm: true });
  expect(await driver.all(stored)).toEqual([{ h: 'EFBBBF412D303031' }]);
  expect((await cuadra.integrity.verify(ws.id)).problems).toEqual([]);
});

// El contexto del espacio se lee con parámetros con nombre, y ahí `undefined` no es NULL.
it('un guardado sin cuenta o sin espacio se rechaza como «no encontrado», no con un error de SQL', async () => {
  const { driver, schemaVersion } = await openScratchDatabase();
  open.push(driver);
  const cuadra = createCuadra({ driver, clock: new FixedClock(T), locale: 'es-DO', schemaVersion });
  const draft = { kind: 'expense' as const, amountMinor: 100, date: '2026-06-10', description: 'x' };
  await expect(cuadra.transactions.create({ ...draft, accountId: undefined as never })).rejects.toMatchObject({ code: 'not_found' });
  await expect(
    cuadra.transactions.createMany({
      workspaceId: undefined as never,
      batch: { source: 'template', accountId: null, label: 'x' },
      drafts: [{ ...draft, accountId: 'nadie' }],
      audit: { action: 'batch_create', message: 'audit.batch.capture', params: {} },
    }),
  ).rejects.toMatchObject({ code: 'not_found' });
});
