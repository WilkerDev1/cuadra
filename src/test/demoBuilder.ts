// El constructor de libros de ejemplo en las pruebas: hace lo que el worker de la app (src/app/demo), pero sobre
// node:sqlite. Cada libro se arma en una base nueva, con ids propios.
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { createCuadra, type DemoBuilder } from '../core';
import { FixedClock } from '../core/dates';
import { openScratchDatabase } from '../data';
import { migrate } from '../data/migrate';
import { openNodeDriver } from '../data/node/nodeDriver';

export const scratchBuilder: DemoBuilder = async ({ profile, now, ...opts }, onProgress) => {
  const clock = new FixedClock(now);
  const driver = await openNodeDriver({ path: ':memory:' });
  try {
    await migrate(driver, { now: () => clock.now() });
    return await createCuadra({ driver, clock, locale: 'es-DO' }).demo.build(profile, { ...opts, onProgress });
  } finally {
    await driver.close();
  }
};

/** Lo mismo que hace el worker de la app, de verdad: la base aparte de SQLite WASM y el libro como imagen. */
export function wasmBuilder(loadSqlite?: (profile: string) => Promise<Sqlite3Static> | Sqlite3Static): DemoBuilder {
  return async ({ profile, now, ...opts }, onProgress) => {
    const { driver, schemaVersion } = await openScratchDatabase(
      loadSqlite === undefined ? undefined : async () => loadSqlite(profile),
    );
    try {
      const cuadra = createCuadra({ driver, clock: new FixedClock(now), locale: 'es-DO', schemaVersion });
      return await cuadra.demo.build(profile, { ...opts, image: true, onProgress });
    } finally {
      await driver.close();
    }
  };
}
