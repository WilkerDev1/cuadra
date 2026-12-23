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

  it('lo que se corrige en un saldo inicial es lo que se guarda', async () => {
    const p = await previewOf('Fecha,Concepto,Monto\n01/05/2026,Saldo inicial,10000\n02/05/2026,Venta,500\n');
    const review = run(startReview(p), { do: 'change', rows: [0], change: { kind: 'expense' } }, { do: 'change', rows: [0], change: { date: '2026-04-30' } });
    expect(review.rows[0]!.opening).toMatchObject({ direction: 'out', date: '2026-04-30' });
    await h.cuadra.importCsv.commit(ws, cash, { ...p, rows: [...review.rows] }, { include: [...review.include], fileName: 'a.csv' });
    expect(await h.driver.get("SELECT direction, date FROM transactions WHERE kind = 'opening'")).toEqual({ direction: 'out', date: '2026-04-30' });
  });

  it('un saldo que la cuenta ya tiene no entra, ni pidiéndolo', async () => {
    const file = 'Fecha,Concepto,Monto\n01/05/2026,Saldo anterior,10000\n02/05/2026,Venta,500\n';
    const first = await previewOf(file);
    await h.cuadra.importCsv.commit(ws, cash, first, { include: [0, 1], fileName: 'a.csv' });
    const p = await previewOf(file.replace('500', '600'));
    // Se queda fuera con su motivo; las demás siguen igual.
    expect(p.rows.map((r) => [r.issues, r.skipByDefault])).toEqual([[['opening_exists'], true], [[], false]]);
    const review = run(startReview(p), { do: 'include', rows: [0, 1], on: true });
    expect([...review.include]).toEqual([1]);
    expect(doubtsOf(review)).toEqual([]);
    const done = await h.cuadra.importCsv.commit(ws, cash, p, { include: [0, 1], fileName: 'b.csv' });
    expect(done.value.imported).toBe(1);
  });

  it('al decir que entró deja de ser el pago del fijo que se esperaba', async () => {
    await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 200_000, description: 'Edeeste', rule: { freq: 'month', startDate: '2026-06-05' } });
    const p = await previewOf('Fecha,Concepto,Monto\n06/06/2026,PAGO EDEESTE 5512,-2000\n');
    expect(p.rows[0]!.match).toMatchObject({ as: 'schedule' });
    const say = (kind: 'income' | 'expense') => run(startReview(p), { do: 'change', rows: [0], change: { kind } }).rows[0]!.match ?? null;
    expect(say('expense')).toMatchObject({ as: 'schedule' });
    expect(say('income')).toBeNull();
  });

  it('al decir que es de otra persona deja de ser el pago de su deuda', async () => {
    const c = h.cuadra;
    const pedro = (await c.contacts.create({ workspaceId: ws, name: 'Pedro Rosario' })).value.id;
    const ana = (await c.contacts.create({ workspaceId: ws, name: 'Ana Beltré' })).value.id;
    await c.debts.create({ workspaceId: ws, side: 'owe', name: 'Arreglo del techo', contactId: pedro, initial: { amountMinor: 80_000, date: '2026-05-01' } });
    fields = await c.fields.list(ws);
    const person = fields.find((f) => f.role === 'contact')!.id;
    const p = await previewOf('Fecha,Concepto,Monto\n06/06/2026,PAGO PEDRO ROSARIO,-500\n');
    expect(p.rows[0]!.match).toMatchObject({ as: 'debt', contactId: pedro });
    const say = (fieldId: Id, value: ReturnType<typeof list> | null) => run(startReview(p), { do: 'change', rows: [0], change: { fieldId, value } }).rows[0]!.match ?? null;
    expect(say(person, list(ana))).toBeNull();
    expect(say(person, null)).toBeNull();
    expect(say(person, list(pedro))).toMatchObject({ as: 'debt' });
    expect(say(cat.id, list(cat.options['Comida']!))).toMatchObject({ as: 'debt' });
  });

  it('decir de qué lado es una transferencia le da la vuelta', async () => {
    const bank = await seedAccount(h, ws, { name: 'Banco' });
    const p = await previewOf('Fecha,Concepto,Tipo,Monto,Cuenta destino\n01/06/2026,a,Transferencia,40,Banco\n');
    expect(p.rows[0]).toMatchObject({ issues: ['unclear_kind'], transfer: { fromAccountId: cash, toAccountId: bank } });
    const review = run(startReview(p), { do: 'change', rows: [0], change: { kind: 'income' } });
    expect(review.rows[0]).toMatchObject({ issues: [], transfer: { fromAccountId: bank, toAccountId: cash } });
  });

  it('cada transferencia se corrige sola, aunque otra fila diga lo mismo', async () => {
    await seedAccount(h, ws, { name: 'Banco' });
    const p = await previewOf('Fecha,Concepto,Tipo,Monto,Cuenta destino\n01/06/2026,Pase,Transferencia,40,Banco\n02/06/2026,Pase,Transferencia,60,Banco\n03/06/2026,Pase,Gasto,60,\n');
    expect(equalRows(p.rows, 0, { kind: 'income' })).toEqual([0]);
  });

  it('los impuestos que se enseñan son los que se guardan, también al corregir', async () => {
    const { taxes, queries, settings, importCsv } = h.cuadra;
    await taxes.enable(ws);
    const vat = (await taxes.list(ws)).find((x) => x.key === 'itbis_18')!;
    await taxes.setDefaults({ optionId: cat.options['Gasolina']!, direction: 'out', taxIds: [vat.id] });
    const p = await previewOf('Fecha,Concepto,Monto\n01/06/2026,Zapatos,-1180\n');
    const put = (option: string): Decision => ({ do: 'change', rows: [0], change: { fieldId: cat.id, value: list(cat.options[option]!) } });
    const shown = (r: Review) => r.rows[0]!.filled?.taxIds?.value ?? [];
    const saved = async (r: Review) => {
      const { batchId } = (await importCsv.commit(ws, cash, { ...p, rows: [...r.rows] }, { include: [0], fileName: 'a.csv', taxes: true })).value;
      return (await queries.listTransactions(ws, { filter: { batchId } })).items[0]!.taxes.map((t) => t.taxId);
    };
    const gas = run(startReview(p), put('Gasolina'));
    const food = run(gas, put('Comida'));
    expect([shown(startReview(p)), shown(gas), shown(food)]).toEqual([[], [vat.id], []]);
    expect([await saved(gas), await saved(food)]).toEqual([[vat.id], []]);

    // Con el módulo apagado, ninguno.
    await settings.setWs(ws, 'modules', { taxes: false });
    const off = await previewOf('Fecha,Concepto,Monto,Categoría\n02/06/2026,Bomba,-500,Gasolina\n');
    expect(off.rows[0]!.filled?.taxIds ?? null).toBeNull();
    expect(await saved(run(startReview(p), put('Gasolina')))).toEqual([]);
  });

  it('el impuesto va con su categoría: si solo se parece se enseña con ella y entra solo si ella entra', async () => {
    const { taxes, queries, importCsv } = h.cuadra;
    await taxes.enable(ws);
    const vat = (await taxes.list(ws)).find((x) => x.key === 'itbis_18')!;
    await taxes.setDefaults({ optionId: cat.options['Gasolina']!, direction: 'out', taxIds: [vat.id] });
    await importCsv.commit(ws, cash, await previewOf('Fecha,Concepto,Monto,Categoría\n01/06/2026,POS 4532,-500,Gasolina\n'), { include: [0], fileName: 'a.csv' });
    const p = await previewOf('Fecha,Concepto,Monto\n09/06/2026,POS 8871,-650\n');
    const saved = async (r: Review, alike: number[] = []) => {
      const { batchId } = (await importCsv.commit(ws, cash, { ...p, rows: [...r.rows] }, { include: [0], fill: [0], alike, fileName: 'b.csv', taxes: true })).value;
      const [tx] = (await queries.listTransactions(ws, { filter: { batchId } })).items;
      return [tx!.values[cat.id] ?? null, tx!.taxes.map((t) => t.taxId)];
    };
    const start = startReview(p);
    expect(valueOf(start.rows[0]!, cat.id)).toMatchObject({ from: 'alike' });
    expect(start.rows[0]!.filled!.taxIds).toMatchObject({ value: [vat.id], confidence: 'low' });
    const both = [list(cat.options['Gasolina']!), [vat.id]];
    expect(await saved(start)).toEqual([null, []]);
    expect(await saved(start, [0])).toEqual(both);
    const accepted = run(start, { do: 'accept', rows: [0] });
    expect(accepted.rows[0]!.filled!.taxIds).toMatchObject({ confidence: 'medium' });
    expect(await saved(accepted)).toEqual(both);
    expect(await saved(run(start, { do: 'change', rows: [0], change: { fieldId: cat.id, value: list(cat.options['Gasolina']!) } }))).toEqual(both);
  });
});
