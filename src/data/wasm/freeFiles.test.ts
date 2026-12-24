// Recargar deprisa: el VFS no se instala mientras el worker anterior tenga los archivos.
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withOpfs } from '../../test/fakeOpfs';
import { waitForFreeFiles } from './freeFiles';
import type { WorkerMessage } from './protocol';
import { createWorkerHost } from './workerHost';

let sqlitePromise: Promise<Sqlite3Static> | null = null;
const loadSqlite = () => (sqlitePromise ??= sqlite3InitModule());

/** La carpeta del VFS con `count` archivos, que siguen tomados mientras `held()`. */
function stubOpfs(held: () => boolean, count = 3) {
  const opened = { total: 0, closed: 0 };
  const file = () => ({
    kind: 'file',
    createSyncAccessHandle: async () => {
      if (held()) throw Object.assign(new Error('Access Handles cannot be created'), { name: 'NoModificationAllowedError' });
      opened.total++;
      return { close: () => void opened.closed++ };
    },
  });
  const files = Array.from({ length: count }, file);
  const dir = {
    getDirectoryHandle: async () => dir,
    values: async function* () {
      yield* files;
    },
  };
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => dir } });
  return opened;
}

afterEach(() => void vi.unstubAllGlobals());

describe('archivos de opfs-sahpool al recargar', () => {
  it('el libro se abre a la primera: se espera antes de instalar, sin llegar a fallar', async () => {
    let until = Number.POSITIVE_INFINITY;
    const held = () => Date.now() < until;
    stubOpfs(held);
    let tries = 0;
    const posted: WorkerMessage[] = [];
    const host = createWorkerHost({
      loadSqlite: withOpfs(loadSqlite, new Map(), () => {
        tries++;
        return held();
      }),
      openByteStore: async () => null,
      post: (message) => void posted.push(message),
    });
    await loadSqlite();
    until = Date.now() + 60; // el worker de antes suelta los archivos un momento después
    await host.handle({ id: 1, op: 'open', mode: 'opfs', filename: '/cuadra.sqlite3' });
    expect(posted[0]).toMatchObject({ ok: true });
    expect(tries).toBe(1);
    await host.handle({ id: 2, op: 'close' });
  });

  it('libres, es una sola pasada y cada archivo que se toma se suelta', async () => {
    const opened = stubOpfs(() => false);
    await waitForFreeFiles();
    expect(opened).toEqual({ total: 3, closed: 3 });
  });

  it('si alguien no los suelta, no se queda colgado', async () => {
    stubOpfs(() => true);
    const start = Date.now();
    await waitForFreeFiles({ timeoutMs: 80 });
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('sin OPFS no espera ni falla', async () => {
    vi.stubGlobal('navigator', {});
    await expect(waitForFreeFiles()).resolves.toBeUndefined();
  });
});
