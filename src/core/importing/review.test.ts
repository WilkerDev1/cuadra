import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { seedAccount, seedField, seedWorkspace, type SeededField } from '../services/movements.testkit';
import type { Field, Id } from '../types';
import { decide, doubtsOf, equalRows, newOptionsOf, startReview, valueOf, type Decision, type Review } from './review';
import { isComplete, statementTable } from './table';
import type { ImportPreview } from './types';

let h: TestCuadra;
let ws: Id;
let cash: Id;
let cat: SeededField;
let fields: Field[];
const list = (optionId: Id) => ({ type: 'list' as const, optionId });

beforeEach(async () => {
  h = await createTestCuadra(); // hoy: 2026-06-15
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Caja' });
  cat = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Ventas', 'Gasolina', 'Comida'] });
  await h.driver.run("UPDATE field_options SET applies_to = 'out' WHERE id IN (?, ?)", [cat.options['Gasolina']!, cat.options['Comida']!]);
  fields = await h.cuadra.fields.list(ws);
});
afterEach(() => h.driver.close());

async function previewOf(csv: string): Promise<ImportPreview> {
  const raw = h.cuadra.importCsv.parse(csv);
  const mapping = h.cuadra.importCsv.suggestMapping(raw, fields);
  if (!isComplete(mapping)) throw new Error('columnas');
  return h.cuadra.importCsv.preview(ws, cash, raw, mapping);
}
const run = (review: Review, ...ds: Decision[]) => ds.reduce((r, d) => decide(r, d, fields), review);
const doubts = (r: Review) => Object.fromEntries(doubtsOf(r).map((d) => [d.doubt, d.rows]));

describe('revisar lo leído', () => {
  it('de una cuenta que aquí no está se pregunta la cuenta, no fila por fila', async () => {
    const p = await previewOf('Fecha,Concepto,Monto,Cuenta\n01/06/2026,Pan,-50,Popular\nayer no,Pan,-50,Popular\n02/06/2026,Pan,-60,Caja\n');
    expect(p.unknownAccounts).toEqual([expect.objectContaining({ name: 'Popular', rowCount: 2 })]);
    expect(doubts(startReview(p))).toHaveProperty('unread', [1]);
  });

  it('corregir una fila corrige las iguales, y se guarda y se aprende', async () => {
    const p = await previewOf('Fecha,Concepto,Monto\n01/06/2026,Bomba Shell 0231,-500\n02/06/2026,Bomba Shell 0977,-700\n03/06/2026,Bomba Shell 0977,300\n04/06/2026,Colmado,-90\n');
    const change = { fieldId: cat.id, value: list(cat.options['Gasolina']!) };
    const rows = equalRows(p.rows, 0, change);
    expect(rows).toEqual([0, 1]); // la entrada de Shell y el colmado no son como ella
    const review = run(startReview(p), { do: 'change', rows, change });
    expect(review.rows.map((r) => valueOf(r, cat.id)?.from ?? null)).toEqual(['said', 'said', null, null]);
    await h.cuadra.importCsv.commit(ws, cash, { ...p, rows: [...review.rows] }, { include: [...review.include], fileName: 'a.csv' });

    // Con otras cifras la categoría se propone, pero no entra sola (regla 13).
    const again = await previewOf('Fecha,Concepto,Monto\n09/06/2026,BOMBA SHELL 1200,-650\n');
    expect(valueOf(again.rows[0]!, cat.id)).toMatchObject({ from: 'alike', value: { optionId: cat.options['Gasolina'] } });
  });

  it('una ya corregida de otro modo no se vuelve a tocar', async () => {
    const p = await previewOf('Fecha,Concepto,Monto\n01/06/2026,Shell,-500\n02/06/2026,Shell,-700\n03/06/2026,Shell,-800\n');
    const food = { fieldId: cat.id, value: list(cat.options['Comida']!) };
    const review = run(startReview(p), { do: 'change', rows: [2], change: food });
    expect(equalRows(review.rows, 0, { fieldId: cat.id, value: list(cat.options['Gasolina']!) })).toEqual([0, 1]);
  });

  it('decir si entró o salió resuelve la duda y suelta la categoría que ya no encaja', async () => {
    const p = await previewOf('Fecha,Concepto,Monto\n01/06/2026,Pedro,500\n02/06/2026,Comida,700\n');
    const start = startReview(p);
    expect(doubts(start)).toHaveProperty('kind', [0]);
    expect(p.rows[1]).toMatchObject({ draft: { kind: 'expense' } });
    const review = run(start, { do: 'change', rows: [0, 1], change: { kind: 'income' } });
    expect(doubts(review)).toEqual({});
    expect(review.rows[0]).toMatchObject({ status: 'ok', draft: { kind: 'income' } });
    expect(valueOf(review.rows[1]!, cat.id)).toBeNull();
  });

  it('lo que se parece a algo anotado se puede dejar fuera o dar por distinto', async () => {
    await h.cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 50000, date: '2026-06-01', description: 'Gasolina' });
    const start = startReview(await previewOf('Fecha,Concepto,Monto\n02/06/2026,Gasolina guagua,-500\n'));
    expect(doubts(start)).toEqual({ known: [0] });
    const out = run(start, { do: 'include', rows: [0], on: false });
    expect([out.include.size, doubtsOf(out)]).toEqual([0, []]);
    expect(doubtsOf(run(start, { do: 'settle', rows: [0], issues: ['possible_duplicate'] }))).toEqual([]);
  });

  it('una opción nueva casi igual a otra se cambia por la que ya hay', async () => {
    const p = await previewOf('Fecha,Concepto,Monto,Categoría\n01/06/2026,Tanque,-500,Gazolina\n02/06/2026,Otro tanque,-500,Gazolina\n');
    const start = startReview(p);
    const [option] = newOptionsOf(start, p);
    expect(option).toMatchObject({ label: 'Gazolina', rows: [0, 1], similar: [{ label: 'Gasolina' }] });
    const review = run(start, { do: 'change', rows: option!.rows, change: { fieldId: cat.id, value: list(option!.similar[0]!.id) } });
    expect(newOptionsOf(review, p)).toEqual([]);
    expect(valueOf(review.rows[1]!, cat.id)).toMatchObject({ from: 'said' });
  });

  it('lo que no se pudo leer se cuenta y no se puede marcar', async () => {
    const start = startReview(await previewOf('Fecha,Concepto,Monto\n31/02/2026,Pan,-50\n02/06/2026,Pan,-50\n'));
    expect(doubts(start)).toHaveProperty('unread', [0]);
    expect(run(start, { do: 'include', rows: [0], on: true }).include).toEqual(new Set([1]));
  });

  it('las líneas de un estado de cuenta se leen como una tabla', async () => {
    const raw = statementTable([
      { date: '2026-06-01', amountMinor: -123450, description: 'POS SUPER', reference: '99', bankId: null, balanceMinor: null },
      { date: '2026-06-02', amountMinor: 5, description: 'INTERES', reference: '', bankId: null, balanceMinor: null },
    ], 2);
    const mapping = h.cuadra.importCsv.suggestMapping(raw, fields);
    if (!isComplete(mapping)) throw new Error('columnas');
    const p = await h.cuadra.importCsv.preview(ws, cash, raw, mapping);
    expect(p.rows.map((r) => [r.draft?.date, r.draft?.kind, r.draft?.amountMinor])).toEqual([['2026-06-01', 'expense', 123450], ['2026-06-02', 'income', 5]]);
  });
});
