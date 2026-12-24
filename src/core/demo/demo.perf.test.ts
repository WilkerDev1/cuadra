// Cargar el ejemplo tardaba medio minuto por las idas y vueltas a la base: cada guardado hace decenas, y cada una es un
// postMessage en la web y una llamada al proceso nativo en Tauri. Aquí se cuentan, que no depende de lo cargada que esté
// la máquina: si vuelven a crecer, falla y dice cuáles son.
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { afterEach, describe, expect, it } from 'vitest';
import { openScratchDatabase } from '../../data';
import { scratchBuilder } from '../../test/demoBuilder';
import { createTestCuadra, TEST_TODAY, type TestCuadra } from '../../test/harness';
import { countTrips, type Trips } from '../../test/trips';
import { FixedClock } from '../dates';
import { createCuadra, type DemoBuilder } from '../index';
import type { SqlDriver } from '../ports';
import type { Id } from '../types';

const opened: TestCuadra[] = [];
const openedDrivers: SqlDriver[] = [];
afterEach(async () => {
  for (const h of opened.splice(0)) await h.driver.close();
  for (const d of openedDrivers.splice(0)) await d.close();
});
async function open(...args: Parameters<typeof createTestCuadra>): Promise<TestCuadra> {
  const h = await createTestCuadra(...args);
  opened.push(h);
  return h;
}

let sqliteMod: Promise<Sqlite3Static> | null = null;
const loadSqlite = (): Promise<Sqlite3Static> => (sqliteMod ??= sqlite3InitModule());

function countingSqlite(prepared: string[]): () => Promise<Sqlite3Static> {
  return async () => {
    const real = await loadSqlite();
    class CountingDb extends real.oo1.DB {
      override prepare(sql: string) {
        prepared.push(sql);
        return super.prepare(sql);
      }
    }
    return Object.assign(Object.create(real) as Sqlite3Static, { oo1: { ...real.oo1, DB: CountingDb } });
  };
}

/** Las idas de `save` no pasan de `max`. Son exactas; el margen es de una o dos, o de un diez por ciento en las cargas. */
async function measure(trips: Trips, name: string, max: number, save: () => Promise<unknown>): Promise<void> {
  trips.reset();
  await save();
  console.info(`idas y vueltas · ${name}: ${trips.total} (tope ${max})`);
  expect(trips.total, `${name}:\n${trips.log.join('\n')}`).toBeLessThanOrEqual(max);
}

describe('idas y vueltas a la base', () => {
  it('un guardado normal', async () => {
    const h = await open();
    const made = await h.cuadra.templates.applyWithKeys('negocio', { name: 'Tienda', openingBalances: {} });
    const workspaceId = made.value.workspace.id;
    const [cash, bank] = Object.values(made.value.keyMap.accounts) as [Id, Id];
    const trips = countTrips(h.driver);
    const draft = { accountId: cash, kind: 'expense' as const, amountMinor: 500, date: TEST_TODAY, description: 'Hielo' };
    let id: Id = '';
    await measure(trips, 'un gasto', 11, async () => (id = (await h.cuadra.transactions.create(draft)).value.id));
    await measure(trips, 'una transferencia', 11, () =>
      h.cuadra.transactions.createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 100, date: TEST_TODAY, description: 'Depósito' }));
    await measure(trips, 'una tabla de dos gastos', 11, () =>
      h.cuadra.batches.capture({ workspaceId, accountId: cash, kind: 'expense', date: TEST_TODAY, rows: [{ amount: 100, description: 'Pan' }, { amount: 200, description: 'Agua' }] }));
    await measure(trips, 'corregir un gasto', 12, () => h.cuadra.transactions.update(id, { amountMinor: 600 }));
  });

  it('armar el ejemplo en su base (lo que hace el constructor)', async () => {
    const h = await open();
    const trips = countTrips(h.driver);
    // Los cambios de la historia, los fijos, las fichas y los comprobantes son guardados normales, con sus disparadores
    // y su sello leído de la base; en bloque solo entran las tablas de captura y los bloques (demo-bulk.ts).
    await measure(trips, 'armar colmado, tres meses', 1_300, () => h.cuadra.demo.build('colmado', { months: 3 }));
  });

  it('sin constructor, en el libro de la persona cada tabla y cada bloque es un guardado normal', async () => {
    const h = await open();
    const trips = countTrips(h.driver);
    await measure(trips, 'colmado, tres meses, aquí', 2_100, () => h.cuadra.demo.seed('colmado', { months: 3 }));
  });

  it('con constructor, el libro de la persona solo recibe cada libro ya armado', async () => {
    const h = await open({ demoBuilder: scratchBuilder });
    const trips = countTrips(h.driver);
    await measure(trips, 'instalar los cuatro libros', 205, () => h.cuadra.demo.seedAll({ months: 3 }));
  }, 120_000);

  it('en WASM con imagen SQLite: pocas idas, pocas sentencias preparadas, ajustes e índices intactos', async () => {
    const target = await openScratchDatabase(loadSqlite);
    openedDrivers.push(target.driver);
    // Ajuste previo de la instalación: meter los libros no puede tocarlo.
    await target.driver.run(
      "INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'theme', '\"dark\"', ?)",
      ['2026-06-15T12:00:00.000Z'],
    );
    const preparedInColmado: string[] = [];
    const wasmBuilder: DemoBuilder = async (req, onProgress) => {
      const loader = req.profile === 'colmado' ? countingSqlite(preparedInColmado) : loadSqlite;
      const scratch = await openScratchDatabase(loader);
      try {
        if (req.profile === 'colmado') preparedInColmado.length = 0;
        const cuadra = createCuadra({
          driver: scratch.driver,
          clock: new FixedClock(req.now),
          locale: 'es-DO',
          schemaVersion: scratch.schemaVersion,
        });
        return await cuadra.demo.build(req.profile, {
          anchor: req.anchor,
          image: true,
          ...(req.seed === undefined ? {} : { seed: req.seed }),
          ...(req.months === undefined ? {} : { months: req.months }),
          onProgress,
        });
      } finally {
        await scratch.driver.close();
      }
    };
    const trips = countTrips(target.driver);
    const cuadra = createCuadra({
      driver: target.driver,
      clock: new FixedClock(`${TEST_TODAY}T12:00:00.000Z`),
      locale: 'es-DO',
      schemaVersion: target.schemaVersion,
      demoBuilder: wasmBuilder,
    });
    await measure(trips, 'instalar los cuatro libros (WASM imagen)', 85, () => cuadra.demo.seedAll({ months: 3 }));
    console.info(`sentencias preparadas · colmado tres meses (WASM): ${preparedInColmado.length} (tope 190)`);
    expect(preparedInColmado.length).toBeLessThanOrEqual(190);

    // Ajustes previos, índices secundarios, integridad de los 4 libros y ausencia de marcas residuales.
    expect(await cuadra.settings.get('theme')).toBe('dark');
    const idxRows = await target.driver.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('tx_ws_date','tx_ws_status','tx_ws_book','tfv_field_option','tfv_option','audit_ws_at','audit_entity','audit_account','audit_action','audit_changes_entity')",
    );
    expect(idxRows).toHaveLength(10);
    expect(await target.driver.all('SELECT * FROM sys_unsealed')).toEqual([]);
    expect(await target.driver.all("SELECT * FROM settings WHERE key = 'sys.maintenance'")).toEqual([]);
    for (const ws of [...(await cuadra.workspaces.list({ includeArchived: true })).map((w) => w.id), null]) {
      expect(await cuadra.integrity.verify(ws), String(ws)).toMatchObject({ ok: true, problemCount: 0 });
    }
  }, 120_000);
});
