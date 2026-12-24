// Cargar el ejemplo tardaba medio minuto por las idas y vueltas a la base: cada guardado hace decenas, y cada una es un
// postMessage en la web y una llamada al proceso nativo en Tauri. Aquí se cuentan, que no depende de lo cargada que esté
// la máquina: si vuelven a crecer, falla y dice cuáles son.
import { afterEach, describe, expect, it } from 'vitest';
import { scratchBuilder } from '../../test/demoBuilder';
import { createTestCuadra, TEST_TODAY, type TestCuadra } from '../../test/harness';
import { countTrips, type Trips } from '../../test/trips';
import type { Id } from '../types';

const opened: TestCuadra[] = [];
afterEach(async () => {
  for (const h of opened.splice(0)) await h.driver.close();
});
async function open(...args: Parameters<typeof createTestCuadra>): Promise<TestCuadra> {
  const h = await createTestCuadra(...args);
  opened.push(h);
  return h;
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
    await measure(trips, 'un gasto', 22, async () => (id = (await h.cuadra.transactions.create(draft)).value.id));
    await measure(trips, 'una transferencia', 22, () =>
      h.cuadra.transactions.createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 100, date: TEST_TODAY, description: 'Depósito' }));
    await measure(trips, 'una tabla de dos gastos', 20, () =>
      h.cuadra.batches.capture({ workspaceId, accountId: cash, kind: 'expense', date: TEST_TODAY, rows: [{ amount: 100, description: 'Pan' }, { amount: 200, description: 'Agua' }] }));
    await measure(trips, 'corregir un gasto', 26, () => h.cuadra.transactions.update(id, { amountMinor: 600 }));
  });

  it('anotar el ejemplo guardado a guardado (lo que hace el constructor, en su base)', async () => {
    const h = await open();
    const trips = countTrips(h.driver);
    await measure(trips, 'colmado, tres meses', 4_100, () => h.cuadra.demo.seed('colmado', { months: 3 }));
  });

  it('con constructor, el libro de la persona solo recibe cada libro ya armado', async () => {
    const h = await open({ demoBuilder: scratchBuilder });
    const trips = countTrips(h.driver);
    await measure(trips, 'instalar los cuatro libros', 240, () => h.cuadra.demo.seedAll({ months: 3 }));
  }, 120_000);
});
