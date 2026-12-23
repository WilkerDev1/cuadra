// Parte de Node: genera el libro, lo guarda en un archivo SQLite y mide las operaciones sobre node:sqlite.
import { createCuadra } from '../../src/core';
import { SeqIdGen } from '../../src/core/ids';
import { systemClock } from '../../src/core/dates';
import { migrate } from '../../src/data/migrate';
import { openNodeDriver } from '../../src/data/node/nodeDriver';
import { seedBook, type BenchBook } from './dataset';
import { countTrips, runOps, type OpResult, type OpsOptions } from './ops';

/** Libro nuevo en memoria; devuelve los bytes del archivo SQLite y sus ids. */
export async function createBook(count: number): Promise<{ bytes: Uint8Array; book: BenchBook }> {
  const driver = await openNodeDriver();
  try {
    const { to } = await migrate(driver);
    const ids = new SeqIdGen({ seed: 1, clock: systemClock });
    const cuadra = createCuadra({ driver, ids, schemaVersion: to });
    const book = await seedBook(cuadra, driver, ids, { count, today: systemClock.today() });
    return { bytes: await driver.exportBytes(), book };
  } finally {
    await driver.close();
  }
}

export async function runNode(path: string, book: BenchBook, opts: OpsOptions): Promise<OpResult[]> {
  const counted = countTrips(await openNodeDriver({ path }));
  try {
    const { to } = await migrate(counted.driver);
    const cuadra = createCuadra({ driver: counted.driver, schemaVersion: to, backupAutoCopy: async () => undefined });
    const cpu = (): number => {
      const { user, system } = process.cpuUsage();
      return (user + system) / 1000;
    };
    return await runOps(cuadra, counted.read, book, { ...opts, cpu });
  } finally {
    await counted.driver.close();
  }
}
