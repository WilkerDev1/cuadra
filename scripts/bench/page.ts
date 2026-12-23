// Página de medición: mismo origen que la app compilada, así comparte su OPFS. Expone lo que llama bench.mjs.
import { createCuadra } from '../../src/core';
import { openDatabase } from '../../src/data';
import type { BenchBook } from './dataset';
import { countTrips, runOps, type OpResult, type OpsOptions } from './ops';

/** Sustituye la base de la app por el libro generado en Node. */
async function seed(url: string): Promise<void> {
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const worker = new Worker(new URL('./seed.worker.ts', import.meta.url), { type: 'module' });
  await new Promise<void>((resolve, reject) => {
    worker.addEventListener('message', (e: MessageEvent<{ ok: boolean; error?: string }>) => (e.data.ok ? resolve() : reject(new Error(e.data.error))));
    worker.addEventListener('error', (e) => reject(new Error(e.message)));
    worker.postMessage(bytes, [bytes.buffer]);
  });
  worker.terminate();
}

async function run(book: BenchBook, opts: Omit<OpsOptions, 'onProgress'>): Promise<{ kind: string; ops: OpResult[] }> {
  const db = await openDatabase();
  const counted = countTrips(db);
  const cuadra = createCuadra({ driver: counted.driver, schemaVersion: db.schema.to, backupAutoCopy: async () => undefined });
  const ops = await runOps(cuadra, counted.read, book, { ...opts, onProgress: (name) => console.log(`[bench] ${name}`) });
  await db.close();
  return { kind: db.storage.kind, ops };
}

Object.assign(globalThis, { bench: { seed, run } });
