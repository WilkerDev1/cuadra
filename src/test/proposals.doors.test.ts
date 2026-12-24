// El mismo texto propone lo mismo entre por donde entre: formulario, texto rápido, Anotar varios y Traer. Cada puerta se
// recorre con las llamadas que hace su pantalla, hasta lo que queda guardado en el libro; el motor no se llama a mano.
import { describe, expect, it } from 'vitest';
import { captureDefs } from '../features/capture/data';
import { batchInput, readyRows } from '../features/capture/logic/send';
import { buildTxDraft, type EntryState } from '../features/capture/logic/entry';
import { propose } from '../features/capture/logic/propose';
import { fillEntry, readQuick } from '../features/capture/logic/quick';
import { readLine, readRow, type LineContext, type ListField, type SheetContext } from '../features/capture/logic/sheet';
import { decided, readingOf } from '../features/import/logic';
import { bring, previewOf, readText } from '../features/import/source';
import { queryDefs } from '../app/data/queryDefs';
import type { FieldValues, Id } from '../core';
import { createTestCuadra, type TestCuadra } from './harness';
import { seedAccount, seedField, seedWorkspace, type SeededField } from '../core/services/movements.testkit';

let h: TestCuadra;
let ws: Id;
let bank: Id;
let cat: SeededField;

const TODAY = '2026-06-15';
const DATE = '2026-06-14';
const CURRENCY = { code: 'DOP', minorDigits: 2 as const, symbol: 'RD$' };

async function book(): Promise<void> {
  h = await createTestCuadra(); // hoy: 2026-06-15
  ws = await seedWorkspace(h);
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  cat = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Electricidad', 'Suministros', 'Nómina'] });
  await h.cuadra.taxes.enable(ws);
  const vat = (await h.cuadra.taxes.create({ workspaceId: ws, name: 'ITBIS 18', kind: 'vat', rateBp: 1800, appliesTo: 'both' })).value.id;
  await h.cuadra.taxes.setDefaults({ optionId: cat.options['Electricidad']!, direction: 'out', taxIds: [vat] });
}

interface Seen {
  category: string | null;
  taxes: number;
  account: Id;
}

async function saved(id: Id): Promise<Seen> {
  const tx = await h.cuadra.transactions.get(id);
  const value = tx.values[cat.id];
  return {
    category: value?.type === 'list' ? (Object.entries(cat.options).find(([, o]) => o === value.optionId)?.[0] ?? null) : null,
    taxes: tx.taxes.length,
    account: tx.accountId,
  };
}

const supplies = (): FieldValues => ({ [cat.id]: { type: 'list', optionId: cat.options['Suministros']! } });

const blank = (description: string): EntryState => ({ kind: 'expense', accountId: bank, expr: '300', date: DATE, description, notes: '', values: {} });

/** Lo que las pantallas tienen en la mano: la consulta de la costumbre, los campos del formulario y las cuentas. */
async function screen() {
  const fill = await captureDefs.fill(ws).fn(h.cuadra);
  const schema = await queryDefs.formSchema(ws, 'expense').fn(h.cuadra);
  const accounts = await h.cuadra.accounts.list(ws);
  const fields = (await h.cuadra.fields.list(ws)).filter((f) => f.active) as ListField[];
  return { fill, schema: schema.fields, accounts, fields };
}

/** El formulario: lo que se escribe, lo que propone y Guardar. */
async function fromForm(state: EntryState): Promise<Seen> {
  const { fill, schema } = await screen();
  const proposal = propose(state, { ctx: fill, fields: schema, accountSaid: false, declined: new Set(), taxes: true });
  const draft = buildTxDraft(proposal.state, 30_000, schema)!;
  return saved((await h.cuadra.transactions.create(draft)).value.id);
}

const byForm = (description: string) => fromForm(blank(description));

/** El texto rápido rellena el formulario, y desde ahí es el formulario. */
async function byQuickText(concept: string): Promise<Seen> {
  const { fill, schema, accounts } = await screen();
  const reading = readQuick(`gasto RD$ 300 ${concept}`, { today: TODAY, currency: CURRENCY, accounts, fill });
  return fromForm(fillEntry(blank(''), reading.result.drafts[0]!, schema, CURRENCY.minorDigits));
}

/** Anotar varios: un renglón, su fila y Guardar el lote. */
async function byMany(concept: string): Promise<Seen> {
  const { fill, accounts, fields } = await screen();
  const money = (n: number) => (n / 100).toFixed(2);
  const line: LineContext = { today: TODAY, currency: CURRENCY, accounts, fields, fill, accountId: bank, shared: {}, kind: 'expense', money, yes: 'Sí', no: 'No' };
  const ctx: SheetContext = {
    today: TODAY, locale: 'es-DO', minorDigits: CURRENCY.minorDigits, required: [], accounts, fields,
    shared: { accountId: bank, date: DATE, values: {} }, taxes: fill.taxes, kindWord: String, transferWord: (a, b) => `${a} ${b}`,
  };
  const rows = readLine(`${concept} 300`, line).map((cells, i) => ({ id: `f${i}`, ...cells }));
  const results = rows.map((r) => readRow(r, ctx));
  const input = batchInput({
    workspaceId: ws, batchId: undefined, accountId: bank, date: DATE, label: '', paperMinor: null, mode: 'net',
    ready: readyRows(rows, results), leftOut: 0, required: [], taxLabel: '',
  });
  const out = (await h.cuadra.batches.save(input)).value;
  if (out.status !== 'saved') throw new Error(JSON.stringify(out.rowErrors));
  return saved(out.ids[0]!);
}

/** Traer: una tabla pegada, se revisa y entra. */
async function byImport(concept: string): Promise<Seen> {
  const { accounts, fields } = await screen();
  const read = readText(
    { cuadra: h.cuadra, accountId: bank, accounts, fields, currency: CURRENCY, today: TODAY },
    `Fecha\tConcepto\tMonto\n${DATE}\t${concept}\t-300.00\n`,
    'pegado',
  );
  if (!read.ok || read.source.kind !== 'table') throw new Error('no es una tabla');
  const mapping = { ...read.source.suggested, fields: read.source.suggested.fields ?? {}, amountLocale: 'es-DO', createMissingOptions: false } as Parameters<typeof previewOf>[4];
  const base = await previewOf(h.cuadra, ws, bank, read.source, mapping);
  const reading = readingOf(null, { source: read.source, mapping, accountId: bank, base }, fields);
  // Lo que solo se le parece a algo anotado, Traer lo enseña marcado y entra con un toque: el de «aceptar».
  const accepted = decided(reading, [{ do: 'accept', rows: reading.review.rows.map((r) => r.index) }], fields);
  const out = (await bring(h.cuadra, ws, accepted, { taxes: true })).value;
  const [tx] = (await h.cuadra.queries.listTransactions(ws, { filter: { batchId: out.batchId }, limit: 1 })).items;
  return saved(tx!.id);
}

/** Cada puerta, en un libro igual: lo que una guarda no le enseña a la siguiente. */
async function everyDoor(concept: string, before: () => Promise<void> = async () => {}): Promise<Record<'formulario' | 'texto' | 'varios' | 'traer', Seen>> {
  const out = {} as Record<'formulario' | 'texto' | 'varios' | 'traer', Seen>;
  for (const [door, run] of [['formulario', byForm], ['texto', byQuickText], ['varios', byMany], ['traer', byImport]] as const) {
    await book();
    await before();
    out[door] = await run(concept);
    await h.driver.close();
  }
  return out;
}

const same = (seen: Partial<Seen>) => {
  const want: Seen = { category: null, taxes: 0, account: bank, ...seen };
  return { formulario: want, texto: want, varios: want, traer: want };
};

describe('el mismo texto, por las cuatro puertas', () => {
  it('lo que se anotó antes con ese nombre', async () => {
    const before = async () => {
      await h.cuadra.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 100, date: '2026-05-02', description: 'Gasoil de la planta', values: supplies() });
    };
    expect(await everyDoor('Gasoil de la planta', before)).toEqual(same({ category: 'Suministros' }));
  });

  it('una categoría con ITBIS se guarda con él', async () => {
    expect(await everyDoor('Recibo de electricidad')).toEqual(same({ category: 'Electricidad', taxes: 1 }));
  });

  it('una línea del banco ya conciliada enseña a las cuatro', async () => {
    const before = async () => {
      const st = (await h.cuadra.reconciliation.start({ accountId: bank, source: { kind: 'text', text: 'Fecha,Descripcion,Monto\n2026-05-30,CK 0099 EDS GOMEZ,-50.00\n' }, closingMinor: -5000, throughDate: '2026-05-31' })).value;
      await h.cuadra.reconciliation.record(st.statement.id, [{ lineId: st.lines[0]!.id, as: 'movement', description: 'Gasoil de la planta', values: supplies() }]);
      await h.cuadra.reconciliation.finish(st.statement.id);
    };
    expect(await everyDoor('CK 0107 EDS GOMEZ', before)).toEqual(same({ category: 'Suministros' }));
  });
});
