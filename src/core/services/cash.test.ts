// Arqueo: saldo esperado, total o desglose, diferencia y ajuste.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { denominationsOf } from '../denominations';
import type { Account, Workspace } from '../types';

let t: TestCuadra;
let ws: Workspace;
let caja: Account;

beforeEach(async () => {
  t = await createTestCuadra();
  ws = (await t.cuadra.workspaces.create({ name: 'Colmado', currency: { code: 'DOP', minorDigits: 2 } })).value;
  caja = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Caja', type: 'cash', opening: { amountMinor: 350_000, direction: 'in', date: '2026-01-01' } })).value;
});
afterEach(async () => {
  await t.driver.close();
});

describe('denominaciones', () => {
  it('DOP, USD y EUR, según los decimales del libro; el resto, solo total', () => {
    expect(denominationsOf({ code: 'DOP', minorDigits: 2 })?.map((d) => d.valueMinor / 100)).toEqual([2000, 1000, 500, 200, 100, 50, 25, 10, 5, 1]);
    expect(denominationsOf({ code: 'DOP', minorDigits: 0 })?.map((d) => [d.valueMinor, d.kind]).slice(5, 7)).toEqual([[50, 'bill'], [25, 'coin']]);
    expect(denominationsOf({ code: 'USD', minorDigits: 0 })?.at(-1)).toEqual({ valueMinor: 1, kind: 'bill' }); // sin centavos no hay monedas
    expect(denominationsOf({ code: 'EUR', minorDigits: 3 })?.at(-1)).toEqual({ valueMinor: 10, kind: 'coin' });
    expect(denominationsOf({ code: 'JPY', minorDigits: 0 })).toBeNull();
    expect(denominationsOf({ code: 'constructor', minorDigits: 2 })).toBeNull();
  });
});

describe('esperado', () => {
  it('lo activo hasta hoy: ni anulados ni fechas futuras', async () => {
    const add = (kind: 'income' | 'expense', amountMinor: number, date: string) => t.cuadra.transactions.create({ accountId: caja.id, kind, amountMinor, date, description: 'x' });
    await add('income', 100, '2026-06-15');
    await add('expense', 30, '2026-06-14');
    await add('income', 999, '2026-06-16');
    await t.cuadra.transactions.void((await add('income', 5_000, '2026-06-01')).value.id);
    const e = await t.cuadra.cash.expected(caja.id);
    expect(e).toMatchObject({ accountId: caja.id, date: '2026-06-15', expectedMinor: 350_070, last: null });
    expect(e.denominations).toHaveLength(10);
    await expect(t.cuadra.cash.expected('nada')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('contar', () => {
  it('por piezas: suma, ordena, junta repetidas y quita las vacías', async () => {
    const m = await t.cuadra.cash.count({
      accountId: caja.id, note: ' turno de la tarde ',
      breakdown: [{ valueMinor: 10_000, quantity: 3 }, { valueMinor: 200_000, quantity: 1 }, { valueMinor: 10_000, quantity: 2 }, { valueMinor: 100, quantity: 0 }],
    });
    expect(m.value).toMatchObject({
      date: '2026-06-15', expectedMinor: 350_000, countedMinor: 250_000, differenceMinor: -100_000, note: 'turno de la tarde', adjustmentTransactionId: null,
      breakdown: [{ valueMinor: 200_000, quantity: 1 }, { valueMinor: 10_000, quantity: 5 }],
    });
    expect(await t.cuadra.cash.last(caja.id)).toEqual(m.value);
    expect((await t.cuadra.cash.expected(caja.id)).last).toEqual(m.value);
    expect((await t.cuadra.cash.expected(caja.id)).expectedMinor).toBe(350_000); // sin ajuste, el libro no cambia
  });

  it('con ajuste: un movimiento de verdad, en la misma acción del historial', async () => {
    const cat = (await t.cuadra.fields.create({ workspaceId: ws.id, label: 'Categoría', type: 'list', options: [{ label: 'Faltantes' }] })).value;
    const m = await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 349_000, note: 'faltan 10', adjustment: { values: { [cat.id]: { type: 'list', optionId: cat.options[0]!.id } } } });
    const tx = await t.cuadra.transactions.get(m.value.adjustmentTransactionId!);
    expect(tx).toMatchObject({ kind: 'expense', amountMinor: 1_000, date: '2026-06-15', description: 'Ajuste de arqueo', notes: 'faltan 10', accountId: caja.id });
    expect((await t.cuadra.cash.expected(caja.id)).expectedMinor).toBe(349_000);
    const items = (await t.cuadra.audit.list(ws.id, { actions: ['count', 'create'] })).items.filter((e) => e.entityType !== 'field' && e.entityType !== 'account' && e.entityType !== 'workspace');
    expect(items[0]).toMatchObject({ id: m.auditActionId, action: 'count', message: 'audit.cash.adjusted', accountId: caja.id, params: { differenceMinor: -1_000, seq: tx.seq } });
    expect(items[0]!.changes.map((c) => c.entityId)).toEqual([m.value.id, tx.id]);
    expect((await t.cuadra.integrity.verify(ws.id)).ok).toBe(true);

    const more = await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 349_500, adjustment: { description: 'Sobrante' } });
    expect(await t.cuadra.transactions.get(more.value.adjustmentTransactionId!)).toMatchObject({ kind: 'income', amountMinor: 500, description: 'Sobrante' });
    const exact = await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 349_500, adjustment: {} });
    expect(exact.value).toMatchObject({ differenceMinor: 0, adjustmentTransactionId: null });
    expect((await t.cuadra.cash.list(ws.id)).map((c) => c.differenceMinor)).toEqual([0, 500, -1_000]);
    expect(await t.cuadra.cash.list(ws.id, { accountId: caja.id, limit: 1 })).toEqual([exact.value]);
  });

  it('una caja en negativo también se puede contar', async () => {
    await t.cuadra.transactions.create({ accountId: caja.id, kind: 'expense', amountMinor: 400_000, date: '2026-06-01', description: 'x' });
    expect((await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 0 })).value).toMatchObject({ expectedMinor: -50_000, differenceMinor: 50_000 });
  });

  it('rechaza lo que no se puede contar y no deja nada', async () => {
    const c = t.cuadra.cash;
    const bad: Array<Parameters<typeof c.count>[0]> = [
      { accountId: caja.id },
      { accountId: caja.id, countedMinor: -1 },
      { accountId: caja.id, countedMinor: 1.5 },
      { accountId: caja.id, breakdown: [{ valueMinor: 0, quantity: 1 }] },
      { accountId: caja.id, breakdown: [{ valueMinor: 100, quantity: -1 }] },
      { accountId: caja.id, breakdown: [{ valueMinor: 100, quantity: 0.5 }] },
      { accountId: caja.id, countedMinor: 5, breakdown: [{ valueMinor: 100, quantity: 1 }] },
    ];
    for (const input of bad) await expect(c.count(input), JSON.stringify(input)).rejects.toMatchObject({ code: 'invalid_amount' });
    await t.cuadra.closings.close(ws.id, { throughDate: '2026-06-15' });
    await expect(c.count({ accountId: caja.id, countedMinor: 5, adjustment: {} })).rejects.toMatchObject({ code: 'period_closed', details: { throughDate: '2026-06-15' } });
    expect(await c.list(ws.id)).toEqual([]);
    await c.count({ accountId: caja.id, countedMinor: 5 }); // contar sin ajustar no toca el periodo cerrado
    await t.cuadra.accounts.archive(caja.id);
    await expect(c.count({ accountId: caja.id, countedMinor: 5 })).rejects.toMatchObject({ code: 'account_archived' });
  });
});

describe('buscar la diferencia', () => {
  const add = (kind: 'income' | 'expense', amountMinor: number, description = 'x', date = '2026-06-15') =>
    t.cuadra.transactions.create({ accountId: caja.id, kind, amountMinor, date, description }).then((m) => m.value.id);
  const explain = (d: number) => t.cuadra.cash.explain(caja.id, d);
  const later = (iso: string) => t.clock.set(iso);

  it('solo mira lo anotado desde el último conteo', async () => {
    await add('income', 8_500, 'Antes');
    await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 358_500 });
    later('2026-06-16T12:00:00Z');
    const after = await add('income', 8_500, 'Venta suelta', '2026-06-14'); // fecha vieja, anotado hoy
    const e = await explain(-8_500);
    expect(e).toMatchObject({ since: '2026-06-15', carriedMinor: null, recentCount: 1 });
    expect(e.clues).toEqual([{ why: 'same', movement: { id: after, seq: 3, date: '2026-06-14', kind: 'income', description: 'Venta suelta', amountMinor: 8_500 } }]);
    expect(e.recent.map((m) => m.id)).toEqual([after]);
  });

  it('falta: una entrada que sobra, una repetida o una anotada al revés', async () => {
    const sale = await add('income', 8_500, 'Venta');
    const twin = await add('income', 8_500, ' venta ');
    const alone = await add('income', 8_500, 'Otra cosa');
    const reversed = await add('income', 4_250, 'Hielo'); // era una salida: quitarla y volver a ponerla mueve el doble
    await add('expense', 8_500, 'Pago'); // esta explicaría que sobrara
    const e = await explain(-8_500);
    expect(e.clues.map((c) => [c.why, c.movement.id])).toEqual([['repeated', twin], ['opposite', reversed], ['same', alone]]);
    expect(e.recent.at(-1)!.id).toBe(sale);
    expect((await explain(8_500)).clues.map((c) => c.movement.description)).toEqual(['Pago']);
    expect((await explain(-4_251)).clues).toEqual([]);
    expect((await explain(0)).clues).toEqual([]);
  });

  it('una diferencia que se dejó en el conteo anterior sigue ahí', async () => {
    await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 349_000 });
    expect(await explain(-1_000)).toMatchObject({ since: '2026-06-15', carriedMinor: -1_000, clues: [], recentCount: 0 });
    later('2026-06-15T13:00:00Z');
    await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 349_000, adjustment: {} });
    expect((await explain(-1_000)).carriedMinor).toBeNull();
  });

  it('sin conteo anterior mira el último mes; nunca el saldo inicial, lo anulado ni lo futuro', async () => {
    await add('income', 700, 'Vieja', '2026-05-01');
    const recent = await add('income', 700, 'Nueva', '2026-05-20');
    await add('income', 700, 'Futura', '2026-06-20');
    await t.cuadra.transactions.void(await add('income', 700, 'Anulada'));
    const e = await explain(-700);
    expect([e.since, e.recentCount, e.clues.map((c) => c.movement.id)]).toEqual([null, 1, [recent]]);
    expect((await explain(-350_000)).clues).toEqual([]);
    await expect(t.cuadra.cash.explain('nada', 1)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('un conteo suelto y lo que se lleva al banco', () => {
  it('se abre por su id', async () => {
    const m = await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 350_000 });
    expect(await t.cuadra.cash.get(m.value.id)).toEqual(m.value);
    await expect(t.cuadra.cash.get('nada')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('recuerda el fondo que quedó la última vez, y calla si ya se llevó', async () => {
    const deposit = () => t.cuadra.cash.deposit(caja.id);
    expect(await deposit()).toBeNull(); // no hay a dónde
    const banco = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Banco', type: 'bank' })).value;
    expect(await deposit()).toBeNull(); // no se ha contado
    await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 350_000 });
    expect(await deposit()).toEqual({ toAccountId: banco.id, countedMinor: 350_000, keptMinor: null }); // primera vez: no se sabe el fondo
    t.clock.set('2026-06-15T12:10:00Z');
    const move = (amountMinor: number) => t.cuadra.transactions.createTransfer({ fromAccountId: caja.id, toAccountId: banco.id, amountMinor, date: '2026-06-15', description: 'Al banco' });
    await move(300_000); // queda un fondo de 500.00
    expect(await deposit()).toBeNull();
    t.clock.set('2026-06-16T12:00:00Z');
    await t.cuadra.transactions.create({ accountId: caja.id, kind: 'income', amountMinor: 700_000, date: '2026-06-16', description: 'Ventas' });
    await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 750_000 });
    expect(await deposit()).toEqual({ toAccountId: banco.id, countedMinor: 750_000, keptMinor: 50_000 });
    t.clock.set('2026-06-17T12:00:00Z');
    await t.cuadra.transactions.create({ accountId: caja.id, kind: 'expense', amountMinor: 710_000, date: '2026-06-17', description: 'Compra' });
    await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 40_000 });
    expect(await deposit()).toBeNull(); // no llega al fondo
    await t.cuadra.accounts.archive(banco.id);
    t.clock.set('2026-06-18T12:00:00Z');
    await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 90_000 });
    expect(await deposit()).toBeNull();
  });
});

describe('cerrar el día', () => {
  const day = '2026-06-15';
  let ventas: string;
  let banco: Account;
  beforeEach(async () => {
    const category = (await t.cuadra.fields.create({ workspaceId: ws.id, label: 'Categoría', type: 'list', role: 'category', options: [{ label: 'Ventas', appliesTo: 'in' }] })).value;
    ventas = category.options[0]!.id;
    banco = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Banco', type: 'bank' })).value;
    // Fondo de 2,000.00 ya contado.
    await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 200_000, adjustment: {} });
    t.clock.set('2026-06-15T20:00:00Z');
  });
  const move = (kind: 'income' | 'expense', amountMinor: number, extra: object = {}) =>
    t.cuadra.transactions.create({ accountId: caja.id, kind, amountMinor, date: day, description: 'x', ...extra });

  it('la venta es lo que sobra, con lo que salió, lo fiado que se cobró y lo ya anotado a la vista', async () => {
    const pan = (await move('expense', 150_000)).value;
    const ana = (await t.cuadra.debts.create({ workspaceId: ws.id, side: 'owed', name: 'Ana', initial: { amountMinor: 90_000, date: day } })).value.id;
    await t.cuadra.debts.addPayment(ana, { accountId: caja.id, amountMinor: 50_000, date: day });
    const abono = (await t.cuadra.queries.listTransactions(ws.id, { filter: { debtId: ana } })).items[0]!.id;
    expect(await t.cuadra.cash.compare(caja.id, 900_000)).toEqual({
      accountId: caja.id, expectedMinor: 100_000, countedMinor: 900_000, differenceMinor: 800_000,
      day: {
        from: day, through: day, saleMinor: 800_000, totalSaleMinor: 800_000, startedMinor: 200_000, soldMinor: 0, soldCount: 0,
        collectedMinor: 50_000, otherInMinor: 0, outMinor: 150_000, movedMinor: 0, usual: true,
        // Con qué se abre cada cifra: los movimientos que la suman.
        ids: { sold: null, collected: [abono], other: null, out: [pan.id], moved: null },
      },
    });
    // Vendió además una libra anotada, llevó dinero al banco y le devolvieron un cambio.
    await move('income', 10_000, { values: { [(await t.cuadra.fields.list(ws.id))[0]!.id]: { type: 'list', optionId: ventas } } });
    await move('income', 3_000);
    await t.cuadra.transactions.createTransfer({ fromAccountId: caja.id, toAccountId: banco.id, amountMinor: 60_000, date: day, description: 'Al banco' });
    expect((await t.cuadra.cash.compare(caja.id, 853_000)).day).toMatchObject({
      saleMinor: 800_000, totalSaleMinor: 810_000, startedMinor: 200_000, soldMinor: 10_000, soldCount: 1, collectedMinor: 50_000, otherInMinor: 3_000, outMinor: 150_000, movedMinor: 60_000,
      usual: false, // aquí sí se anotan ventas
    });
    expect((await t.cuadra.cash.compare(caja.id, 53_000)).day).toBeNull(); // justo
    expect((await t.cuadra.cash.compare(caja.id, 1)).day).toBeNull(); // falta
  });

  it('se anota en Ventas, la caja queda contada sin diferencia ni señal, y lo del banco va en el mismo paso', async () => {
    const m = await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 1_000_000, mode: 'day_sales', otherSales: { accountId: banco.id, amountMinor: 120_000 } });
    expect(m.value).toMatchObject({ mode: 'day_sales', expectedMinor: 1_000_000, countedMinor: 1_000_000, differenceMinor: 0 });
    const sale = await t.cuadra.transactions.get(m.value.adjustmentTransactionId!);
    expect(sale).toMatchObject({ kind: 'income', amountMinor: 800_000, description: 'Venta del día', date: day });
    expect(Object.values(sale.values)).toEqual([{ type: 'list', optionId: ventas }]);
    const [other] = (await t.cuadra.queries.listTransactions(ws.id, { filter: { accountIds: [banco.id] } })).items;
    expect(m.movementIds).toEqual([sale.id, other!.id]);
    expect(other).toMatchObject({ kind: 'income', amountMinor: 120_000, description: 'Venta del día' });
    expect((await t.cuadra.signals.list(ws.id)).filter((s) => s.rule === 'count_difference' && s.cashCountId === m.value.id)).toEqual([]);
    const [entry] = (await t.cuadra.audit.list(ws.id, { actions: ['count'] })).items;
    expect(entry).toMatchObject({ id: m.auditActionId, message: 'audit.cash.sold', params: { saleMinor: 800_000, differenceMinor: 0, seq: sale.seq } });
    expect((await t.cuadra.integrity.verify(ws.id)).ok).toBe(true);
    // Mañana ya se sabe que aquí se cierra así.
    t.clock.set('2026-06-17T20:00:00Z');
    expect((await t.cuadra.cash.compare(caja.id, 1_000_500)).day).toMatchObject({ from: '2026-06-16', through: '2026-06-17', saleMinor: 500, usual: true });
  });

  it('si falta, no se inventa una venta; y sin categoría de ventas no hay venta que deducir', async () => {
    const m = await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 190_000, mode: 'day_sales' });
    expect(m.value).toMatchObject({ mode: 'check', differenceMinor: -10_000, adjustmentTransactionId: null });
    expect((await t.cuadra.signals.list(ws.id)).map((s) => s.cashCountId)).toContain(m.value.id);
    await expect(t.cuadra.cash.count({ accountId: caja.id, countedMinor: 300_000, mode: 'day_sales', otherSales: { accountId: caja.id, amountMinor: 1 } })).rejects.toMatchObject({ code: 'invalid_amount' });
    await t.cuadra.fields.deactivateOption(ventas);
    expect((await t.cuadra.cash.compare(caja.id, 300_000)).day).toBeNull();
    await expect(t.cuadra.cash.count({ accountId: caja.id, countedMinor: 300_000, mode: 'day_sales' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(t.cuadra.cash.compare(caja.id, -1)).rejects.toMatchObject({ code: 'invalid_amount' });
  });
});
