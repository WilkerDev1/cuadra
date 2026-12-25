/// <reference lib="webworker" />
// Arma un libro de ejemplo y lo devuelve (builder.ts): base en blanco en memoria, los mismos servicios del núcleo y,
// al terminar, sus filas.
import { createCuadra, type DemoBuildRequest } from '../../core';
import { FixedClock } from '../../core/dates';
import { openScratchDatabase } from '../../data';
import { sendBook, type BuildReply } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const send = (reply: BuildReply, transfer?: Transferable[]): void => {
  if (transfer) self.postMessage(reply, transfer);
  else self.postMessage(reply);
};

async function build({ profile, now, ...opts }: DemoBuildRequest): Promise<void> {
  const { driver, schemaVersion } = await openScratchDatabase();
  try {
    const cuadra = createCuadra({ driver, clock: new FixedClock(now), locale: 'es-DO', schemaVersion });
    sendBook(
      await cuadra.demo.build(profile, { ...opts, image: true, onProgress: (progress) => send({ type: 'progress', progress }) }),
      send,
    );
  } finally {
    await driver.close();
  }
}

self.addEventListener('message', (event: MessageEvent<DemoBuildRequest>) => {
  build(event.data).catch((error: unknown) => send({ type: 'error', message: error instanceof Error ? error.message : String(error) }));
});
