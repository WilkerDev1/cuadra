// Un posible duplicado es lo mismo en todas partes: al anotar, en la tabla de captura, al importar, en las señales y en
// Inicio. Cada caso de la tabla pasa por los cinco sitios.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { FieldValues, Id, IsoDate, Warning } from '../types';
import type { ColumnMapping } from './importCsv';
import { seedAccount, seedField, seedWorkspace } from './movements.testkit';
import type { TxDraft } from './transactions';

let h: TestCuadra;
let ws: Id;
let caja: Id;
let banco: Id;
let factura: Id;

beforeEach(async () => {
  h = await createTestCuadra(); // hoy: 2026-06-15
  ws = await seedWorkspace(h);
  caja = await seedAccount(h, ws, { name: 'Caja' });
  banco = await seedAccount(h, ws, { name: 'Banco' });
  factura = (await seedField(h, ws, { key: 'factura', type: 'text', role: 'reference' })).id;
});
afterEach(() => h.driver.close());

const DATE = '2026-06-12';
const draft = (over: Partial<TxDraft> = {}): TxDraft => ({ accountId: caja, kind: 'expense', amountMinor: 50_000, date: DATE, description: 'Compra de hielo', ...over });
const add = async (over: Partial<TxDraft> = {}) => (await h.cuadra.transactions.create(draft(over))).value;
const ref = (value: string): FieldValues => ({ [factura]: { type: 'text', value } });
const hit = (warnings: readonly Warning[]) => warnings.flatMap((w) => (w.code === 'possible_duplicate' ? [w.transactionId] : []));

const mapping = (): ColumnMapping => ({
  date: { column: 0, format: 'yyyy-MM-dd' }, description: { column: 1 }, amount: { mode: 'signed', column: 2 }, amountLocale: 'es-DO',
  fields: { [factura]: { column: 3 } }, createMissingOptions: false,
});

/** Lo que dice Inicio. */
const home = async () => (await h.cuadra.attention.list(ws)).filter((i) => i.kind === 'duplicate');

/** Con cuál choca el borrador según cada sitio. Los tres primeros lo miran antes de guardar; los otros dos, después. */
async function everywhere(d: TxDraft): Promise<Record<string, Id | null>> {
  const { transactions, importCsv, batches, signals, queries } = h.cuadra;
  const reference = d.values?.[factura];
  const cells = [d.date, d.description, String((d.kind === 'income' ? d.amountMinor : -d.amountMinor) / 100), reference?.type === 'text' ? reference.value : ''];
  const preview = await importCsv.preview(ws, d.accountId, { headers: ['Fecha', 'Concepto', 'Monto', 'Factura'], rows: [cells] }, mapping());
  const check = hit(await transactions.check(ws, d));
  const saved = await batches.capture({
    workspaceId: ws, accountId: d.accountId, kind: d.kind, date: d.date,
    rows: [{ amount: d.amountMinor, description: d.description, ...(d.values === undefined ? {} : { values: d.values }) }],
  });
  if (saved.status !== 'saved') throw new Error(saved.status);
  const [mine] = (await queries.listTransactions(ws, { filter: { batchId: saved.batchId } })).items;
  const other = (a: Id, b: Id) => (a === mine!.id ? b : b === mine!.id ? a : null);
  const signal = (await signals.list(ws)).filter((s) => s.rule === 'duplicate').map((s) => other(s.transactionId!, String(s.facts['otherId']))).find((id) => id !== null);
  const listed = (await home()).map((i) => other(String(i.facts['laterId']), String(i.facts['earlierId']))).find((id) => id !== null);
  return {
    importar: preview.rows[0]!.duplicateOf?.transactionId ?? null,
    anotar: check[0] ?? null,
    tabla: saved.warnings.flatMap((w) => hit(w.warnings))[0] ?? null,
    señales: signal ?? null,
    inicio: listed ?? null,
  };
}

type Case = [name: string, before: () => Promise<Id>, over: () => Partial<TxDraft>, duplicated: boolean];
const day = (n: number): IsoDate => `2026-06-${String(n).padStart(2, '0')}`;
const CASES: Case[] = [
  ['idéntico', async () => (await add()).id, () => ({}), true],
  ['tres días antes, con otra mayúscula y una errata', async () => (await add({ date: day(9), description: 'compra de  HIELA' })).id, () => ({}), true],
  ['cuatro días antes', async () => (await add({ date: day(8) })).id, () => ({}), false],
  ['fecha posterior', async () => (await add({ date: day(14) })).id, () => ({}), true],
  ['otra cuenta', async () => (await add({ accountId: banco })).id, () => ({}), false],
  ['otro monto', async () => (await add({ amountMinor: 50_001 })).id, () => ({}), false],
  ['entró en vez de salir', async () => (await add({ kind: 'income' })).id, () => ({}), false],
  ['mismo día y monto, otra cosa', async () => (await add({ description: 'Pago de luz' })).id, () => ({}), false],
  ['otro número en la descripción', async () => (await add({ description: 'Factura 1023' })).id, () => ({ description: 'Factura 1024' }), false],
  ['otro número de factura', async () => (await add({ values: ref('F-1') })).id, () => ({ values: ref('F-2') }), false],
  ['el mismo número de factura', async () => (await add({ values: ref('F-1') })).id, () => ({ values: ref('f-1') }), true],
  ['solo uno lleva factura', async () => (await add({ values: ref('F-1') })).id, () => ({}), true],
  ['anulado', async () => { const { id } = await add(); await h.cuadra.transactions.void(id); return id; }, () => ({}), false],
  ['lo de casi cada día', async () => { let id = ''; for (const n of [3, 5, 7, 9, 11]) id = (await add({ date: day(n) })).id; return id; }, () => ({}), false],
  ['ventas de cada día que coinciden en el total', async () => {
    for (let n = 1; n <= 10; n += 1) await add({ date: day(n), amountMinor: 60_000 + n * 100 });
    return (await add({ date: day(11) })).id;
  }, () => ({}), false],
  ['y si coinciden el mismo día', async () => {
    for (let n = 1; n <= 10; n += 1) await add({ date: day(n), amountMinor: 60_000 + n * 100 });
    return (await add()).id;
  }, () => ({}), true],
  ['una compra dividida cuenta entera', async () => {
    const { id } = await add({ date: day(11) });
    await h.cuadra.transactions.split(id, { parts: [{ amountMinor: 30_000 }, { amountMinor: 20_000 }] });
    return id;
  }, () => ({}), true],
  ['y no por una de sus partes', async () => {
    const { id } = await add({ amountMinor: 80_000 });
    await h.cuadra.transactions.split(id, { parts: [{ amountMinor: 30_000 }, { amountMinor: 50_000 }] });
    return id;
  }, () => ({}), false],
];

describe('los cinco sitios dicen lo mismo', () => {
  it.each(CASES)('%s', async (_name, before, over, duplicated) => {
    const id = await before();
    const expected = duplicated ? id : null;
    expect(await everywhere(draft(over()))).toEqual({ importar: expected, anotar: expected, tabla: expected, señales: expected, inicio: expected });
  });

  it('una transferencia repetida es una sola cosa', async () => {
    const transfer = { fromAccountId: banco, toAccountId: caja, amountMinor: 7_000, date: DATE, description: 'Al cajón' };
    const first = (await h.cuadra.transactions.createTransfer(transfer)).value;
    const second = await h.cuadra.transactions.createTransfer(transfer);
    expect(hit(second.warnings)).toEqual([first.out.id]);
    expect((await h.cuadra.signals.list(ws)).map((s) => [s.rule, s.facts['otherId']])).toEqual([['duplicate', first.out.id]]);
    expect(await home()).toHaveLength(1);
  });

  it('Inicio solo mira los últimos 30 días; las señales, todo', async () => {
    for (const date of ['2026-05-16', '2026-05-17', '2026-05-15', '2026-05-12']) await add({ date, description: `Pago ${date}`, amountMinor: Number(date.replaceAll('-', '')) });
    await add({ date: '2026-05-14', description: 'Viejo' });
    await add({ date: '2026-05-16', description: 'Viejo' });
    await add({ date: '2026-05-10', description: 'Más viejo' });
    await add({ date: '2026-05-10', description: 'Más viejo' });
    expect((await h.cuadra.signals.list(ws)).filter((s) => s.rule === 'duplicate')).toHaveLength(2);
    expect(await home()).toEqual([]);
    h.clock.setToday('2026-06-14');
    expect(await home()).toMatchObject([{ date: '2026-05-16', facts: { description: 'Viejo' } }]);
  });

  it('cargar dos veces la misma tabla es un descuido, no uno por fila', async () => {
    const rows = ['Pan', 'Leche', 'Queso'].map((description, i) => ({ amount: 1_000 + i, description }));
    for (let n = 0; n < 2; n += 1) await h.cuadra.batches.capture({ workspaceId: ws, accountId: caja, kind: 'expense', date: DATE, rows });
    expect((await h.cuadra.signals.list(ws)).map((s) => [s.rule, s.facts['batchCount'], s.facts['batchMinor']])).toEqual([['duplicate', 3, 3_003]]);
    expect(await home()).toMatchObject([{ count: 3 }]);
  });

  it('una fila que se parece a dos del otro lote cuenta una vez', async () => {
    const load = (rows: Array<{ amount: number; description: string; date: string }>) => h.cuadra.batches.capture({ workspaceId: ws, accountId: caja, kind: 'expense', date: DATE, rows });
    await load([{ amount: 1_000, description: 'Pan', date: '2026-05-09' }, { amount: 1_000, description: 'Pan', date: '2026-05-11' }, { amount: 500, description: 'Leche', date: '2026-05-10' }]);
    h.clock.advance(60_000);
    await load([{ amount: 1_000, description: 'Pan', date: '2026-05-10' }, { amount: 500, description: 'Leche', date: '2026-05-10' }]);
    expect((await h.cuadra.signals.list(ws)).map((s) => [s.rule, s.facts['batchCount'], s.facts['batchMinor']])).toEqual([['duplicate', 2, 1_500]]);
  });
});

describe('revisar la señal quita el aviso en todas partes', () => {
  it('en la lista, en Inicio y al corregir cualquiera de los dos', async () => {
    const { transactions, signals } = h.cuadra;
    const a = await add({ date: day(10) });
    const b = await add({ date: day(12) });
    const pending = async () => [
      (await signals.list(ws)).length,
      (await home()).length,
      hit(await transactions.check(ws, draft({ date: a.date, notes: 'x' }), { editingId: a.id })).length,
      hit(await transactions.check(ws, draft({ date: b.date, notes: 'x' }), { editingId: b.id })).length,
    ];
    expect(await pending()).toEqual([1, 1, 1, 1]);
    const [signal] = await signals.list(ws);
    await signals.review(signal!.key, 'Fueron dos');
    expect(await pending()).toEqual([0, 0, 0, 0]);
    expect(hit((await transactions.update(b.id, { notes: 'La segunda' })).warnings)).toEqual([]);
    // Una tercera sí avisa: nadie la ha revisado.
    expect(hit(await transactions.check(ws, draft({ date: day(13) })))).toEqual([b.id]);
    await signals.unreview(signal!.key);
    expect(await pending()).toEqual([1, 1, 1, 1]);
  });

  it('si después cambia la fecha de uno, vuelve a preguntar', async () => {
    const { transactions, signals } = h.cuadra;
    await add({ date: day(10) });
    const b = await add({ date: day(12) });
    await signals.review((await signals.list(ws))[0]!.key);
    expect(hit((await transactions.update(b.id, { date: day(11) })).warnings)).toHaveLength(1);
    expect(await home()).toHaveLength(1);
  });
});
