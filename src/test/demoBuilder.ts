// El constructor de libros de ejemplo en las pruebas: hace lo que el worker de la app (src/app/demo), pero sobre
// node:sqlite. Cada libro se arma en una base nueva, con ids propios.
import { createCuadra, type DemoBuilder } from '../core';
import { FixedClock } from '../core/dates';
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
