// Una sola regla para los impuestos que se proponen: lo que dicen el formulario (autofill), `taxes.suggest`, un fijo y
// la importación tiene que ser lo mismo, sea cual sea el libro.
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { prng } from '../../test/prng';
import { autofill } from '../autofill';
import type { Direction, FieldValues, Id, IsoDate, Tax } from '../types';
import type { ColumnMapping } from './importCsv';
import { seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';

let t: TestCuadra;
let ws: Id;
let caja: Id;
let cat: SeededField;
let who: SeededField;
let tax: Record<string, Tax>;

beforeEach(async () => {
  t = await createTestCuadra(); // 2026-06-15
  ws = await seedWorkspace(t);
  caja = await seedAccount(t, ws);
  cat = await seedField(t, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Honorarios', 'Compras', 'Ventas'] });
  who = await seedField(t, ws, { key: 'persona', type: 'list', role: 'contact', options: ['Juan', 'María', 'Almacén'] });
  await t.cuadra.taxes.enable(ws);
  tax = Object.fromEntries((await t.cuadra.taxes.list(ws, { includeInactive: true })).map((x) => [x.key, x]));
});

type Ask = { category?: string | null | undefined; contact?: string | null | undefined; direction?: Direction; date?: IsoDate };
const values = ({ category, contact }: Ask): FieldValues => ({
  ...(category == null ? {} : { [cat.id]: { type: 'list', optionId: cat.options[category]! } }),
  ...(contact == null ? {} : { [who.id]: { type: 'list', optionId: who.options[contact]! } }),
});
const keysOf = (ids: readonly Id[]) => ids.map((id) => Object.values(tax).find((x) => x.id === id)?.key).sort();
const note = (ask: Ask, keys: string[]) =>
  t.cuadra.transactions.create({
    accountId: caja, kind: ask.direction === 'in' ? 'income' : 'expense', amountMinor: 10_000, date: ask.date ?? '2026-06-01', description: 'Pago', values: values(ask),
    taxes: keys.map((k) => ({ taxId: tax[k]!.id })),
  });

const asked = async (ask: Ask) => {
  const hint = { direction: ask.direction ?? 'out', date: ask.date ?? '2026-06-15', categoryOptionId: ask.category == null ? null : cat.options[ask.category]!, contactId: ask.contact == null ? null : who.options[ask.contact]! };
  return keysOf((await t.cuadra.taxes.suggest(ws, [hint]))[0]!.map((x) => x.taxId));
};
/** Un concepto que no se ha usado: solo cuentan la categoría y la persona. */
const form = async (ask: Ask) =>
  keysOf(
    autofill(
      { kind: ask.direction === 'in' ? 'income' : 'expense', accountId: caja, amountMinor: 1, date: ask.date ?? '2026-06-15', description: 'zzz', values: values(ask) },
      { ...(await t.cuadra.transactions.fillContext(ws)), habits: [] },
    ).taxIds?.value ?? [],
  );

describe('lo que se propone', () => {
  it('lo de esa persona, lo puesto en la categoría y la costumbre, en ese orden', async () => {
    await note({ category: 'Honorarios', contact: 'Juan' }, ['itbis_18', 'ret_isr_10']);
    await note({ category: 'Honorarios', contact: 'María', date: '2026-06-02' }, []);
    // Aún sin nada puesto: lo último de la categoría, que fue sin impuestos; con Juan, lo de Juan.
    expect(await asked({ category: 'Honorarios' })).toEqual([]);
    expect(await asked({ category: 'Honorarios', contact: 'Juan' })).toEqual(['itbis_18', 'ret_isr_10']);
    expect(await asked({ contact: 'Juan' })).toEqual(['itbis_18', 'ret_isr_10']);

    await t.cuadra.taxes.setDefaults({ optionId: cat.options['Honorarios']!, direction: 'out', taxIds: [tax['itbis_18']!.id] });
    expect(await asked({ category: 'Honorarios' })).toEqual(['itbis_18']);
    expect(await asked({ category: 'Honorarios', contact: 'María' })).toEqual(['itbis_18']);
    expect(await asked({ category: 'Honorarios', contact: 'Juan' })).toEqual(['itbis_18', 'ret_isr_10']);
    // La retención de honorarios cambió el 1 de julio: se propone la de su fecha.
    expect(await asked({ category: 'Honorarios', contact: 'Juan', date: '2026-07-10' })).toEqual(['itbis_18', 'ret_isr_15']);
    expect(await asked({ category: 'Honorarios', direction: 'in' })).toEqual([]);
  });

  it('lo que quedó en un mes cerrado con una categoría o una persona fusionada también enseña', async () => {
    await note({ category: 'Compras', contact: 'Almacén', date: '2026-04-10' }, ['itbis_18']);
    await t.cuadra.closings.close(ws, { throughDate: '2026-04-30' });
    await t.cuadra.fields.mergeOptions(cat.options['Compras']!, cat.options['Honorarios']!);
    await t.cuadra.fields.mergeOptions(who.options['Almacén']!, who.options['Juan']!);
    for (const ask of [{ category: 'Honorarios' }, { contact: 'Juan' }, { category: 'Honorarios', contact: 'Juan' }]) {
      expect(await asked(ask), JSON.stringify(ask)).toEqual(['itbis_18']);
      expect(await form(ask), JSON.stringify(ask)).toEqual(['itbis_18']);
    }
  });

  it('en un libro cualquiera, el formulario, la pregunta suelta, el fijo y la importación dicen lo mismo', async () => {
    const rng = prng(5);
    const categories = [...Object.keys(cat.options), null];
    const contacts = [...Object.keys(who.options), null];
    const sets = [[], ['itbis_18'], ['itbis_16'], ['itbis_18', 'ret_isr_10']];
    for (let i = 0; i < 40; i += 1) {
      await note({ category: rng.pick(categories), contact: rng.pick(contacts), direction: rng.chance(0.3) ? 'in' : 'out', date: `2026-0${rng.int(1, 5)}-1${rng.int(0, 9)}` }, rng.pick(sets));
    }
    await t.cuadra.taxes.setDefaults({ optionId: cat.options['Compras']!, direction: 'out', taxIds: [tax['itbis_16']!.id] });
    const { schedules, importCsv: imp, queries } = t.cuadra;
    const mapping: ColumnMapping = { amountLocale: 'auto', createMissingOptions: false, date: { column: 0, format: 'dd/MM/yyyy' }, amount: { mode: 'signed', column: 2 }, description: { column: 1 }, fields: { [cat.id]: { column: 3 }, [who.id]: { column: 4 } } };
    const asks = categories.flatMap((category) => contacts.map((contact) => ({ category, contact })));
    const said = await Promise.all(asks.map((a) => asked(a)));
    expect(new Set(said.map(String)).size).toBeGreaterThan(2);
    expect(await Promise.all(asks.map((a) => form(a)))).toEqual(said);

    const raw = imp.fromRows([['Fecha', 'Concepto', 'Monto', 'Categoría', 'Persona'], ...asks.map((a, i) => ['15/06/2026', `Fila ${i}`, '-50.00', a.category ?? '', a.contact ?? ''])]);
    const preview = await imp.preview(ws, caja, raw, mapping);
    expect(preview.rows.map((r) => keysOf(r.filled?.taxIds?.value ?? []))).toEqual(said);

    // Cada fijo se registra y se anula: así el siguiente no aprende de él.
    for (const [i, a] of asks.entries()) {
      const s = (await schedules.create({ workspaceId: ws, kind: 'expense', accountId: caja, amountMinor: 1_000, description: `Fijo ${i}`, values: values(a), rule: { freq: 'month', startDate: '2026-06-15' } })).value;
      const { transaction } = (await schedules.post(s.id, '2026-06-15')).value;
      expect(keysOf(transaction.taxes.map((x) => x.taxId)), JSON.stringify(a)).toEqual(said[i]);
      await t.cuadra.transactions.void(transaction.id);
    }

    const { batchId } = (await imp.commit(ws, caja, preview, { include: asks.map((_, i) => i), fileName: 'x.csv', mapping, taxes: true })).value;
    const { items } = await queries.listTransactions(ws, { filter: { batchId }, sort: { by: 'seq', dir: 'asc' }, limit: 100 });
    expect(items.map((i) => keysOf(i.taxes.map((x) => x.taxId)))).toEqual(said);
  });
});
