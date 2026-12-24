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

/** Un latido corto en el hilo de la pantalla: lo que tarde de más en llegar es lo que la pantalla estuvo parada. */
function watchStalls(): () => number {
  const BEAT = 5;
  let last = performance.now();
  let worst = 0;
  setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last - BEAT);
    last = now;
  }, BEAT);
  return () => {
    const seen = Math.max(worst, performance.now() - last - BEAT);
    worst = 0;
    return Math.max(0, seen);
  };
}

async function run(book: BenchBook, opts: Omit<OpsOptions, 'onProgress' | 'stall'>): Promise<{ kind: string; ops: OpResult[] }> {
  const db = await openDatabase();
  const counted = countTrips(db);
  const cuadra = createCuadra({ driver: counted.driver, schemaVersion: db.schema.to });
  const ops = await runOps(cuadra, counted.read, book, { ...opts, stall: watchStalls(), onProgress: (name) => console.log(`[bench] ${name}`) });
  await db.close();
  return { kind: db.storage.kind, ops };
}

Object.assign(globalThis, { bench: { seed, run } });
