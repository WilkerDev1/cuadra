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
import { isComplete, statementTable } from './table';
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

  it('una costumbre que solo coincide al quitar los números propone el lado, pero se pregunta', async () => {
    const T = h.cuadra.transactions;
    await T.create({ accountId: cash, kind: 'income', amountMinor: 100, date: '2026-05-01', description: 'Terminal 0231' });
    await T.create({ accountId: cash, kind: 'expense', amountMinor: 100, date: '2026-05-01', description: 'Compra El Sol 8871' });
    await T.create({ accountId: cash, kind: 'income', amountMinor: 100, date: '2026-05-01', description: 'Retiro 15' });
    // La misma cifra es la misma costumbre; con otra, solo si además lo dicen las palabras de la línea.
    const p = await read(imp().parse('Fecha,Concepto,Monto\n01/06/2026,Terminal 0231,50\n02/06/2026,Terminal 0977,70\n03/06/2026,Compra El Sol 4532,80\n04/06/2026,Retiro 99,90\n'));
    expect(p.rows.map(side)).toEqual(['+50', '+70?', '-80', '+90?']);

    const pasted = await imp().previewText(ws, cash, '3 junio Terminal 0231 RD$50\n4 junio Terminal 0977 RD$70');
    expect(pasted.rows.map(side)).toEqual(['+50', '+70?']);
  });

  it('«Todos salen» o «Todos entran», dicho por la persona, es literal; lo que dice el nombre de la columna, no', async () => {
    const raw = imp().parse('Fecha,Concepto,Gasto\n01/06/2026,Saldo inicial,900\n01/06/2026,Luz,-500\n02/06/2026,Agua,-200\n03/06/2026,Reverso,50\n04/06/2026,Ajuste,20 CR\n');
    const sides = async (amount?: ColumnMapping['amount']) => (await read(raw, amount === undefined ? {} : { amount })).rows.map(side).join(' ');
    // Por la columna «Gasto»: la mayoría escribe con menos, así que lo positivo es una devolución.
    expect(await sides()).toBe('S-900 -500 -200 +50 +20');
    // Una marca escrita en la fila vale siempre.
    expect(await sides({ mode: 'one_side', column: 2, side: 'out' })).toBe('S-900 -500 -200 -50 +20');
    expect(await sides({ mode: 'one_side', column: 2, side: 'in' })).toBe('S+900 +500 +200 +50 +20');
  });

  it('en una tarjeta, si casi todo viene en positivo, eso son las compras', async () => {
    const sides = async (text: string) => (await read(imp().parse(`Fecha,Concepto,Monto\n${text}`))).rows.map(side).join(' ');
    const bankWay = '01/06/2026,Saldo anterior,900\n02/06/2026,SUPER,100\n03/06/2026,FARMACIA,50\n04/06/2026,PAGO,-150\n';
    expect(await sides(bankWay)).toBe('S+900 +100 +50 -150');
    cash = await seedAccount(h, ws, { name: 'Visa', type: 'card' });
    expect(await sides(bankWay)).toBe('S-900 -100 -50 +150');
    // La que ya escribe las compras con menos se queda como está.
    expect(await sides('02/06/2026,SUPER,-100\n03/06/2026,FARMACIA,-50\n04/06/2026,PAGO,150\n')).toBe('-100 -50 +150');
    // Una y una: no se sabe, se pregunta.
    expect(await sides('02/06/2026,SUPER,100\n04/06/2026,PAGO,-150\n')).toBe('-100? -150?');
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

/** «+500» entró, «-200» salió, «?» se pregunta, «S» saldo inicial; lo que no entra, por qué. */
const side = (r: ImportPreviewRow) => {
  if (r.draft === null) return r.issues[0]!;
  const into = r.opening === null ? r.draft.kind === 'income' : r.opening.direction === 'in';
  return `${r.opening === null ? '' : 'S'}${into ? '+' : '-'}${r.draft.amountMinor / 100}${r.issues.includes('unclear_kind') ? '?' : ''}`;
};

describe('entró o salió', () => {
  it.each<[string, string, string[], string]>([
    // 1. Columna que ya dice de qué lado es.
    ['salidas en negativo o entre paréntesis', 'Concepto,Débito', ['Luz,-500', 'Agua,(200.00)'], '-500 -200'],
    ['una columna «Gasto» en negativo', 'Concepto,Gasto', ['Luz,-500', 'Agua,-200'], '-500 -200'],
    ['débito y crédito, con el total debajo', 'Concepto,Débito,Crédito', ['Luz,-500,', 'Agua,-200,', 'Venta,,900', ',Total,700,900'], '-500 -200 +900 total_row'],
    ['mayoría negativa: lo positivo es devolución', 'Concepto,Débito', ['Luz,-500', 'Agua,-200', 'Reverso comisión,50'], '-500 -200 +50'],
    ['mayoría positiva: lo negativo es devolución', 'Concepto,Débito', ['Luz,500', 'Agua,200', 'Reverso,-50'], '-500 -200 +50'],
    ['un solo valor es del lado de la columna', 'Concepto,Crédito', ['Venta,-500'], '+500'],
    ['empate: se pregunta', 'Concepto,Débito', ['Luz,500', 'Reverso,-50'], '-500? -50?'],
    ['en una columna de entradas, al revés', 'Concepto,Ingreso', ['Venta,-500', 'Venta lunes,-200', 'Devuelto,50'], '+500 +200 -50'],
    ['anuladas y totales no cuentan para la mayoría', 'Concepto,Débito,Estado', ['Luz,-500,', 'a,300,Anulado', 'b,400,Anulado', ',Total,-500,'], '-500 voided_row voided_row total_row'],
    ['«Monto Débito» y «Monto Crédito» son dos columnas', 'Concepto,Monto Débito,Monto Crédito', ['Luz,500,', 'Venta,,900'], '-500 +900'],
    // 2. Marcas explícitas.
    ['CR, DB, Dr y «+» sin ningún negativo', 'Concepto,Monto', ['TRF 1,500.00 CR', 'TRF 2,+900.00', 'a,300 Dr', 'b,100DB', 'c,200 Cr'], '+500 +900 -300 -100 +200'],
    ['la marca manda sobre la columna', 'Concepto,Débito', ['x,500', 'y,20 CR'], '-500 +20'],
    ['sin signos ni marcas, lo que diga cada fila', 'Concepto,Monto', ['Venta,500', 'Hielo,50'], '+500 -50?'],
    ['con algún negativo, el signo', 'Concepto,Monto', ['a,100', 'b,-50'], '+100 -50'],
    // 3. Columna «Tipo».
    ['solo lo reconocido decide', 'Concepto,Tipo,Monto', ['a,Ingreso,100', 'b,Gasto,50', 'c,Ingreso,100', 'd,Cobro factura,900', 'e,,700', 'f,Devolución,70', 'g,Transferencia,40'], '+100 -50 +100 -900? -700? -70? -40?'],
    ['«Consumo» dice salida, en la columna Tipo', 'Concepto,Tipo,Monto', ['a,Consumo,100', 'b,Consumos,50'], '-100 -50'],
    ['y en la cabecera', 'Concepto,Consumos,Abonos', ['a,100,', 'b,,50'], '-100 +50'],
    ['una columna «Consumo» con nombres es el concepto', 'Consumo,Monto', ['Consumo de luz,-100', 'Consumo,-50'], '-100 -50'],
    ['«CR/DB» con letras debajo dice el lado, digan lo que digan las palabras', 'Concepto,CR/DB,Monto', ['DEPOSITO DEVUELTO,DB,100', 'PAGO RECIBIDO,CR,200'], '-100 +200'],
    ['y «DR/CR»', 'Concepto,DR/CR,Monto', ['DEPOSITO DEVUELTO,DR,100', 'PAGO RECIBIDO,CR,200'], '-100 +200'],
    ['y «Débito/Crédito»', 'Concepto,Débito/Crédito,Monto', ['DEPOSITO DEVUELTO,D,100', 'PAGO RECIBIDO,C,200'], '-100 +200'],
    ['y «Debit/Credit»', 'Concepto,Debit/Credit,Amount', ['DEPOSITO DEVUELTO,Debit,100', 'PAGO RECIBIDO,Credit,200'], '-100 +200'],
    ['«Tipo» reconocido a medias: eso decide y lo demás se pregunta', 'Concepto,Tipo,Monto', ['Venta devuelta,Débito,100', 'Pago de Juan,Crédito,200', 'Cargo mensual,ND,5', 'x,NC,6'], '-100 +200 -5? -6?'],
    ['«Contado» o «Crédito» dice cómo se pagó, no el lado', 'Concepto,Tipo,Monto', ['Compra de harina,Crédito,100', 'Compra de azúcar,Crédito,200', 'Compra de sal,Contado,5'], '-100 -200 -5'],
    // 4. Saldo inicial.
    ['saldo inicial sin signo: a favor', 'Concepto,Monto', ['Saldo inicial,10000', 'Venta,500'], 'S+10000 +500'],
    ['saldo inicial con menos', 'Concepto,Monto', ['Saldo inicial,-100', 'Venta,500', 'Hielo,-20'], 'S-100 +500 -20'],
    ['saldo inicial entre paréntesis', 'Concepto,Monto', ['Saldo inicial,(100)', 'Venta,500'], 'S-100 +500'],
    ['saldo inicial en la columna de salida', 'Concepto,Débito,Crédito', ['Saldo inicial,100,', 'Venta,,500'], 'S-100 +500'],
    ['saldo inicial en la de entrada', 'Concepto,Débito,Crédito', ['Saldo inicial,,100', 'Luz,50,'], 'S+100 -50'],
    // 5. Totales y saldos.
    ['totales y saldos no son movimientos', 'Concepto,Monto', ['Venta,100', 'Venta lunes,200', ',Gran total,300', ',Suma,300', ',Monto total,300', ',Saldo anterior,80', ',Saldo,300', '30/06/2026,Saldo final,300', '30/06/2026,SALDO AL CIERRE,300', '30/06/2026,Saldo disponible al 30/06,300'], '+100 +200 total_row total_row total_row total_row total_row total_row total_row total_row'],
    ['«Total del mes» con fecha, si cuadra, es un total', 'Concepto,Monto', ['Hielo,-100', 'Gas,-200', 'Total del mes,-300'], '-100 -200 total_row'],
    ['si no cuadra es un movimiento: la gasolinera', 'Concepto,Monto', ['Hielo,-100', 'Total,-1500'], '-100 -1500'],
    ['el total no cuenta el saldo inicial', 'Concepto,Monto', ['Saldo inicial,10000', 'Venta,500', 'Venta lunes,300', 'Total,800'], 'S+10000 +500 +300 total_row'],
    ['ni lo que está en otra moneda', 'Concepto,Monto,Moneda', ['Pan,-50,DOP', 'Hosting,-10,USD', 'Total,-50,DOP'], '-50 foreign_currency total_row'],
    ['un saldo que solo viene en la columna del saldo no es un movimiento', 'Concepto,Débito,Crédito,Balance', ['BALANCE ANTERIOR,,,10000', 'BALANCE INICIAL,0.00,0.00,10000', 'Luz,100,,9900'], 'total_row total_row -100'],
    // Las gasolineras no contaron para saber cómo escribe su columna: si la contradicen, se pregunta.
    ['solo gasolineras en una columna de gasto', 'Concepto,Gasto', ['Total,-1500', 'Total,-1400'], '-1500? -1400?'],
    ['una gasolinera junto a una devolución', 'Concepto,Débito', ['Total,-1500', 'Reverso,20'], '-1500? -20'],
  ])('%s', async (_, header, rows, want) => {
    // Sin fecha si la fila empieza por coma; con la suya si ya la trae.
    const file = [`Fecha,${header}`, ...rows.map((r) => (/^(?:,|\d\d\/)/.test(r) ? r : `01/06/2026,${r}`))].join('\n');
    expect((await read(imp().parse(file))).rows.map(side).join(' ')).toBe(want);
  });

  it.each([
    ['saldo inicial 10000', 'S+10000'],
    ['saldo inicial -500', 'S-500'],
    ['saldo inicial (500)', 'S-500'],
    ['saldo al cierre: 900', 'total_row'],
    ['pagué 300 del saldo final de la nevera', '-300'],
  ])('en un texto pegado, «%s»', async (text, want) => {
    expect((await imp().previewText(ws, cash, text)).rows.map(side)).toEqual([want]);
  });
});

describe('otra moneda', () => {
  it('de la columna «Moneda», del monto o de su cabecera: se queda fuera', async () => {
    const column = await read(imp().parse('Fecha,Concepto,Monto,Moneda\n01/06/2026,Hosting,-100,USD\n02/06/2026,Luz,-100,DOP\n03/06/2026,Pan,-50,pesos\n04/06/2026,Café,-20,RD$\n05/06/2026,Té,-10,MN\n'));
    expect(column.rows.map(side)).toEqual(['foreign_currency', '-100', '-50', '-20', '-10']);
    expect((await read(imp().parse('Fecha,Concepto,Monto\n01/06/2026,Hosting,US$ -40\n'))).rows.map(side)).toEqual(['foreign_currency']);
    expect((await read(imp().parse('Fecha,Concepto,Monto (USD)\n01/06/2026,Hosting,-40\n'))).rows.map(side)).toEqual(['foreign_currency']);
  });

  it('como la escriben: «US Dollar», «Dólar estadounidense» o «RD» a secas', async () => {
    const written = ['RD', 'R.D.', 'US Dollar', 'US Dollars', 'Dólar estadounidense', 'Dólares estadounidenses'];
    const raw = imp().parse(['Fecha,Concepto,Monto,Moneda', ...written.map((m, i) => `0${i + 1}/06/2026,a,-5,${m}`)].join('\n'));
    const foreign = (p: ImportPreview) => p.rows.map((r) => r.issues.includes('foreign_currency'));
    expect(foreign(await read(raw))).toEqual([false, false, true, true, true, true]);

    const usd = await seedWorkspace(h);
    await h.driver.run("UPDATE workspaces SET currency_code = 'USD' WHERE id = ?", [usd]);
    const box = await seedAccount(h, usd, { name: 'Caja' });
    const inUsd = (table: RawTable) => imp().preview(usd, box, table, imp().suggestMapping(table, []) as ColumnMapping);
    expect(foreign(await inUsd(raw))).toEqual([true, true, false, false, false, false]);
    // También junto al monto o en su cabecera.
    expect(foreign(await inUsd(imp().parse('Fecha,Concepto,Monto RD\n01/06/2026,a,-5\n')))).toEqual([true]);
    expect(lines(await inUsd(imp().parse('Fecha,Concepto,Monto\n01/06/2026,a,US Dollar -40\n')))).toEqual(['2026-06-01 -40 a']);
    expect(foreign(await read(imp().parse('Fecha,Concepto,Monto (US Dollar)\n01/06/2026,a,-5\n')))).toEqual([true]);
    expect(lines(await read(imp().parse('Fecha,Concepto,Monto\n01/06/2026,a,"RD -1,500"\n')))).toEqual(['2026-06-01 -1500 a']);
  });

  it('«Moneda Nacional» con cifras es el monto, y un número de moneda no dice cuál es', async () => {
    const amounts = await read(imp().parse('Fecha,Concepto,Moneda Nacional\n01/06/2026,Pan,-50\n02/06/2026,Venta,500\n'));
    expect(amounts.rows.map(side)).toEqual(['-50', '+500']);
    const code = await read(imp().parse('Fecha,Concepto,Monto,Moneda\n01/06/2026,Pan,-50,214\n'));
    expect(code.rows.map(side)).toEqual(['-50']);
  });
});

describe('bancos y pasarelas de fuera', () => {
  const sides = async (text: string) => (await read(imp().parse(text))).rows.map(side);

  it('con «Bruto» y «Neto», lo que se movió es el neto: la comisión no se pierde', async () => {
    expect(await sides('Date,Name,Gross,Fee,Net\n13/06/2026,Cliente,"1,000.00",-54.00,946.00\n14/06/2026,Host,-200.00,0.00,-200.00\n')).toEqual(['+946', '-200']);
    expect(await sides('Fecha,Concepto,Monto bruto,Comisión,Monto neto\n13/06/2026,Cliente,1000,-54,946\n14/06/2026,Host,-200,0,-200\n')).toEqual(['+946', '-200']);
  });

  it('lo cancelado o rechazado no movió dinero, y lo pendiente todavía no', async () => {
    const states = ['Cancelled', 'Canceled', 'Declined', 'Denied', 'Failed', 'Rechazado', 'Pending', 'Pendiente', 'Completed'];
    expect(await sides(['Fecha,Concepto,Monto,Estado', ...states.map((s) => `01/06/2026,${s},-5,${s}`)].join('\n'))).toEqual([...Array<string>(6).fill('voided_row'), 'pending', 'pending', '-5']);
  });

  it('las fechas mes/día que pasan del 12 se reconocen solas', async () => {
    for (const head of ['Date,Description,Amount\n', '']) {
      expect(lines(await read(imp().parse(`${head}06/13/2026,ATM,-40\n06/14/2026,DEP,100\n`)))).toEqual(['2026-06-13 -40 ATM', '2026-06-14 +100 DEP']);
    }
  });

  it('con varias columnas de números sin nombre conocido, un número de fila no se toma por el monto: se pregunta', () => {
    expect(imp().suggestMapping(imp().parse('ID,Fecha,Concepto,Source amount\n1,01/06/2026,a,100\n2,02/06/2026,b,70\n'), []).amount).toBeUndefined();
    expect(imp().suggestMapping(imp().parse('Fecha,Concepto,Enviado\n01/06/2026,a,100\n'), []).amount).toMatchObject({ column: 2 });
  });

  it('«Monto» combinado sobre «Débito» y «Crédito»: mandan los nombres de abajo', async () => {
    const p = await read(await xlsx([
      ['Fecha', 'Descripción', 'Monto', null, 'Balance'],
      [null, null, 'Débito', 'Crédito', null],
      [day(2026, 6, 1), 'Luz', 100, null, 900],
      [day(2026, 6, 2), 'Venta', null, 50, 950],
    ]));
    expect(lines(p)).toEqual(['2026-06-01 -100 Luz', '2026-06-02 +50 Venta']);
  });

  it('«Withdrawals» y «Deposits», «Money out» y «Money in» son dos columnas', async () => {
    for (const [out, into] of [['Withdrawals', 'Deposits'], ['Money out', 'Money in'], ['Debit', 'Credit']]) {
      expect(await sides(`Date,Description,${out},${into}\n01/06/2026,a,45.10,\n02/06/2026,b,,100\n`)).toEqual(['-45.1', '+100']);
    }
  });

  it('con moneda de origen y de destino, basta que una sea otra para quedarse fuera', async () => {
    expect(await sides('Date,Description,Amount,Source currency,Target currency\n13/06/2026,a,-10,DOP,USD\n14/06/2026,b,-20,DOP,DOP\n')).toEqual(['foreign_currency', '-20']);
  });
});

describe('un archivo del banco solo con entradas', () => {
  it('el signo es el del banco: no se adivina por las palabras', async () => {
    const lines = ['TRF 001', 'Pago de intereses'].map((description) => ({ date: '2026-06-01', description, amountMinor: 50_000, reference: '' }));
    expect((await read(statementTable(lines as never, 2))).rows.map(side)).toEqual(['+500', '+500']);
  });
});

describe('una transferencia vista desde los dos lados', () => {
  const file = (second: string, date = '01/06/2026') => imp().parse(`Fecha,Concepto,Monto,Cuenta,Cuenta destino\n01/06/2026,Envío a caja,-500,Banco,Caja\n${date},Recibido del banco,${second}\n`);

  it.each([
    ['en espejo y el mismo día, cada banco con su texto, es una', '500,Caja,Banco', '01/06/2026', [[], ['other_side']]],
    ['a tres días o menos se avisa', '500,Caja,Banco', '04/06/2026', [[], ['possible_duplicate']]],
    ['dos veces en la misma dirección son dos', '-500,Banco,Caja', '01/06/2026', [[], []]],
  ])('%s', async (_, second, date, want) => {
    expect((await read(file(second, date))).rows.map((r) => r.issues)).toEqual(want);
  });

  it('lo mismo a otra cuenta no está repetido; a la misma, sí', async () => {
    await seedAccount(h, ws, { name: 'Ahorro' });
    const to = (...names: string[]) => read(imp().parse(`Fecha,Concepto,Monto,Cuenta,Cuenta destino\n${names.map((n) => `01/06/2026,Traspaso,-500,Banco,${n}\n`).join('')}`));
    const first = await to('Caja');
    await imp().commit(ws, cash, first, { include: [0], fileName: 'uno.csv' });
    const again = await to('Caja', 'Ahorro');
    expect(again.rows.map((r) => [r.status, r.issues])).toEqual([['duplicate', []], ['ok', []]]);
    await imp().commit(ws, cash, again, { include: [1], fileName: 'dos.csv' });
    expect(await Promise.all([bank, cash].map((id) => balanceOf(h.driver, id)))).toEqual([-100_000, 50_000]);
  });

  it('el movimiento de la cuenta, visto sin decir a dónde fue, sigue siendo el mismo', async () => {
    await imp().commit(ws, cash, await read(file('-500,Banco,Caja', '09/06/2026')), { include: [0], fileName: 'uno.csv' });
    const alone = await read(imp().parse('Fecha,Concepto,Monto,Cuenta\n01/06/2026,Envío a caja,-500,Banco\n'));
    expect(alone.rows.map((r) => r.status)).toEqual(['duplicate']);
  });
});

describe('fechas y pegados', () => {
  it('la fecha que se hereda es la última escrita, aunque fuera de una anulada', async () => {
    const p = await read(imp().parse('Fecha,Concepto,Monto,Estado\n01/05/2026,a,-1,\n20/05/2026,b,-2,Anulado\n,c,-3,\n'));
    expect(lines(p)).toEqual(['2026-05-01 -1 a', 'voided_row', '2026-05-20 -3 c']);
  });

  it('dos columnas sin cabecera no son una tabla: no se pierde el primer renglón', async () => {
    const text = 'Pan\t50\nLeche\t80\nHuevos\t90';
    expect(imp().pastedTable(text)).toBeNull();
    expect(lines(await imp().previewText(ws, cash, text))).toEqual(['2026-06-15 -50 Pan', '2026-06-15 -80 Leche', '2026-06-15 -90 Huevos']);
  });

  it('en una lista, la cuenta elegida manda sobre la costumbre', async () => {
    await h.cuadra.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 30_000, date: '2026-06-10', description: 'Hielo' });
    const p = await imp().previewText(ws, cash, 'ayer gasté 500 hielo\nayer gasté 300 otra cosa');
    expect(p.rows.map((r) => r.draft?.accountId)).toEqual([cash, cash]);
  });

  it('una categoría escrita con su nombre delante no se pierde', async () => {
    const made = (await h.cuadra.fields.addOption(cat.id, { label: 'Compra de materiales', appliesTo: 'out' })).value.id;
    const p = await imp().previewText(ws, cash, 'gasté 500 tela categoria: materiales');
    expect(p.rows[0]!.draft?.values?.[cat.id]).toEqual({ type: 'list', optionId: made });
  });

  it('con tres decimales, «1.250» es uno y cuarto', async () => {
    const other = await seedWorkspace(h, { minorDigits: 3 });
    const caja = await seedAccount(h, other, { name: 'Caja' });
    const raw = imp().parse('Fecha,Concepto,Salida\n01/06/2026,Pan,1.250\n02/06/2026,Luz,45.500\n');
    const mapping = imp().suggestMapping(raw, []) as ColumnMapping;
    expect((await imp().preview(other, caja, raw, mapping)).rows.map((r) => r.draft?.amountMinor)).toEqual([1_250, 45_500]);
  });
});

describe('lo que sale de Cuadra vuelve a entrar', () => {
  const exported = async () => {
    const { transactionsToSheet } = await import('../export/tabular');
    const { sheetsToCsv } = await import('../../app/data/sheets');
    const rows = (await h.cuadra.queries.listTransactions(ws, { filter: {} })).items;
    const sheet = transactionsToSheet(rows, await h.cuadra.fields.list(ws), { accounts: await h.cuadra.accounts.list(ws), currency: { code: 'DOP', minorDigits: 2 } });
    return imp().parse(sheetsToCsv([sheet]));
  };

  it('una compra dividida se reconoce por sus partes, y no dos veces', async () => {
    const T = h.cuadra.transactions;
    const id = (await T.create({ accountId: cash, kind: 'expense', amountMinor: 3_000, date: '2026-06-01', description: 'Súper' })).value.id;
    await T.split(id, { parts: [{ amountMinor: 1_000 }, { amountMinor: 2_000 }] });
    expect((await read(await exported())).rows.map((r) => r.status)).toEqual(['duplicate', 'duplicate']);
    // El recibo entero ya está gastado: sus partes, además, serían otra compra.
    const both = imp().parse('Fecha,Concepto,Monto,Parte\n01/06/2026,Súper,-30,\n01/06/2026,Súper,-10,1 de 2\n01/06/2026,Súper,-20,2 de 2\n');
    expect((await read(both)).rows.map((r) => r.status)).toEqual(['duplicate', 'ok', 'ok']);
  });

  it('el Excel de Movimientos vuelve sin un solo aviso: cada renglón del pie suma lo suyo', async () => {
    const T = h.cuadra.transactions;
    const category = (name: string): FieldValues => ({ [cat.id]: { type: 'list', optionId: cat.options[name]! } });
    const opening = (await T.setOpening(cash, { amountMinor: 100_000, direction: 'in', date: '2026-05-01' })).value.id;
    await T.update(opening, { description: 'Fondo de la caja' });
    await T.create({ accountId: cash, kind: 'income', amountMinor: 10_000, date: '2026-06-01', description: 'Venta', values: category('Ventas') });
    await T.create({ accountId: cash, kind: 'expense', amountMinor: 3_000, date: '2026-06-02', description: 'Hielo', values: category('Mercancía') });
    await T.createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 5_000, date: '2026-06-03', description: 'Depósito' });
    const bought = (await T.create({ accountId: cash, kind: 'expense', amountMinor: 4_000, date: '2026-06-04', description: 'Súper' })).value.id;
    await T.split(bought, { parts: [{ amountMinor: 2_000 }, { amountMinor: 2_000 }] });
    await T.void((await T.create({ accountId: cash, kind: 'expense', amountMinor: 700, date: '2026-06-05', description: 'Error' })).value.id);
    await T.create({ accountId: cash, kind: 'expense', amountMinor: 1_500, date: '2026-06-20', description: 'Alquiler' });

    const { transactionsToSheet } = await import('../export/tabular');
    const { sheetsToXlsxBlob } = await import('../../app/data/sheets');
    const rows = (await h.cuadra.queries.listTransactions(ws, { filter: { status: 'all' } })).items;
    const sheet = transactionsToSheet(rows, await h.cuadra.fields.list(ws), { accounts: await h.cuadra.accounts.list(ws), currency: { code: 'DOP', minorDigits: 2 }, today: '2026-06-15' });
    const book = await sheetsToXlsxBlob([sheet], (await import('write-excel-file/universal')).default as never);
    const raw = imp().fromRows((await (await import('read-excel-file/universal')).default(book))[0]!.data as never);

    const here = await read(raw);
    expect(here).toMatchObject({ statedTotals: 4, wrongTotals: [] });
    expect(here.rows.filter((r) => !r.skipByDefault && r.status !== 'ignored')).toEqual([]);

    const other = await seedWorkspace(h);
    const caja = await seedAccount(h, other, { name: 'Caja' });
    const banco = await seedAccount(h, other, { name: 'Banco' });
    await seedField(h, other, { key: 'categoria', type: 'list', role: 'category', options: ['Ventas', 'Mercancía'] });
    const mapping = imp().suggestMapping(raw, await h.cuadra.fields.list(other)) as ColumnMapping;
    const p = await imp().preview(other, caja, raw, mapping);
    expect(p).toMatchObject({ statedTotals: 4, wrongTotals: [] });
    expect(p.rows.filter((r) => r.status !== 'ignored').flatMap((r) => r.issues)).toEqual([]);
    const done = await imp().commit(other, caja, p, { include: p.rows.filter((r) => !r.skipByDefault).map((r) => r.index), fileName: 'libro.xlsx', mapping });
    expect(done.value.check).toMatchObject({ matches: true, book: { inMinor: 10_000, outMinor: 8_500, transferMinor: 5_000, openingMinor: 100_000 } });
    const balances = (ids: Id[]) => Promise.all(ids.map((id) => balanceOf(h.driver, id)));
    expect(await balances([caja, banco])).toEqual(await balances([cash, bank]));
  });

  it('un renglón de total que no suma lo de su tipo sigue avisando', async () => {
    const p = await read(imp().parse([
      'Fecha,Tipo,Concepto,Entrada,Salida,Estado', '01/06/2026,Entrada,Venta,100,,Activo', '02/06/2026,Transferencia,Depósito,,50,Activo',
      '20/06/2026,Salida,Alquiler,,30,Programado', ',,Total,100,0,', ',,Total transferencias,,60,', ',,Total programado,,30,',
    ].join('\n')));
    expect(p.wrongTotals).toEqual([{ index: 4, statedMinor: 6_000, sumMinor: 5_000 }]);
  });

  it('con sus transferencias, sin las anuladas y sin repetir nada', async () => {
    const T = h.cuadra.transactions;
    await T.create({ accountId: cash, kind: 'income', amountMinor: 10_000, date: '2026-06-01', description: 'Venta', values: { [cat.id]: { type: 'list', optionId: cat.options['Ventas']! } } });
    await T.createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 5_000, date: '2026-06-02', description: 'Depósito' });
    const wrong = (await T.create({ accountId: cash, kind: 'expense', amountMinor: 700, date: '2026-06-03', description: 'Error' })).value.id;
    await T.void(wrong);
    const { transactionsToSheet } = await import('../export/tabular');
    const { sheetsToCsv } = await import('../../app/data/sheets');
    const rows = (await h.cuadra.queries.listTransactions(ws, { filter: { includeVoided: true } as never })).items;
    const sheet = transactionsToSheet(rows, await h.cuadra.fields.list(ws), { accounts: await h.cuadra.accounts.list(ws), currency: { code: 'DOP', minorDigits: 2 } });
    const raw = imp().parse(sheetsToCsv([sheet]));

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

  // El lector va por trozos: lo que dijo el encabezado vale hasta el final de la lista.
  it.each([
    ['por renglones', 700, ''],
    ['por tamaño', 250, ' de la compra grande para el negocio de la esquina, segunda entrega del camión'.repeat(2)],
  ])('el encabezado y el total valen para toda la lista, partida %s', async (_, count, tail) => {
    const lines = Array.from({ length: count }, (_x, i) => `hielo ${i + 100}${tail}`);
    const p = await paste(['Gastos del 10/06/2026:', ...lines, 'Total: 999999'].join('\n'));
    expect(p.totals.count).toBe(count);
    expect(new Set(p.rows.slice(0, count).map((r) => `${r.draft?.date} ${r.draft?.kind}`))).toEqual(new Set(['2026-06-10 expense']));
    expect(brief(p.rows.at(-1)!)).toBe('total_row');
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

  it('a otra cuenta entra entero, y a cada una una sola vez', async () => {
    await bring(csv(latin1(FILE)));
    const raw = csv(latin1(FILE));
    const mapping = imp().suggestMapping(raw, await h.cuadra.fields.list(ws)) as ColumnMapping;
    const into = (account: string) => imp().preview(ws, account, raw, mapping);
    const p = await into(bank);
    expect(p.rows.map((r) => r.status)).toEqual(['ok', 'ok', 'ok']);
    await imp().commit(ws, bank, p, { include: [0, 1, 2], fileName: 'junio.csv', mapping });
    for (const account of [cash, bank]) expect((await into(account)).rows.map((r) => r.status)).toEqual(['duplicate', 'duplicate', 'duplicate']);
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

  const options = async () => (await h.cuadra.fields.list(ws)).find((f) => f.id === cat.id)!.options;
  const made = async () => (await options()).find((o) => o.label === 'Ferretería')!;
  const OPENING = 'Fecha,Concepto,Entrada,Salida\n01/05/2026,Saldo inicial,10000,\n02/05/2026,Venta,500,\n';

  it('el saldo inicial vuelve, y deshacer y restaurar lo mueven con su lote', async () => {
    const raw = () => imp().parse(OPENING);
    const balance = () => balanceOf(h.driver, cash);
    const first = await bring(raw());
    await h.cuadra.batches.void(first.batchId);
    const second = await bring(raw());
    expect(second.check).toMatchObject({ matches: true, book: { openingMinor: 1_000_000, inMinor: 50_000 } });
    expect(second.rows[0]!.transactionId).toBe(first.rows[0]!.transactionId);
    expect((await h.cuadra.batches.list(ws)).map((b) => [b.activeCount, b.voidedCount])).toEqual([[2, 0], [0, 1]]);
    expect((await read(raw())).totals.count).toBe(0);
    await h.cuadra.batches.void(second.batchId);
    expect(await balance()).toBe(0);
    await h.cuadra.batches.restore(second.batchId);
    expect(await balance()).toBe(1_050_000);
    await h.cuadra.batches.void(second.batchId);
    await bring(raw());
    expect(await balance()).toBe(1_050_000);
  });

  it('cada lote enseña lo que es suyo, con el saldo inicial revivido', async () => {
    const first = await bring(imp().parse(OPENING));
    await h.cuadra.batches.void(first.batchId);
    const second = await bring(imp().parse(OPENING));
    const of = async (batchId: Id) => (await h.cuadra.queries.listTransactions(ws, { filter: { batchId, status: 'all' } })).items.map((t) => t.description).sort();
    expect([await of(first.batchId), await of(second.batchId)]).toEqual([['Venta'], ['Saldo inicial', 'Venta']]);
  });

  it('al restaurar vuelve la categoría que usa el lote, aunque la creara otro', async () => {
    const of = (date: string) => imp().parse(`Fecha,Concepto,Monto,Categoría\n${date},Tornillos,-1,Ferretería\n`);
    const first = await bring(of('03/06/2026'));
    const second = await bring(of('04/06/2026'));
    await h.cuadra.batches.void(second.batchId);
    await h.cuadra.batches.void(first.batchId);
    expect((await made()).active).toBe(false);
    await h.cuadra.batches.restore(second.batchId);
    expect((await made()).active).toBe(true);
  });

  it('también cuando el archivo solo trae el saldo inicial', async () => {
    const raw = () => imp().parse('Fecha,Concepto,Monto\n01/05/2026,Saldo inicial,10000\n');
    await h.cuadra.batches.void((await bring(raw())).batchId);
    const again = await bring(raw());
    expect([again.imported, await balanceOf(h.driver, cash)]).toEqual([1, 1_000_000]);
    await h.cuadra.batches.void(again.batchId);
    expect(await balanceOf(h.driver, cash)).toBe(0);
  });

  it('las categorías vuelven al traerlo otra vez, y deshacerlo otra vez las quita', async () => {
    const first = await bring(csv(latin1(FILE)));
    await h.cuadra.batches.void(first.batchId);
    const second = await bring(csv(latin1(FILE)));
    expect([second.createdOptions, (await made()).active, (await options()).filter((o) => o.label === 'Ferretería').length]).toEqual([1, true, 1]);
    expect((await h.cuadra.queries.listTransactions(ws, { filter: { batchId: second.batchId } })).items.every((t) => t.values[cat.id] !== undefined)).toBe(true);
    await h.cuadra.batches.void(second.batchId);
    expect((await made()).active).toBe(false);
  });

  it('lo que la persona archivó a mano no vuelve por restaurar ni por repetir', async () => {
    const first = await bring(csv(latin1(FILE)));
    await h.cuadra.fields.deactivateOption((await made()).id);
    await h.cuadra.batches.void(first.batchId);
    await h.cuadra.batches.restore(first.batchId);
    expect((await made()).active).toBe(false);
    await h.cuadra.batches.void(first.batchId);
    expect((await read(csv(latin1(FILE)))).rows[2]!.issues).toContain('option_inactive');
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
