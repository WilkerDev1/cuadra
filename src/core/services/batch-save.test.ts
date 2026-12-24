// El lote por dentro: sumar como el papel y no perder nada (ARCHITECTURE.md 3.5).
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { MAX_MINOR } from '../money';
import type { Id } from '../types';
import type { BatchInput, BatchRow, BatchSaveResult } from './batch-save';
import { archiveAccount, balanceOf, codeOf, countRows, seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';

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
  category = await seedField(t, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Compras', 'Luz'] });
});

const input = (rows: BatchRow[], extra: Partial<BatchInput> = {}): BatchInput => ({
  workspaceId: ws, accountId: cash, kind: 'expense', date: '2026-06-14', label: 'Gastos del día', rows, ...extra,
});
const save = async (rows: BatchRow[], extra: Partial<BatchInput> = {}) => (await t.cuadra.batches.save(input(rows, extra))).value;
const saved = (r: BatchSaveResult) => {
  if (r.status !== 'saved') throw new Error(r.status);
  return r;
};
const paperOf = async (batchId: Id) => (await t.cuadra.batches.get(batchId)).paper;
const warnings = async () => (await t.cuadra.attention.list(ws)).filter((i) => i.kind === 'batch_unbalanced').map((i) => i.amountMinor);
const spend = (amount: number, description = 'Algo', extra: Partial<BatchRow> = {}): BatchRow => ({ amount, description, ...extra });

describe('guardar a medias no pierde nada', () => {
  it('entra lo bueno, lo demás vuelve con su fila y su motivo, también lo que solo se sabe al escribir', async () => {
    const old = await seedAccount(t, ws, { name: 'Vieja' });
    await t.cuadra.closings.close(ws, { throughDate: '2026-05-31' });
    await archiveAccount(t, old);
    const events: string[][] = [];
    t.cuadra.subscribe((e) => events.push(e.tables));
    const r = saved(
      await save(
        [
          spend(100, 'Hielo'),
          spend(200, 'De un mes cerrado', { date: '2026-05-10' }),
          spend(300, 'De una cuenta archivada', { accountId: old }),
          { amount: '10,5,x', description: 'Ilegible' },
          spend(400, ''),
          { amount: '', description: '' },
          spend(500, 'Pan'),
        ],
        { controlTotalMinor: 1_500, acceptControlMismatch: true },
      ),
    );
    expect(r.savedRowIndexes).toEqual([0, 6]);
    expect(r.rows.map((c) => [c.index, c.state, c.error ?? c.missing?.join()])).toEqual([
      [1, 'error', 'period_closed'],
      [2, 'error', 'account_archived'],
      [3, 'error', 'not_a_number'],
      [4, 'incomplete', 'description'],
    ]);
    expect(await countRows(t.driver, 'batches')).toBe(1);
    expect(await countRows(t.driver, 'transactions')).toBe(2);
    expect(await countRows(t.driver, 'audit_log', "message = 'audit.batch.capture'")).toBe(1);
    expect(events.filter((x) => x.includes('transactions'))).toHaveLength(1);
    // El control se compara con lo guardado y se dice: aunque se dijo que sí, quedaron filas fuera.
    expect(await paperOf(r.batchId)).toMatchObject({ sumMinor: 600, differenceMinor: -900, accepted: false });
    expect(await warnings()).toEqual([-900]);
  });

  it('completar añade al mismo lote, y al final cuadra', async () => {
    const first = saved(await save([spend(100), spend(200, '')], { controlTotalMinor: 300 }));
    expect(await warnings()).toEqual([-200]);
    const more = saved(await save([spend(200, 'Ya con concepto')], { batchId: first.batchId, controlTotalMinor: 999, date: '2026-06-15' }));
    expect(more).toMatchObject({ batchId: first.batchId, appended: true });
    expect(await countRows(t.driver, 'batches')).toBe(1);
    // El total es del papel: al completar no se cambia.
    expect(await paperOf(first.batchId)).toMatchObject({ sumMinor: 300, controlMinor: 300, differenceMinor: 0 });
    expect(await warnings()).toEqual([]);
    expect(await balanceOf(t.driver, cash)).toBe(-300);

    const [last] = (await t.cuadra.audit.list(ws, {})).items;
    expect(last).toMatchObject({ action: 'batch_create', message: 'audit.batch.append', batchId: first.batchId, params: { count: 1, sumMinor: 200, label: 'Gastos del día' } });
    // Cada movimiento cuenta solo lo que le pasó a él.
    const ids = (await t.driver.all<{ id: Id }>('SELECT id FROM transactions ORDER BY seq')).map((x) => x.id);
    expect((await t.cuadra.transactions.history(ids[0]!)).map((e) => e.message)).toEqual(['audit.batch.capture']);
    expect((await t.cuadra.transactions.history(ids[1]!)).map((e) => e.message)).toEqual(['audit.batch.append']);
    expect(await t.cuadra.integrity.verify(ws)).toMatchObject({ ok: true, problems: [] });
  });

  it('si el lote que se iba a completar ya no tiene movimientos, nace otro con su nombre y su total', async () => {
    const first = saved(await save([spend(100)], { controlTotalMinor: 300, acceptControlMismatch: true }));
    await t.cuadra.batches.void(first.batchId);
    const again = saved(await save([spend(300)], { batchId: first.batchId, label: 'otro nombre' }));
    expect(again.appended).toBe(false);
    expect(again.batchId).not.toBe(first.batchId);
    expect(await t.cuadra.batches.get(again.batchId)).toMatchObject({ label: 'Gastos del día', controlTotalMinor: 300, activeCount: 1 });
  });

  it('no se completa un lote de otro espacio ni uno que no es de captura', async () => {
    const other = await seedWorkspace(t, { name: 'Otro' });
    const foreign = await seedAccount(t, other);
    const theirs = saved((await t.cuadra.batches.save({ workspaceId: other, accountId: foreign, kind: 'expense', date: '2026-06-14', rows: [spend(1)] })).value);
    expect(await codeOf(t.cuadra.batches.save(input([spend(1)], { batchId: theirs.batchId })))).toBe('workspace_mismatch');
    const imported = await t.cuadra.transactions.createMany({
      workspaceId: ws, batch: { source: 'import', accountId: cash, label: 'banco.csv' },
      drafts: [{ accountId: cash, kind: 'expense', amountMinor: 1, date: '2026-06-01', description: 'x' }],
      audit: { action: 'import', message: 'audit.batch.import' },
    });
    expect(await codeOf(t.cuadra.batches.save(input([spend(1)], { batchId: imported.value.batchId })))).toBe('not_found');
  });

  it('lo guardado sale del borrador en la misma transacción, y lo que queda recuerda su lote', async () => {
    const line = (minor: number, description: string) => ({ minor, description, values: {} });
    await t.cuadra.settings.setWs(ws, 'capture.draft', { keypad: { accountId: cash, kind: 'expense', control: '', lines: [line(100, 'a'), line(200, ''), line(300, 'c')] } });
    const r = saved(await save([spend(100, 'a'), spend(200, ''), spend(300, 'c')], { draft: { slot: 'keypad', rows: [0, 1, 2] } }));
    expect((await t.cuadra.settings.getWs(ws, 'capture.draft')).keypad).toMatchObject({ batchId: r.batchId, lines: [{ minor: 200 }] });
    saved(await save([spend(200, 'b')], { batchId: r.batchId, draft: { slot: 'keypad', rows: [0] } }));
    expect(await t.cuadra.settings.getWs(ws, 'capture.draft')).toEqual({});
  });
});

describe('el total de control', () => {
  it('un lote nuevo que no cuadra ni con lo que falta por arreglar no se guarda sin decir que sí', async () => {
    const r = await save([spend(100), spend(200, '')], { controlTotalMinor: 900 });
    expect(r).toMatchObject({ status: 'control_mismatch', sumMinor: 300, controlTotalMinor: 900, differenceMinor: -600 });
    expect(await countRows(t.driver, 'transactions')).toBe(0);
    expect(await countRows(t.driver, 'audit_log')).toBe(0);
  });

  it('en una mezcla se compara con entradas menos salidas, y una transferencia con su signo en la cuenta del lote', async () => {
    const rows: BatchRow[] = [
      { kind: 'income', amount: 10_000, description: 'Ventas' },
      spend(1_000, 'Hielo'),
      { kind: 'transfer', amount: 4_000, toAccountId: bank, description: 'Depósito' },
      { kind: 'transfer', amount: 500, accountId: bank, toAccountId: cash, description: 'Reposición' },
    ];
    const r = saved(await save(rows, { controlTotalMinor: 5_500 }));
    expect(await paperOf(r.batchId)).toMatchObject({ rule: 'net', sumMinor: 5_500, sense: 'mixed', differenceMinor: 0, inMinor: 10_500, outMinor: 5_000 });
    expect(await balanceOf(t.driver, cash)).toBe(5_500);
    expect(await balanceOf(t.driver, bank)).toBe(3_500);
  });

  it('un papel con dos totales se puede comprobar solo con las entradas o solo con las salidas', async () => {
    const rows: BatchRow[] = [{ kind: 'income', amount: 10_000, description: 'Ventas' }, spend(1_000, 'Hielo'), spend(500, 'Pan')];
    const out = saved(await save(rows, { mode: 'out', controlTotalMinor: 1_500 }));
    expect(await paperOf(out.batchId)).toMatchObject({ rule: 'out', sumMinor: 1_500, differenceMinor: 0 });
    const inn = saved(await save(rows, { mode: 'in', controlTotalMinor: 10_000 }));
    expect(await paperOf(inn.batchId)).toMatchObject({ rule: 'in', sumMinor: 10_000, differenceMinor: 0 });
    expect(await warnings()).toEqual([]);
  });

  it('una mezcla en la que salió más de lo que entró admite su total en negativo', async () => {
    const r = saved(await save([{ kind: 'income', amount: 100, description: 'a' }, spend(700, 'b')], { controlTotalMinor: -600 }));
    expect(await t.cuadra.batches.get(r.batchId)).toMatchObject({ controlTotalMinor: -600, paper: { sumMinor: -600, differenceMinor: 0 } });
    expect(await codeOf(t.cuadra.batches.save(input([spend(1)], { mode: 'out', controlTotalMinor: -1 })))).toBe('invalid_amount');
  });

  it('los lotes guardados antes del modo comprueban como entonces', async () => {
    const r = saved(await save([{ kind: 'income', amount: 1_000, description: 'a' }, spend(300, 'b')], { controlTotalMinor: 1_300, acceptControlMismatch: true }));
    await t.driver.run('UPDATE batches SET meta = NULL, control_mismatch_accepted = 0 WHERE id = ?', [r.batchId]);
    expect(await paperOf(r.batchId)).toMatchObject({ rule: 'unsigned', sumMinor: 1_300, differenceMinor: 0 });
    expect(await warnings()).toEqual([]);
  });

  it('un descuadre aceptado antes de que se anotara la suma sigue callado hasta que la suma cambie', async () => {
    const r = saved((await t.cuadra.batches.save(input([spend(100), spend(200)], { controlTotalMinor: 900, acceptControlMismatch: true }))).value);
    await t.driver.run('UPDATE batches SET meta = NULL WHERE id = ?', [r.batchId]);
    expect(await warnings()).toEqual([]);
    const row = (await t.driver.get<{ id: Id }>('SELECT id FROM transactions WHERE amount_minor = 200'))!.id;
    await t.cuadra.transactions.void(row);
    expect(await warnings()).toEqual([-800]);
  });

  it('al completar, aceptar el descuadre vale para la suma que queda', async () => {
    const r = saved(await save([spend(100)], { controlTotalMinor: 1_000, acceptControlMismatch: true }));
    saved(await save([spend(200)], { batchId: r.batchId }));
    expect(await warnings()).toEqual([-700]);
    saved(await save([spend(300)], { batchId: r.batchId, acceptControlMismatch: true }));
    expect(await warnings()).toEqual([]);
    expect(await t.cuadra.batches.get(r.batchId)).toMatchObject({ controlMismatchAccepted: true, paper: { sumMinor: 600 } });
  });
});

describe('ensayar: «Cuadra» solo cuando es verdad', () => {
  const preview = (rows: BatchRow[], extra: Partial<BatchInput> = {}) => t.cuadra.batches.preview(input(rows, extra));

  it('cuenta lo listo, lo incompleto, lo que tiene error y lo propuesto, y con algo de eso no cuadra', async () => {
    await t.cuadra.settings.setWs(ws, 'capture.required', [category.id]);
    const withCategory = { values: { [category.id]: { type: 'list' as const, optionId: category.options['Compras']! } } };
    const p = await preview(
      [spend(100, 'a', withCategory), spend(200, 'sin categoría'), spend(300, 'b', { ...withCategory, date: 'ayer' as never }), spend(400, 'c', { ...withCategory, proposed: true }), { description: 'sin monto' }, {}],
      { controlTotalMinor: 100 },
    );
    expect(p).toMatchObject({ paper: { sumMinor: 100 }, differenceMinor: 0, squared: false, counts: { ready: 1, incomplete: 1, noAmount: 1, error: 1, proposed: 1 }, hint: null });
    expect(p.rows.map((r) => r.state)).toEqual(['ready', 'incomplete', 'error', 'proposed', 'incomplete', 'blank']);
    expect(p.rows[1]!.missing).toEqual([`field:${category.id}`]);
    expect((await preview([spend(100, 'a', withCategory)], { controlTotalMinor: 100 })).squared).toBe(true);
    // Lo que la pantalla retiene sin mandar (una foto sin datos) tampoco deja decirlo.
    expect((await preview([spend(100, 'a', withCategory)], { controlTotalMinor: 100, leftOut: 1 })).squared).toBe(false);
    // Sin filas no «cuadra» un total de cero, y sin total no hay nada que cuadrar.
    expect((await preview([], { controlTotalMinor: 0 })).squared).toBe(false);
    expect((await preview([spend(100, 'a', withCategory)])).squared).toBe(false);
    expect(await countRows(t.driver, 'transactions')).toBe(0);
  });

  it('una propuesta ni suma ni se guarda hasta confirmarla', async () => {
    const r = saved(await save([spend(100, 'Hielo'), spend(5_000, 'Renta', { proposed: true })], { controlTotalMinor: 100 }));
    expect(r.savedRowIndexes).toEqual([0]);
    expect(r.rows).toMatchObject([{ index: 1, state: 'proposed', amountMinor: 5_000 }]);
    expect(r.rowErrors).toEqual([]);
    expect(await paperOf(r.batchId)).toMatchObject({ sumMinor: 100 });
    expect(await save([spend(5_000, 'Renta', { proposed: true })])).toMatchObject({ status: 'nothing_to_save' });
  });

  it('da la pista solo si hay una explicación, también al completar', async () => {
    const rows = [spend(100_000, 'Agua'), spend(460_000, 'Arroz y habichuelas'), spend(7_700, 'Pan')];
    expect((await preview(rows, { controlTotalMinor: 747_700 })).hint).toEqual({ kind: 'swap', index: 1, amountMinor: 460_000, suggestedMinor: 640_000 });
    const first = saved(await save([rows[0]!], { controlTotalMinor: 747_700, acceptControlMismatch: true }));
    const p = await preview([rows[1]!, rows[2]!], { batchId: first.batchId });
    expect(p).toMatchObject({ paper: { sumMinor: 567_700 }, differenceMinor: -180_000, hint: { kind: 'swap', index: 0 } });
  });

  it('lo que no cabe se marca y no se suma', async () => {
    const p = await preview([spend(MAX_MINOR, 'a'), spend(1, 'b')]);
    expect(p.rows.map((r) => r.error ?? r.state)).toEqual(['ready', 'too_large']);
    expect(p.paper.sumMinor).toBe(MAX_MINOR);
  });
});

describe('qué entra en la suma del papel', () => {
  it('el 0.15 % se anota si la persona lo tiene puesto, y no está en el papel', async () => {
    const method = await seedField(t, ws, { key: 'metodo', type: 'list', role: 'payment_method', options: ['Transferencia', 'Efectivo'] });
    await t.driver.run("UPDATE field_options SET key = 'transferencia' WHERE id = ?", [method.options['Transferencia']!]);
    const byTransfer = { values: { [method.id]: { type: 'list' as const, optionId: method.options['Transferencia']! } } };
    const rows = [spend(1_000_000, 'Proveedor', byTransfer), spend(50_000, 'Con efectivo'), spend(20_000, 'Sin cargo', { ...byTransfer, transferTax: false })];
    const tax = { transferTax: { label: '{rate} % por transferencia' }, accountId: bank };
    // Sin la costumbre puesta, nada.
    expect((await t.cuadra.batches.preview(input(rows, tax))).rows[0]!.transferTax).toBeUndefined();
    await t.cuadra.settings.setWs(ws, 'capture.transferTax', 'on');
    const p = await t.cuadra.batches.preview(input(rows, { ...tax, controlTotalMinor: 1_070_000 }));
    expect(p.rows.map((r) => r.transferTax?.amountMinor)).toEqual([1_500, undefined, undefined]);
    expect(p).toMatchObject({ paper: { sumMinor: 1_070_000 }, squared: true });
    const r = saved(await save(rows, { ...tax, controlTotalMinor: 1_070_000 }));
    expect(await paperOf(r.batchId)).toMatchObject({ sumMinor: 1_070_000, differenceMinor: 0 });
    expect(await balanceOf(t.driver, bank)).toBe(-1_071_500);
    expect(await t.driver.get('SELECT description FROM transactions WHERE amount_minor = 1500')).toEqual({ description: '0.15 % por transferencia' });
    expect(await warnings()).toEqual([]);
    // Desde la caja no hay cargo.
    expect((await t.cuadra.batches.preview(input(rows, { ...tax, accountId: cash }))).rows[0]!.transferTax).toBeUndefined();
  });

  it('dividir una compra del lote no cambia lo que suma, y la propina ya va en el monto', async () => {
    const r = saved(await save([spend(1_000, 'Cena con propina')], { controlTotalMinor: 1_000 }));
    const id = (await t.driver.get<{ id: Id }>('SELECT id FROM transactions'))!.id;
    await t.cuadra.transactions.split(id, { parts: [{ amountMinor: 600 }, { amountMinor: 400 }] });
    expect(await paperOf(r.batchId)).toMatchObject({ sumMinor: 1_000, differenceMinor: 0 });
    expect(await warnings()).toEqual([]);
  });

  it('un monto en otra moneda no se entiende: no entra ni se suma', async () => {
    const p = await t.cuadra.batches.preview(input([{ amount: 'US$ 40', description: 'Dominio' }, spend(100, 'b')]));
    expect(p.rows[0]).toMatchObject({ state: 'error', error: 'not_a_number' });
    expect(p.paper.sumMinor).toBe(100);
  });
});
