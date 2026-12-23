// Las costumbres son lo último que se hizo: corregir, anular o fusionar las cambia sin guardar nada aparte.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { autofill } from '../autofill';
import type { FieldValues, Id } from '../types';
import { insertAccountTx } from './accounts';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';

let h: TestCuadra;
let ws: Id;
let cash: Id;
let cat: SeededField;
const T = () => h.cuadra.transactions;

beforeEach(async () => {
  h = await createTestCuadra();
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws);
  cat = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Luz', 'Electricidad', 'Ventas'] });
});
afterEach(() => h.driver.close());

const as = (label: string): FieldValues => ({ [cat.id]: { type: 'list', optionId: cat.options[label]! } });
const add = async (description: string, date: string, values: FieldValues = {}, kind: 'income' | 'expense' = 'expense') =>
  (await T().create({ accountId: cash, kind, amountMinor: 100, date, description, values })).value.id;
const propose = async (description: string) =>
  autofill({ kind: 'expense', accountId: cash, amountMinor: 1, date: '2026-06-15', description, values: {} }, await T().fillContext(ws)).values[cat.id]?.value;

describe('habits', () => {
  it('cuenta usos por concepto y sentido, con los valores de la última vez', async () => {
    await add('Recibo', '2026-05-01', as('Luz'));
    await add('recibo', '2026-06-01', as('Electricidad'));
    await add('Recibo', '2026-06-02', as('Ventas'), 'income');
    const voided = await add('Recibo', '2026-06-03', as('Luz'));
    await T().void(voided);
    expect((await T().habits(ws)).map((x) => [x.kind, x.uses, x.description, x.lastValues])).toEqual([
      ['expense', 2, 'recibo', as('Electricidad')],
      ['income', 1, 'Recibo', as('Ventas')],
    ]);
  });

  it('corregir o fusionar una categoría corrige la costumbre, también si quedó en un mes cerrado', async () => {
    const id = await add('Recibo', '2026-04-01', as('Ventas'));
    expect(await propose('Recibo')).toEqual(as('Ventas')[cat.id]);
    await T().update(id, { values: as('Luz') });
    expect(await propose('Recibo')).toEqual(as('Luz')[cat.id]);
    await h.cuadra.closings.close(ws, { throughDate: '2026-04-30' });
    await h.cuadra.fields.mergeOptions(cat.options['Luz']!, cat.options['Electricidad']!);
    expect(await propose('Recibo')).toEqual(as('Electricidad')[cat.id]);
    expect((await T().suggestDescriptions(ws, 'rec'))[0]!.lastValues).toEqual(as('Electricidad'));
  });

  it('una categoría desactivada deja de proponerse', async () => {
    await add('Recibo', '2026-04-01', as('Luz'));
    await h.cuadra.fields.deactivateOption(cat.options['Luz']!);
    expect(await propose('Recibo')).toBeUndefined();
  });

  it('una cuenta que guarda un san no se propone', async () => {
    const san = await h.driver.transaction((tx) => insertAccountTx({ tx, clock: h.clock, ids: h.ids }, { workspaceId: ws, name: 'San', type: 'other', color: null, icon: null, heldFor: 'san' }));
    const { accounts } = await T().fillContext(ws);
    expect(accounts.map((a) => a.id)).toContain(cash);
    expect(accounts.map((a) => a.id)).not.toContain(san.id);
  });
});
