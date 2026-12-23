// Archivos como los que de verdad llegan: cada caso genera el archivo, lo abre como la app y mira qué entraría.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readXlsx from 'read-excel-file/node';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import writeXlsx from 'write-excel-file/node';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { FieldValues, Id } from '../types';
import { balanceOf, seedAccount, seedField, seedWorkspace, type SeededField } from '../services/movements.testkit';
import { isComplete } from './table';
import type { ColumnMapping, ImportPreview, ImportPreviewRow } from './types';
import type { RawTable } from '../tabular/cells';

let h: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
let cat: SeededField;
let who: SeededField;
let dir: string;

beforeEach(async () => {
  h = await createTestCuadra(); // hoy: 2026-06-15
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Caja' });
  bank = await seedAccount(h, ws, { name: 'Banco' });
  cat = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Ventas', 'Mercancía', 'Electricidad'] });
  who = await seedField(h, ws, { key: 'contacto', type: 'list', role: 'contact', options: ['Ana Pérez'] });
  await h.driver.run("UPDATE field_options SET applies_to = 'in' WHERE id = ?", [cat.options['Ventas']!]);
  await h.driver.run("UPDATE field_options SET applies_to = 'out' WHERE id IN (?, ?)", [cat.options['Mercancía']!, cat.options['Electricidad']!]);
  dir = await mkdtemp(join(tmpdir(), 'cuadra-traer-'));
});
afterEach(async () => {
  await h.driver.close();
  await rm(dir, { recursive: true });
});

const imp = () => h.cuadra.importCsv;
type Value = string | number | Date | null;
/** Un .xlsx de verdad: se escribe, se guarda y se vuelve a abrir. */
async function xlsx(rows: Value[][], spans: Record<string, number> = {}): Promise<RawTable> {
  const file = join(dir, 'archivo.xlsx');
  const data = rows.map((row, r) => row.map((value, c) => (value === null ? null : { value, ...(value instanceof Date ? { format: 'dd/mm/yyyy' } : {}), ...(spans[`${r},${c}`] === undefined ? {} : { rowSpan: spans[`${r},${c}`] }) })));
  await writeXlsx(data as never).toFile(file);
  const sheets = await readXlsx(file);
  return imp().fromRows(sheets[0]!.data as never);
}
const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));
const csv = (bytes: Uint8Array): RawTable => imp().parse(imp().decode(bytes).text);
const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

async function read(raw: RawTable, over: Partial<ColumnMapping> = {}): Promise<ImportPreview> {
  const mapping = { ...imp().suggestMapping(raw, await h.cuadra.fields.list(ws)), ...over };
  if (!isComplete(mapping)) throw new Error(`no se casaron las columnas: ${JSON.stringify(mapping)}`);
  return imp().preview(ws, cash, raw, mapping);
}
const brief = (r: ImportPreviewRow) => (r.draft === null ? r.issues[0] : `${r.draft.date} ${r.draft.kind === 'income' ? '+' : '-'}${r.draft.amountMinor / 100} ${r.draft.description}`);
const lines = (p: ImportPreview) => p.rows.map(brief);

describe('archivos raros', () => {
  it('latin1, punto y coma, coma decimal y día/mes', async () => {
    const raw = csv(latin1('Fecha;Descripción;Importe\r\n03/02/2026;Venta de piña;1.234,50\r\n13/02/2026;Peluquería;-45,5\r\n'));
    expect(raw).toMatchObject({ delimiter: ';' });
    expect(lines(await read(raw))).toEqual(['2026-02-03 +1234.5 Venta de piña', '2026-02-13 -45.5 Peluquería']);
  });

  it('«Texto Unicode» de Excel: UTF-16 con tabuladores', async () => {
    const text = '\ufeffFecha\tConcepto\tEntrada\tSalida\n01/06/2026\tVenta\t100\t\n02/06/2026\tAño nuevo\t\t50\n';
    const bytes = new Uint8Array(text.length * 2);
    [...text].forEach((c, i) => new DataView(bytes.buffer).setUint16(i * 2, c.charCodeAt(0), true));
    expect(lines(await read(csv(bytes)))).toEqual(['2026-06-01 +100 Venta', '2026-06-02 -50 Año nuevo']);
  });

  it('Excel con título, cabecera en la fila 5, entrada y salida separadas y el total debajo', async () => {
    const raw = await xlsx([
      ['Colmado La Esquina', null, null, null],
      ['Reporte de caja', null, null, null],
      [null, null, null, null],
      ['Preparado por', 'Ana', null, null],
      ['Fecha', 'Detalle', 'Entradas', 'Salidas'],
      [day(2026, 6, 1), 'Venta del día', 2500, null],
      [day(2026, 6, 2), 'Hielo', null, 300.5],
      [null, 'TOTAL', 2500, 300.5],
    ]);
    const p = await read(raw);
    expect(raw.headerRowIndex).toBe(4);
    expect(lines(p)).toEqual(['2026-06-01 +2500 Venta del día', '2026-06-02 -300.5 Hielo', 'total_row']);
    expect(p).toMatchObject({ statedTotals: 1, wrongTotals: [] });
  });

  it('un total que no cuadra con sus filas se dice', async () => {
    const p = await read(csv(latin1('Fecha,Concepto,Entrada,Salida\n01/06/2026,Venta,100,\n02/06/2026,Luz,,40\n,Total,100,45\n')));
    expect(p.wrongTotals).toEqual([{ index: 2, statedMinor: 4500, sumMinor: 4000 }]);
  });

  it('subtotales por grupo, títulos en medio y la cabecera repetida en cada página', async () => {
    const p = await read(csv(latin1([
      'Fecha,Concepto,Entrada,Salida', 'JUNIO,,,', '01/06/2026,Venta,100,', ',Subtotal,100,0', 'Fecha,Concepto,Entrada,Salida', '02/06/2026,Luz,,40', ',Subtotal,0,40', ',Total general,100,40',
    ].join('\n'))));
    expect(lines(p)).toEqual(['title_row', '2026-06-01 +100 Venta', 'total_row', 'title_row', '2026-06-02 -40 Luz', 'total_row', 'total_row']);
    expect(p).toMatchObject({ statedTotals: 3, wrongTotals: [], totals: { count: 2 } });
  });

  it('una fecha combinada para varias filas vale para todas, y se dice', async () => {
    const p = await read(await xlsx([
      ['Fecha', 'Concepto', 'Monto'],
      [day(2026, 6, 1), 'Venta', 100],
      [null, 'Hielo', -20],
      [null, 'Pan', -30],
      [day(2026, 6, 3), 'Venta', 90],
    ], { '1,0': 3 }));
    expect(lines(p)).toEqual(['2026-06-01 +100 Venta', '2026-06-01 -20 Hielo', '2026-06-01 -30 Pan', '2026-06-03 +90 Venta']);
    expect(p.rows.map((r) => r.issues)).toEqual([[], ['date_from_above'], ['date_from_above'], []]);
  });

  it('un monto sin signos: lo dicen la categoría, la costumbre y las palabras; lo demás se pregunta', async () => {
    await h.cuadra.transactions.create({ accountId: cash, kind: 'income', amountMinor: 100, date: '2026-05-01', description: 'Clases de baile' });
    const p = await read(csv(latin1('Fecha,Concepto,Categoría,Monto\n01/06/2026,Mostrador,Ventas,100\n02/06/2026,Hielo,Mercancía,20\n03/06/2026,Clases de baile,,50\n04/06/2026,Venta de pan,,10\n05/06/2026,Pago del camión,,60\n06/06/2026,Zapatos,,70\n')));
    expect(p.rows.map((r) => r.draft!.kind)).toEqual(['income', 'expense', 'income', 'income', 'expense', 'expense']);
    expect(p.rows.filter((r) => r.issues.includes('unclear_kind')).map((r) => r.draft!.description)).toEqual(['Zapatos']);
    const mapping = (positive: 'in' | 'out') => ({ amount: { mode: 'signed', column: 2, positive } }) as const;
    const raw = csv(latin1('Fecha,Concepto,Monto\n06/06/2026,Zapatos,70\n'));
    expect((await read(raw, mapping('in'))).rows[0]!.draft!.kind).toBe('income');
    expect((await read(raw, mapping('out'))).rows[0]).toMatchObject({ draft: { kind: 'expense' }, issues: [] });
  });

  it('las columnas dicen «Entró» y «Salió», como habla la gente', async () => {
    const p = await read(csv(latin1('Fecha;Detalle;Entr\xf3;Sali\xf3\n2/6/2026;Venta de cemento;12.500,00;\n;Flete;;1.800,00\n')));
    expect(lines(p)).toEqual(['2026-06-02 +12500 Venta de cemento', '2026-06-02 -1800 Flete']);
  });

  it('una columna «Gasto» sola son gastos, y «Gasto» con nombres es el concepto', async () => {
    expect(lines(await read(csv(latin1('Fecha,Concepto,Gasto\n01/06/2026,Hielo,20\n'))))).toEqual(['2026-06-01 -20 Hielo']);
    expect(lines(await read(csv(latin1('Fecha,Gasto,Monto\n01/06/2026,Compra de hielo,-20\n'))))).toEqual(['2026-06-01 -20 Compra de hielo']);
  });

  it('tipo venta o compra, y la forma de pago no es un pago', async () => {
    const raw = csv(latin1('Fecha,Concepto,Tipo,Monto,Forma de pago,Cliente\n01/06/2026,Pan,Venta,100,Efectivo,Ana Pérez\n02/06/2026,Harina,Compra,40,Tarjeta,\n'));
    const p = await read(raw);
    expect(lines(p)).toEqual(['2026-06-01 +100 Pan', '2026-06-02 -40 Harina']);
    expect(p.rows[0]!.draft!.values).toEqual({ [who.id]: { type: 'list', optionId: who.options['Ana Pérez']! } } satisfies FieldValues);
  });

  it('sin cabecera, la primera fila también es un movimiento', async () => {
    const raw = csv(latin1('01/06/2026,Venta,100.00\n02/06/2026,Hielo,-20.00\n'));
    expect(raw.headerRowIndex).toBeNull();
    expect(lines(await read(raw))).toEqual(['2026-06-01 +100 Venta', '2026-06-02 -20 Hielo']);
  });

  it('una cuenta que aquí se llama de otro modo se pregunta una vez y vale para todas', async () => {
    const raw = csv(latin1('Fecha,Concepto,Monto,Cuenta\n01/06/2026,Venta,100,POPULAR\n02/06/2026,Hielo,-20,Popular\n03/06/2026,Pan,-10,Caja\n'));
    const p = await read(raw);
    expect(p.unknownAccounts).toEqual([{ name: 'POPULAR', rowCount: 2 }]);
    const fixed = await read(raw, { accountMap: { POPULAR: bank } });
    expect(fixed.rows.map((r) => r.draft?.accountId)).toEqual([bank, bank, cash]);
  });

  it('un estado de cuenta se reconoce por su saldo; el libro propio, no', async () => {
    const fields = await h.cuadra.fields.list(ws);
    const looks = (text: string) => {
      const raw = csv(latin1(text));
      return imp().looksLikeStatement(raw, imp().suggestMapping(raw, fields), fields, { code: 'DOP', minorDigits: 2 });
    };
    expect(looks('Fecha,Descripcion,Debito,Credito,Balance\n01/06/2026,DEPOSITO,,100.00,600.00\n02/06/2026,RETIRO,50.00,,550.00\n03/06/2026,COMISION,5.00,,545.00\n04/06/2026,ABONO,,10.00,555.00\n')).toBe(true);
    expect(looks('Fecha,Concepto,Monto,Categoría,Saldo\n01/06/2026,A,100,Ventas,600\n02/06/2026,B,-50,Mercancía,550\n03/06/2026,C,-5,Mercancía,545\n')).toBe(false);
    expect(looks('Fecha,Concepto,Monto\n01/06/2026,A,100\n02/06/2026,B,-50\n03/06/2026,C,-5\n')).toBe(false);
  });
});

describe('lo que sale de Cuadra vuelve a entrar', () => {
  it('con sus transferencias, sin las anuladas y sin repetir nada', async () => {
    const T = h.cuadra.transactions;
    await T.create({ accountId: cash, kind: 'income', amountMinor: 10_000, date: '2026-06-01', description: 'Venta', values: { [cat.id]: { type: 'list', optionId: cat.options['Ventas']! } } });
    await T.createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 5_000, date: '2026-06-02', description: 'Depósito' });
    const wrong = (await T.create({ accountId: cash, kind: 'expense', amountMinor: 700, date: '2026-06-03', description: 'Error' })).value.id;
    await T.void(wrong);
    const { transactionsToSheet, sheetToRows } = await import('../export/tabular');
    const { csvText } = await import('../tabular/csv');
    const rows = (await h.cuadra.queries.listTransactions(ws, { filter: { includeVoided: true } as never })).items;
    const sheet = transactionsToSheet(rows, await h.cuadra.fields.list(ws), { accounts: await h.cuadra.accounts.list(ws), currency: { code: 'DOP', minorDigits: 2 } });
    const raw = imp().parse(csvText(sheetToRows(sheet).map((r) => r.map((c) => (c === null ? '' : String(c))))));

    // En este mismo libro no hay nada nuevo.
    expect((await read(raw)).rows.filter((r) => !r.skipByDefault)).toEqual([]);

    // En otro con las mismas cuentas entra entero: la transferencia, una sola vez.
    const other = await seedWorkspace(h);
    const caja = await seedAccount(h, other, { name: 'Caja' });
    const banco = await seedAccount(h, other, { name: 'Banco' });
    const mapping = imp().suggestMapping(raw, await h.cuadra.fields.list(other)) as ColumnMapping;
    const p = await imp().preview(other, caja, raw, mapping);
    expect(p.totals).toMatchObject({ inMinor: 10_000, outMinor: 0, transferMinor: 5_000, count: 2 });
    const done = await imp().commit(other, caja, p, { include: p.rows.filter((r) => !r.skipByDefault).map((r) => r.index), fileName: 'libro.csv', mapping });
    expect(done.value.check).toMatchObject({ matches: true });
    expect(await Promise.all([caja, banco].map((id) => balanceOf(h.driver, id)))).toEqual([5_000, 5_000]);
  });
});

describe('un texto pegado', () => {
  const paste = (text: string) => imp().previewText(ws, cash, text);

  it('una lista de una conversación', async () => {
    const p = await paste('Gastos del 10/06:\n- hielo 300\n- pan del día 150.50\n- le pagué a Ana Pérez 1,000\nvendí 2500 ayer\nTotal: 1450.50\n');
    expect(p.rows.map(brief)).toEqual(['2026-06-10 -300 Hielo', '2026-06-10 -150.5 Pan del día', '2026-06-10 -1000 Ana Pérez', '2026-06-14 +2500 Ventas', 'total_row']);
  });

  it('columnas copiadas de una hoja son una tabla; una frase con comas, no', () => {
    expect(imp().pastedTable('Fecha\tConcepto\tMonto\n01/06/2026\tVenta\t100\n02/06/2026\tHielo\t-20')?.rows).toHaveLength(2);
    expect(imp().pastedTable('hielo 300, pan 150, luz 90\nayer gasolina 500')).toBeNull();
  });

  it('más de 300 renglones entran todos', async () => {
    const p = await paste(Array.from({ length: 1_000 }, (_, i) => `gasté ${i + 100} en cosa ${'abc'[i % 3]}`).join('\n'));
    expect(p.totals.count).toBe(1_000);
  });
});

describe('el mismo archivo dos veces', () => {
  const FILE = 'Fecha,Concepto,Monto,Categoría\n01/06/2026,Venta,100.00,Ventas\n02/06/2026,Hielo,-20.00,Mercancía\n03/06/2026,Bombillas,-15.00,Ferretería\n';
  const bring = async (raw: RawTable) => {
    const mapping = imp().suggestMapping(raw, await h.cuadra.fields.list(ws)) as ColumnMapping;
    const p = await imp().preview(ws, cash, raw, mapping);
    return (await imp().commit(ws, cash, p, { include: p.rows.filter((r) => !r.skipByDefault).map((r) => r.index), fileName: 'junio.csv', mapping })).value;
  };

  it('no repite nada y lo dice, aunque después se corrigiera', async () => {
    const first = await bring(csv(latin1(FILE)));
    await h.cuadra.transactions.update(first.rows[1]!.transactionId, { description: 'Bolsas de hielo', amountMinor: 2_500 });
    const p = await read(csv(latin1(FILE)));
    expect(p.earlier).toMatchObject({ batchId: first.batchId, label: 'junio.csv' });
    expect(p.rows.map((r) => [r.status, r.duplicateOf?.transactionId])).toEqual(first.rows.map((r) => ['duplicate', r.transactionId]));
    expect(p.totals.count).toBe(0);
  });

  it('deshecho, vuelve a entrar; y las categorías que creó se van con él', async () => {
    const first = await bring(csv(latin1(FILE)));
    const active = async () => (await h.cuadra.fields.list(ws)).find((f) => f.id === cat.id)!.options.filter((o) => o.active).map((o) => o.label);
    expect(await active()).toContain('Ferretería');
    await h.cuadra.batches.void(first.batchId);
    expect(await active()).not.toContain('Ferretería');
    const p = await read(csv(latin1(FILE)));
    expect([p.earlier, p.totals.count]).toEqual([null, 3]);
    await h.cuadra.batches.restore(first.batchId);
    expect(await active()).toContain('Ferretería');
  });

  it('una categoría creada que ya se usa en otra cosa se queda', async () => {
    const first = await bring(csv(latin1(FILE)));
    const made = (await h.cuadra.fields.list(ws)).find((f) => f.id === cat.id)!.options.find((o) => o.label === 'Ferretería')!.id;
    await h.cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 1, date: '2026-06-10', description: 'Clavos', values: { [cat.id]: { type: 'list', optionId: made } } });
    await h.cuadra.batches.void(first.batchId);
    expect((await h.cuadra.fields.list(ws)).find((f) => f.id === cat.id)!.options.find((o) => o.id === made)!.active).toBe(true);
  });
});

describe('un archivo grande', () => {
  const N = 20_000;
  const big = (): RawTable => ({
    headers: ['Fecha', 'Concepto', 'Monto'],
    rows: Array.from({ length: N }, (_, i) => [`${String((i % 28) + 1).padStart(2, '0')}/0${(i % 5) + 1}/2026`, `Compra ${['hielo', 'pan', 'gas', 'luz'][i % 4]} ${i}`, String(-(i + 1))]),
  });

  it('dice por dónde va, cede el hilo y se puede cancelar sin dejar nada', async () => {
    const raw = big();
    const mapping = imp().suggestMapping(raw, []) as ColumnMapping;
    const seen: string[] = [];
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 5);
    const p = await imp().preview(ws, cash, raw, mapping, { onProgress: (x) => seen.push(x.phase) });
    clearInterval(timer);
    expect(p.totals.count).toBe(N);
    expect([...new Set(seen)]).toEqual(['read', 'compare', 'propose']);
    expect(ticks).toBeGreaterThan(3);

    const stop = new AbortController();
    const saving = imp().commit(ws, cash, p, { include: p.rows.map((r) => r.index), fileName: 'grande.csv', mapping, signal: stop.signal, onProgress: (x) => x.done >= 5_000 && stop.abort() });
    await expect(saving).rejects.toMatchObject({ name: 'AbortError' });
    expect(await h.driver.get('SELECT (SELECT COUNT(*) FROM transactions) AS t, (SELECT COUNT(*) FROM batches) AS b')).toEqual({ t: 0, b: 0 });
  }, 60_000);
});
