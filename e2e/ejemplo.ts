// Escribe el libro de ejemplo en CUADRA_EJEMPLO al importarse. Lo importa Vite (`runnerImport`), que es quien sabe leer
// las migraciones; tiene que terminar aquí mismo, porque después ya no trae los módulos que se cargan a medias.
import { createCuadra } from '../src/core';
import { migrate } from '../src/data/migrate';
import { openNodeDriver } from '../src/data/node/nodeDriver';

const driver = await openNodeDriver({ path: process.env['CUADRA_EJEMPLO']! });
const { to } = await migrate(driver, { now: () => new Date() });
const [first] = await createCuadra({ driver, locale: 'es-DO', schemaVersion: to }).demo.seedAll();
await driver.close();

/** El id de «Colmado La Esquina». */
export const ws = first!.value.workspace.id;
