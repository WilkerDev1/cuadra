// La base aparte en memoria (openScratchDatabase): el anfitrión del worker llamado directamente, sin mensajes, y
// con las sentencias preparadas una sola vez.
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { afterEach, describe, expect, it } from 'vitest';
import { openScratchDatabase } from '../index';
import { LATEST_SCHEMA_VERSION } from '../migrations';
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

  it('cambiar el esquema no deja sentencias con las columnas de antes', async () => {
    const db = await scratch();
    await db.run(insert, ['a', 'A', T, T]);
    const sql = 'SELECT * FROM workspaces';
    expect(Object.keys((await db.get(sql))!)).not.toContain('nueva');
    await db.exec('ALTER TABLE workspaces ADD COLUMN nueva TEXT');
    expect(Object.keys((await db.get(sql))!)).toContain('nueva');
  });
});
