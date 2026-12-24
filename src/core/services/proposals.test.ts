// El mismo texto da la misma propuesta en los cuatro sitios: formulario, ráfaga, importar y conciliar.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { autofill } from '../autofill';
import { parseQuickText, partialOf } from '../quicktext';
import type { FieldValues, Id } from '../types';
import { seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';

let h: TestCuadra;
let ws: Id;
let bank: Id;
let cat: SeededField;
let who: SeededField;
let how: SeededField;

beforeEach(async () => {
  h = await createTestCuadra(); // hoy: 2026-06-15
  ws = await seedWorkspace(h);
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  cat = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Mercancía', 'Electricidad', 'Suministros', 'Nómina'] });
  who = await seedField(h, ws, { key: 'proveedor', type: 'list', role: 'contact', options: ['Distribuidora Sol', 'Ferretería Central'] });
  how = await seedField(h, ws, { key: 'metodo', type: 'list', role: 'payment_method', options: ['Transferencia', 'Cheque'] });
  const vat = (await h.cuadra.taxes.create({ workspaceId: ws, name: 'ITBIS', kind: 'vat', rateBp: 1800, appliesTo: 'both' })).value.id;
  await h.cuadra.taxes.setDefaults({ optionId: cat.options['Mercancía']!, direction: 'out', taxIds: [vat] });
});
afterEach(() => h.driver.close());

const pick = (f: SeededField, label: string): FieldValues => ({ [f.id]: { type: 'list', optionId: f.options[label]! } });
const add = (description: string, date: string, values: FieldValues) =>
  h.cuadra.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 100, date, description, values });

interface Seen { category: string | null; contact: string | null; method: string | null; taxes: number }
const label = (f: SeededField, v: FieldValues[string] | undefined): string | null =>
  v?.type === 'list' ? (Object.entries(f.options).find(([, id]) => id === v.optionId)?.[0] ?? null) : null;
const seen = (values: FieldValues, taxIds: readonly Id[] = []): Seen => ({ category: label(cat, values[cat.id]), contact: label(who, values[who.id]), method: label(how, values[how.id]), taxes: taxIds.length });
const valuesOf = (r: ReturnType<typeof autofill>): FieldValues => Object.fromEntries(Object.entries(r.values).map(([id, v]) => [id, v.value]));

async function everywhere(text: string): Promise<Record<string, Seen>> {
  const { transactions, importCsv, reconciliation, accounts } = h.cuadra;
  const ctx = await transactions.fillContext(ws);
  const base = { kind: 'expense', accountId: bank, amountMinor: 30_000, date: '2026-06-14', values: {} } as const;
  const form = autofill({ ...base, description: text }, ctx);

  const { drafts } = parseQuickText(`gasto RD$ 300.00 ${text}`, {
    today: '2026-06-15', currency: { code: 'DOP', minorDigits: 2, symbol: 'RD$' }, accounts: await accounts.list(ws), fields: [...ctx.fields], suggestions: ctx.habits,
  });
  const burst = autofill(partialOf(drafts[0]!), ctx);

  const { rows } = await importCsv.preview(ws, bank, { headers: ['Fecha', 'Concepto', 'Monto'], rows: [['2026-06-14', text, '-300.00']] }, {
    date: { column: 0, format: 'yyyy-MM-dd' }, description: { column: 1 }, amount: { mode: 'signed', column: 2 }, amountLocale: 'es-DO', fields: {}, createMissingOptions: false,
  });

  const st = (await reconciliation.start({ accountId: bank, source: { kind: 'text', text: `Fecha,Descripcion,Monto\n2026-06-14,${text},-300.00\n` }, closingMinor: 0, throughDate: '2026-06-15' })).value;
  const line = (await reconciliation.get(st.statement.id)).lines[0]!.proposal;
  if (line?.as !== 'movement') throw new Error(`${text}: ${String(line?.as)}`);
  await reconciliation.discard(st.statement.id);
  return {
    formulario: seen(valuesOf(form), form.taxIds?.value), ráfaga: seen(valuesOf(burst), burst.taxIds?.value),
    importar: seen(valuesOf(rows[0]!.filled!), rows[0]!.filled!.taxIds?.value), conciliar: seen(line.values, line.taxIds),
  };
}

describe('la misma propuesta en los cuatro sitios', () => {
  beforeEach(async () => {
    await add('Compra de la semana', '2026-05-01', { ...pick(cat, 'Nómina'), ...pick(who, 'Ferretería Central') });
    await add('Compra de la semana', '2026-05-20', { ...pick(cat, 'Mercancía'), ...pick(who, 'Distribuidora Sol'), ...pick(how, 'Transferencia') });
    await add('Tornillos', '2026-05-21', { ...pick(cat, 'Suministros'), ...pick(who, 'Ferretería Central') });
    await add('POS SUPER LUNA 4532', '2026-05-22', pick(cat, 'Mercancía'));
  });

  it.each<[why: string, text: string, expected: Partial<Seen>]>([
    ['como la última vez', 'Compra de la semana', { category: 'Mercancía', contact: 'Distribuidora Sol', method: 'Transferencia', taxes: 1 }],
    ['con otras mayúsculas y tildes', 'COMPRA DE LA SÉMANA', { category: 'Mercancía', contact: 'Distribuidora Sol', method: 'Transferencia', taxes: 1 }],
    ['con otro número de terminal', 'POS SUPER LUNA 8871', { category: 'Mercancía', taxes: 1 }],
    ['por el nombre de la persona', 'Clavos Ferretería Central', { category: 'Suministros', contact: 'Ferretería Central' }],
    ['por la categoría que nombra', 'Recibo de electricidad', { category: 'Electricidad' }],
    ['por un sinónimo', 'Pago de la luz', { category: 'Electricidad' }],
    ['por un concepto que contiene', 'Compra tornillos galvanizados', { category: 'Suministros' }],
    ['nada', 'Zapatos', {}],
  ])('%s: %s', async (_, text, expected) => {
    const all = await everywhere(text);
    const want: Seen = { category: null, contact: null, method: null, taxes: 0, ...expected };
    expect(all).toEqual({ formulario: want, ráfaga: want, importar: want, conciliar: want });
  });

  it('una línea del banco ya anotada enseña a los cuatro', async () => {
    const st = (await h.cuadra.reconciliation.start({ accountId: bank, source: { kind: 'text', text: `Fecha,Descripcion,Monto\n2026-05-30,CK 0099 EDS GOMEZ,-50.00\n` }, closingMinor: -5000, throughDate: '2026-05-31' })).value;
    await h.cuadra.reconciliation.record(st.statement.id, [{ lineId: st.lines[0]!.id, as: 'movement', description: 'Gasoil de la planta', values: pick(cat, 'Suministros') }]);
    await h.cuadra.reconciliation.finish(st.statement.id);
    const all = await everywhere('CK 0107 EDS GOMEZ');
    expect(Object.values(all).map((x) => x.category)).toEqual(['Suministros', 'Suministros', 'Suministros', 'Suministros']);
  });
});
