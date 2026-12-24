// Los dos extremos del worker que arma un libro de ejemplo, sin worker: lo que manda uno es lo que recibe el otro.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DemoBook, DemoBuildRequest, DemoProgress } from '../../core';
import { createDemoBuilder } from './builder';
import { sendBook, ROWS_PER_MESSAGE, type BuildReply } from './protocol';

const request: DemoBuildRequest = { profile: 'colmado', anchor: '2026-11-27', now: '2026-11-27T16:00:00.000Z' };

const rows = (n: number) => Array.from({ length: n }, (_, i) => [`id-${i}`, i]);
const book = {
  result: { value: { workspace: { id: 'ws' } }, warnings: [], auditActionId: 'a' },
  tables: { workspaces: { columns: ['id', 'n'], rows: rows(1) }, transactions: { columns: ['id', 'n'], rows: rows(ROWS_PER_MESSAGE * 2 + 3) }, goals: { columns: ['id', 'n'], rows: [] } },
  backupVerified: null,
} as unknown as DemoBook;

/** Un Worker de mentira: `reply` contesta a la petición. */
function fakeWorker(reply: (request: DemoBuildRequest, send: (message: BuildReply) => void) => void) {
  const listeners = new Map<string, (event: unknown) => void>();
  const worker = {
    terminated: false,
    sent: [] as BuildReply[],
    addEventListener: (type: string, listener: (event: unknown) => void) => void listeners.set(type, listener),
    postMessage: (message: DemoBuildRequest) =>
      queueMicrotask(() =>
        reply(message, (data) => {
          worker.sent.push(data);
          listeners.get('message')?.({ data: structuredClone(data) });
        }),
      ),
    terminate: () => void (worker.terminated = true),
    fail: (message: string) => listeners.get('error')?.({ message }),
  };
  return worker;
}
const builderOn = (worker: ReturnType<typeof fakeWorker>) => createDemoBuilder(() => worker as unknown as Worker);

afterEach(() => void vi.useRealTimers());

describe('el constructor de libros en un worker', () => {
  it('devuelve el libro entero aunque llegue en trozos, pasa el progreso y suelta el worker', async () => {
    const worker = fakeWorker((got, send) => {
      expect(got).toEqual(request);
      send({ type: 'progress', progress: { profile: 'colmado', phase: 'movements', done: 5, total: 10, fraction: 0.5 } });
      sendBook(book, send);
    });
    const progress: DemoProgress[] = [];
    const made = await builderOn(worker)(request, (p) => progress.push(p));
    expect(made).toEqual(book);
    expect(progress.map((p) => p.done)).toEqual([5]);
    expect(worker.terminated).toBe(true);
    // Ningún mensaje lleva tantas filas que detenga la pantalla al recibirlo.
    const sizes = worker.sent.map((m) => (m.type === 'rows' ? m.rows.length : 0));
    expect(Math.max(...sizes)).toBeLessThanOrEqual(ROWS_PER_MESSAGE);
    const done = worker.sent.at(-1)!;
    expect(done.type === 'done' && Object.values(done.book.tables).every((t) => t.rows.length === 0)).toBe(true);
  });

  it('falla si el worker lo dice, si no arranca y si deja de contestar; siempre lo suelta', async () => {
    const said = fakeWorker((_, send) => send({ type: 'error', message: 'sin memoria' }));
    await expect(builderOn(said)(request, () => undefined)).rejects.toThrow('sin memoria');
    expect(said.terminated).toBe(true);

    const dead = fakeWorker(() => dead.fail('bloqueado por la política de contenido'));
    await expect(builderOn(dead)(request, () => undefined)).rejects.toThrow('bloqueado');
    expect(dead.terminated).toBe(true);

    vi.useFakeTimers();
    const mute = fakeWorker(() => undefined);
    const waiting = expect(builderOn(mute)(request, () => undefined)).rejects.toThrow('no responde');
    await vi.advanceTimersByTimeAsync(60_000);
    await waiting;
    expect(mute.terminated).toBe(true);
  });

  it('un navegador sin workers es un fallo como otro cualquiera', async () => {
    const builder = createDemoBuilder(() => {
      throw new Error('Worker is not defined');
    });
    await expect(builder(request, () => undefined)).rejects.toThrow('Worker is not defined');
  });
});
