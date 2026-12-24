// La vista previa de un lote se pide al escribir: con 500 filas no se puede notar. El umbral es holgado (caza una consulta
// por fila o una pista que crezca con el cuadrado); los tiempos reales se imprimen.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { cpuNow, underLoad } from '../../test/cpu';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id } from '../types';
import type { BatchInput, BatchRow } from './batch-save';
import { seedAccount, seedField, seedWorkspace } from './movements.testkit';

const N = 500;
/** Lo que aguanta una pantalla que además espera a que se deje de teclear. */
const BUDGET_MS = 100;
let h: TestCuadra;
let base: BatchInput;
let total = 0;
let existing: Id;

beforeAll(async () => {
  h = await createTestCuadra();
  const ws = await seedWorkspace(h);
  const cash = await seedAccount(h, ws, { name: 'Caja' });
  const bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  const category = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['A', 'B', 'C'] });
  const options = Object.values(category.options);
  const rows: BatchRow[] = Array.from({ length: N }, (_, i) => ({
    kind: i % 10 === 0 ? 'transfer' : 'expense',
    amount: ((10_000 + i * 37) / 100).toFixed(2),
    description: `Fila ${i}`,
    ...(i % 10 === 0 ? { toAccountId: bank } : { values: { [category.id]: { type: 'list' as const, optionId: options[i % 3]! } } }),
  }));
  // Solo salidas y traspasos que salen de la caja: el papel es la suma de todo.
  total = rows.reduce((a, _, i) => a + 10_000 + i * 37, 0);
  base = { workspaceId: ws, accountId: cash, kind: 'expense', date: '2026-06-14', rows };
  const r = (await h.cuadra.batches.save(base)).value;
  if (r.status !== 'saved') throw new Error(r.status);
  existing = r.batchId;
}, 60_000);
afterAll(async () => {
  await h?.driver.close();
});

/** El mejor de varios: lo que cuesta la cuenta, sin el arranque ni el ruido. */
async function best(input: BatchInput): Promise<number> {
  let ms = Infinity;
  for (let i = 0; i < 5; i++) {
    const t0 = cpuNow();
    await h.cuadra.batches.preview(input);
    ms = Math.min(ms, cpuNow() - t0);
  }
  return ms;
}

it(`vista previa de ${N} filas: cuadrando, sin cuadrar y completando un lote de ${N}`, async () => {
  expect(await h.cuadra.batches.preview({ ...base, controlTotalMinor: total })).toMatchObject({ squared: true, counts: { ready: N } });
  // Sin cuadrar se busca la pista entre todas las filas: es el caso más caro.
  const times = {
    cuadra: await best({ ...base, controlTotalMinor: total }),
    'no cuadra': await best({ ...base, controlTotalMinor: total + 123 }),
    completando: await best({ ...base, batchId: existing }),
  };
  console.info(`preview ${N}: ${Object.entries(times).map(([k, v]) => `${k} ${Math.round(v)} ms`).join(' · ')}`);
  for (const ms of Object.values(times)) expect(ms).toBeLessThan(underLoad(BUDGET_MS));
}, 60_000);
