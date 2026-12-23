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

  it('un informe corriente no habla de libros', async () => {
    const { code } = await k.cuadra.reports.issueCode(k.ws, await k.cuadra.reports.build(k.ws, k.cuadra.reports.preset('summary', { preset: 'all' })), 'Todo');
    expect(await k.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'match', booksChanged: null });
  });
});
