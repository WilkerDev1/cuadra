// Un cambio a 10 000 movimientos cabe en una acción: se escribe, se sella y se deshace. El umbral es holgado (caza algo
// que crezca sin medida, no un mal minuto de la máquina); los tiempos reales se imprimen.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id } from '../types';
import { countRows } from './movements.testkit';
import { cpuNow } from '../../test/cpu';

const N = 10_000;
const BUDGET_MS = 15_000;
let h: TestCuadra;
let ws: Id;
let category: Id;
let options: Id[];

beforeAll(async () => {
  h = await createTestCuadra();
  const c = h.cuadra;
  ws = (await c.workspaces.create({ name: 'Grande', currency: { code: 'DOP', minorDigits: 2 } })).value.id;
  const accountId = (await c.accounts.create({ workspaceId: ws, name: 'Banco', type: 'bank' })).value.id;
  const field = (await c.fields.create({ workspaceId: ws, label: 'Categoría', type: 'list', role: 'category', options: [{ label: 'Luz' }, { label: 'Agua' }, { label: 'Varios' }] })).value;
  category = field.id;
  options = field.options.map((x) => x.id);
  await c.transactions.createMany({
    workspaceId: ws,
    batch: { source: 'import', accountId, label: 'banco.csv' },
    drafts: Array.from({ length: N }, (_, i) => ({
      accountId, kind: 'expense' as const, amountMinor: 100 + i, date: '2026-06-01', description: `Pago ${i}`,
      ...(i % 3 === 0 ? {} : { values: { [category]: { type: 'list' as const, optionId: options[i % 3]! } } }),
    })),
    audit: { action: 'import', message: 'audit.batch.import' },
  });
}, 60_000);
afterAll(async () => {
  await h?.driver.close();
});

it(`${N} movimientos en una sola acción`, async () => {
  const c = h.cuadra;
  const times: Record<string, number> = {};
  const time = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const t0 = cpuNow();
    const out = await fn();
    times[name] = Math.round(cpuNow() - t0);
    return out;
  };
  const input = { workspaceId: ws, select: { filter: {} }, set: { [category]: { type: 'list' as const, optionId: options[0]! } } };
  const before = await countRows(h.driver, 'audit_log');
  const dry = await time('vista previa', () => c.bulk.reclassify({ ...input, dryRun: true }));
  const m = await time('cambiar', () => c.bulk.reclassify(input));
  expect(m.value).toEqual(dry.value);
  expect(m.value).toMatchObject({ matched: N, changed: N, unchanged: 0 });
  expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
  const back = await time('deshacer', () => c.bulk.revert(m.auditActionId!));
  expect(back.value.changed).toBe(N);
  expect((await time('verificar', () => c.integrity.verify(ws))).ok).toBe(true);
  console.info(`bulk ${N}: ${Object.entries(times).map(([k, v]) => `${k} ${v} ms`).join(' · ')}`);
  for (const ms of Object.values(times)) expect(ms).toBeLessThan(BUDGET_MS);
}, 60_000);

it(`${N} movimientos: fecha, otra cuenta y anular`, async () => {
  const c = h.cuadra;
  const other = (await c.accounts.create({ workspaceId: ws, name: 'Caja', type: 'cash' })).value.id;
  const times: Record<string, number> = {};
  const run = async (name: string, fn: () => Promise<{ value: { changed: number }; auditActionId: Id | null }>) => {
    const t0 = cpuNow();
    const m = await fn();
    times[name] = Math.round(cpuNow() - t0);
    expect(m.value.changed).toBe(N);
    return m.auditActionId!;
  };
  const all = { workspaceId: ws, select: { filter: { status: 'active' as const } } };
  const date = await run('fecha', () => c.bulk.move({ ...all, change: { op: 'date', date: '2026-06-02' } }));
  await run('deshacer fecha', () => c.bulk.revert(date));
  const account = await run('cuenta', () => c.bulk.move({ ...all, change: { op: 'account', accountId: other } }));
  await run('deshacer cuenta', () => c.bulk.revert(account));
  const gone = await run('anular', () => c.bulk.move({ ...all, change: { op: 'void' } }));
  await run('deshacer anular', () => c.bulk.revert(gone));
  console.info(`bulk.move ${N}: ${Object.entries(times).map(([k, v]) => `${k} ${v} ms`).join(' · ')}`);
  for (const ms of Object.values(times)) expect(ms).toBeLessThan(BUDGET_MS);
}, 120_000);
