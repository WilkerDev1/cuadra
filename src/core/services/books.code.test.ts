// El código del paquete del contador: lo que está impreso en los libros sigue siendo lo que dan los libros.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Id } from '../types';
import { booksKit, expense, income, type BooksKit } from '../../test/booksKit';

let k: BooksKit;
beforeEach(async () => {
  k = await booksKit();
  await income(k, 4_000, 'ventas', { date: '2026-05-10' });
  await expense(k, 1_500, 'mercancia', { date: '2026-05-11' });
});
afterEach(() => k.driver.close());

const MAY = { from: '2026-05-01', to: '2026-05-31' };
const issue = async (title = 'Mayo') => k.cuadra.books.issueCode(k.ws, await k.cuadra.books.pack(k.ws, MAY), title);
const account = async (key: string): Promise<Id> => (await k.cuadra.books.catalog(k.ws)).accounts.find((a) => a.systemKey === key)!.id;

describe('código de los libros', () => {
  it('coincide mientras nada cambie, y el mismo paquete da el mismo código', async () => {
    const { code } = await issue();
    expect((await issue()).code).toBe(code);
    expect(await k.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'match', kind: 'report', title: 'Mayo', booksChanged: 0 });
    await income(k, 90, 'ventas', { date: '2026-06-02' });
    expect(await k.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'match', booksChanged: 0 });
  });

  it('un movimiento del periodo lo cambia', async () => {
    const { code } = await issue();
    await income(k, 90, 'ventas', { date: '2026-05-20' });
    expect(await k.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'changed', historyIntact: true, booksChanged: 2 });
  });

  it('un asiento o un enlace mueven los libros sin mover un movimiento: también se nota', async () => {
    const { code } = await issue();
    const [depreciation, accumulated] = [await account('depreciation'), await account('accumulated_depreciation')];
    const { value } = await k.cuadra.books.adjust({ workspaceId: k.ws, date: '2026-05-31', memo: 'Depreciación', lines: [{ ledgerAccountId: depreciation, debitMinor: 300 }, { ledgerAccountId: accumulated, creditMinor: 300 }] });
    const changed = await k.cuadra.integrity.verifyCode(code);
    expect(changed).toMatchObject({ status: 'changed', booksChanged: 2 });
    expect(changed.printed).toEqual(changed.current);
    await k.cuadra.books.voidAdjustment(value.id, 'De prueba');
    expect(await k.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'match', booksChanged: 0 });
    await k.cuadra.books.link({ workspaceId: k.ws, source: 'option_out', sourceId: k.cat['mercancia']!, ledgerAccountId: await account('unclassified_out') });
    expect(await k.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'changed', booksChanged: 2 });
  });

  it('guarda hasta dónde contaba: ni lo fechado después ni que pasen los días cambian un paquete impreso', async () => {
    await income(k, 700, 'ventas', { date: '2026-06-20' });
    const june = { from: '2026-06-01', to: '2026-06-30' };
    const pack = await k.cuadra.books.pack(k.ws, june);
    expect([pack.trialBalance.to, pack.incomeStatement.net.minor]).toEqual(['2026-06-15', 0]);
    const { code } = await k.cuadra.books.issueCode(k.ws, pack, 'Junio');
    for (const day of ['2026-06-20', '2026-07-01', '2026-06-14']) {
      k.clock.setToday(day);
      expect(await k.cuadra.integrity.verifyCode(code), day).toMatchObject({ status: 'match', booksChanged: 0 });
    }
  });

  it('uno de un mes que aún no empieza se comprueba igual cuando ese mes va por la mitad', async () => {
    await income(k, 700, 'ventas', { date: '2026-07-05' });
    await income(k, 300, 'ventas', { date: '2026-07-25' });
    const pack = await k.cuadra.books.pack(k.ws, { from: '2026-07-01', to: '2026-07-31' });
    expect(pack.incomeStatement.net.minor).toBe(1_000);
    const { code } = await k.cuadra.books.issueCode(k.ws, pack, 'Julio');
    k.clock.setToday('2026-07-10');
    expect(await k.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'match', booksChanged: 0 });
  });

  it('un informe de «Este mes» tampoco cambia al llegar lo que ya estaba fechado', async () => {
    await income(k, 250, 'ventas', { date: '2026-06-10' });
    await income(k, 700, 'ventas', { date: '2026-06-20' });
    const doc = await k.cuadra.reports.build(k.ws, k.cuadra.reports.preset('summary', { preset: 'this_month' }));
    expect(doc.meta.period).toEqual({ from: '2026-06-01', to: '2026-06-15', label: '1 jun 2026 – 15 jun 2026' });
    expect([doc.totals.inMinor, doc.statement.inMinor, doc.scheduled]).toEqual([250, 250, { inMinor: 700, outMinor: 0, netMinor: 700, balanceMinor: 700 }]);
    const { code } = await k.cuadra.reports.issueCode(k.ws, doc, 'Junio');
    k.clock.setToday('2026-06-30');
    expect(await k.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'match' });
    await income(k, 5, 'ventas', { date: '2026-06-12' });
    expect(await k.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'changed' });
  });

  it('un informe corriente no habla de libros', async () => {
    const { code } = await k.cuadra.reports.issueCode(k.ws, await k.cuadra.reports.build(k.ws, k.cuadra.reports.preset('summary', { preset: 'all' })), 'Todo');
    expect(await k.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'match', booksChanged: null });
  });
});
