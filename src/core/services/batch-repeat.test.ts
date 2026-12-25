// Repetir un lote y saber cuáles se repiten (ARCHITECTURE.md 3.5).
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id } from '../types';
import { batchNameStem, type RepeatRow } from './batch-repeat';
import type { BatchInput, BatchRow } from './batch-save';
import { archiveAccount, codeOf, seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';

let t: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
let category: SeededField;

beforeEach(async () => {
  t = await createTestCuadra();
  ws = await seedWorkspace(t);
  cash = await seedAccount(t, ws, { name: 'Caja' });
  bank = await seedAccount(t, ws, { name: 'Banco', type: 'bank' });
  category = await seedField(t, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Compras', 'Luz', 'Mercado'] });
});

const save = async (rows: BatchRow[], extra: Partial<BatchInput> = {}) => {
  const r = (await t.cuadra.batches.save({ workspaceId: ws, accountId: cash, kind: 'expense', date: '2026-06-14', label: 'Quincena 15 jun', rows, ...extra })).value;
  if (r.status !== 'saved') throw new Error(r.status);
  return r.batchId;
};
const idOf = async (description: string) => (await t.driver.get<{ id: Id }>('SELECT id FROM transactions WHERE description = ? ORDER BY id LIMIT 1', [description]))!.id;
const of = (option: string) => ({ [category.id]: { type: 'list' as const, optionId: category.options[option]! } });

describe('repetir un lote', () => {
  it('trae sus filas en el orden en que se escribieron, con los montos como propuesta y sin lo que era de aquel papel', async () => {
    const ref = await seedField(t, ws, { key: 'referencia', type: 'text', role: 'reference' });
    const method = await seedField(t, ws, { key: 'metodo', type: 'list', role: 'payment_method', options: ['Transferencia'] });
    await t.driver.run("UPDATE field_options SET key = 'transferencia' WHERE id = ?", [method.options['Transferencia']!]);
    await t.cuadra.settings.setWs(ws, 'capture.transferTax', 'on');
    const byTransfer = { [ref.id]: { type: 'text' as const, value: 'B0100000001' }, [method.id]: { type: 'list' as const, optionId: method.options['Transferencia']! } };
    const batch = await save(
      [
        { amount: 1_000_000, description: 'Alquiler', notes: 'el de junio', values: { ...of('Compras'), ...byTransfer } },
        { kind: 'income', amount: 500, description: 'Vuelto' },
        { kind: 'transfer', amount: 700, description: 'A la caja', toAccountId: cash },
        { amount: 900, description: 'Se anula' },
        { amount: 300, description: 'De la caja', accountId: cash },
      ],
      { accountId: bank, transferTax: { label: '{rate} % por transferencia' } },
    );
    // El 0.15 % que cobró el banco está en el lote, pero no se repite: se vuelve a calcular al guardar.
    expect(await t.driver.get('SELECT count(*) AS n FROM transactions WHERE batch_id = ? AND amount_minor = 1500', [batch])).toEqual({ n: 1 });
    await t.cuadra.transactions.void(await idOf('Se anula'));
    const r = await t.cuadra.batches.repeat(batch);
    expect(r).toMatchObject({ batchId: batch, label: 'Quincena 15 jun', accountId: bank, mode: 'net', closed: false, issues: [] });
    expect(r.kind).toBeUndefined();
    expect(r.rows).toEqual<RepeatRow[]>([
      { kind: 'expense', amount: 1_000_000, description: 'Alquiler', proposed: true, issues: [], values: { ...of('Compras'), [method.id]: { type: 'list', optionId: method.options['Transferencia']! } } },
      { kind: 'income', amount: 500, description: 'Vuelto', proposed: true, issues: [] },
      { kind: 'transfer', amount: 700, description: 'A la caja', proposed: true, issues: [], toAccountId: cash },
      { kind: 'expense', amount: 300, description: 'De la caja', proposed: true, issues: [], accountId: cash },
    ]);
    // Puestas tal cual en la pantalla, nada suma ni se guarda hasta confirmarlo.
    const again: BatchInput = { workspaceId: ws, accountId: r.accountId, date: '2026-07-14', label: r.label, rows: r.rows };
    expect(await t.cuadra.batches.preview(again)).toMatchObject({ paper: { sumMinor: 0 }, counts: { proposed: 4, ready: 0 }, squared: false });
    expect((await t.cuadra.batches.save(again)).value.status).toBe('nothing_to_save');
    const confirmed = await t.cuadra.batches.save({ ...again, rows: r.rows.map((row) => ({ ...row, proposed: false })) });
    expect(confirmed.value).toMatchObject({ status: 'saved', savedRowIndexes: [0, 1, 2, 3], rows: [] });
  });

  it('lo que ya no vale no se arrastra, y se dice', async () => {
    const old = await seedAccount(t, ws, { name: 'Vieja' });
    const staff = await seedField(t, ws, { key: 'persona', type: 'list', role: 'contact', options: ['Ana'] });
    const batch = await save(
      [
        { amount: 100, description: 'Fusionada', values: of('Mercado') },
        { amount: 200, description: 'Retirada', values: { ...of('Luz'), [staff.id]: { type: 'list', optionId: staff.options['Ana']! } } },
        { kind: 'transfer', amount: 300, description: 'A la vieja', toAccountId: old },
      ],
      { accountId: bank },
    );
    await t.cuadra.closings.close(ws, { throughDate: '2026-06-14' });
    await t.cuadra.fields.mergeOptions(category.options['Mercado']!, category.options['Compras']!);
    // Con algo anotado a su nombre no se deja retirar desde la app; una desactivada puede venir de un respaldo o de otra vía.
    await t.driver.run('UPDATE field_options SET deactivated_at = ? WHERE id = ?', ['2026-06-14T00:00:00.000Z', staff.options['Ana']!]);
    await archiveAccount(t, old);
    await archiveAccount(t, bank);

    const r = await t.cuadra.batches.repeat(batch, { date: '2026-06-10' });
    expect(r).toMatchObject({ accountId: null, closed: true, issues: [{ what: 'account', accountId: bank }] });
    // Lo cerrado no se reescribe al fusionar: la propuesta ya lleva la de ahora.
    expect(r.rows.map((x) => [x.description, x.values, x.toAccountId, x.accountId])).toEqual([
      ['Fusionada', of('Compras'), undefined, undefined],
      ['Retirada', of('Luz'), undefined, undefined],
      ['A la vieja', undefined, undefined, undefined],
    ]);
    expect(r.rows.map((x) => x.issues)).toEqual([
      [{ what: 'value', reason: 'merged', fieldId: category.id, optionId: category.options['Mercado']!, intoId: category.options['Compras']! }],
      [{ what: 'value', reason: 'inactive', fieldId: staff.id, optionId: staff.options['Ana']! }],
      [{ what: 'to', accountId: old }],
    ]);
    expect((await t.cuadra.batches.repeat(batch, { date: '2026-06-15' })).closed).toBe(false);
  });

  it('las partes de una compra dividida vuelven como filas sueltas que suman lo mismo', async () => {
    const batch = await save([{ amount: 1_000, description: 'Súper' }]);
    await t.cuadra.transactions.split(await idOf('Súper'), { parts: [{ amountMinor: 600 }, { amountMinor: 400 }] });
    const r = await t.cuadra.batches.repeat(batch);
    expect(r.kind).toBe('expense');
    expect(r.rows.map((x) => x.amount)).toEqual([600, 400]);
  });

  it('solo se repite lo anotado a mano', async () => {
    const batch = await save([{ amount: 1, description: 'a' }]);
    await t.driver.run("UPDATE batches SET source = 'import' WHERE id = ?", [batch]);
    expect(await codeOf(t.cuadra.batches.repeat(batch))).toBe('not_found');
    expect(await codeOf(t.cuadra.batches.repeat('no-existe'))).toBe('not_found');
  });
});

describe('qué lotes se repiten', () => {
  it('dos nombres son el mismo si solo cambia de cuándo era', () => {
    for (const label of ['Nómina 15 nov', 'nomina 30 de noviembre', 'Nómina (2) diciembre', 'NÓMINA 2026-12', 'Nómina del 1/12']) expect(batchNameStem(label), label).toBe('nomina');
    expect(batchNameStem('1ra quincena de enero')).toBe('quincena');
    expect(batchNameStem('Compras del mar')).toBe('compras del mar');
    expect(batchNameStem('Lote 27 nov, 14:32')).toBe('');
    expect(batchNameStem('2026-11')).toBe('');
  });

  it('se ofrecen los que hay al menos dos veces, con el nombre y las filas del último', async () => {
    const one = async (label: string, rows = 1) => {
      t.clock.advance(60_000);
      return save(Array.from({ length: rows }, (_, i) => ({ amount: 100 + i, description: `fila ${i}` })), { label });
    };
    await one('Nómina 15 nov');
    await one('Compras 1 nov', 2);
    await one('Lote 27 nov, 14:32');
    await one('Lote 28 nov, 10:00');
    await one('Una sola vez');
    const last = await one('Nómina 30 nov', 3);
    const shop = await one('Compras 30 nov');
    expect(await t.cuadra.batches.recurring(ws)).toEqual([
      { name: 'Compras 30 nov', lastBatchId: shop, times: 2, lastDate: '2026-06-14', rows: 1 },
      { name: 'Nómina 30 nov', lastBatchId: last, times: 2, lastDate: '2026-06-14', rows: 3 },
    ]);
    expect(await t.cuadra.batches.recurring(ws, { limit: 1 })).toHaveLength(1);
    // Anulado entero, ya no cuenta como una vez.
    await t.cuadra.batches.void(last);
    expect((await t.cuadra.batches.recurring(ws)).map((b) => b.name)).toEqual(['Compras 30 nov']);
  });
});
