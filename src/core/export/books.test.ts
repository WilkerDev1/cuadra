import { afterEach, describe, expect, it } from 'vitest';
import { sheetsToExcel } from '../../features/reports/exporters';
import es from '../../i18n/es/books';
import { addTax, booksKit, expense, income, invoice, type BooksKit } from '../../test/booksKit';
import { booksToSheets, incomeStatementToSheet } from './books';
import { LABELS_ES, sheetToRows, type Sheet } from './tabular';

let k: BooksKit;
afterEach(() => k?.driver.close());

async function pack(compare?: 'last_year') {
  k = await booksKit();
  const itbis = await addTax(k, 'ITBIS', 'vat', 1800);
  await k.cuadra.transactions.setOpening(k.acc['caja']!, { amountMinor: 1_000, direction: 'in', date: '2025-05-01' });
  await income(k, 900, 'ventas', { date: '2025-05-02' });
  await income(k, 5_000, 'ventas', { date: '2026-06-01', description: '=SUMA(A1)' });
  await expense(k, 2_000, 'mercancia', { date: '2026-06-02' });
  await expense(k, 700, 'alquiler', { date: '2026-06-03', account: 'tarjeta' });
  await invoice(k, { number: 7, lines: [{ net: 100, tax: [itbis, 18] }], date: '2026-06-05' });
  return k.cuadra.books.pack(k.ws, compare === undefined ? {} : { compare });
}
const rowsOf = (sheets: Sheet[], name: string) => sheets.find((s) => s.name === name)!.rows;
/** Suma de una columna por su clave, sin la última fila. */
const sum = (s: Sheet, key: string) => {
  const i = s.columns.findIndex((c) => c.key === key);
  return s.rows.slice(0, -1).reduce((acc, r) => acc + Number(r[i] ?? 0), 0);
};

describe('libros a hojas', () => {
  it('una portada y una hoja por documento, con sus totales', async () => {
    const sheets = booksToSheets(await pack());
    expect(sheets.map((s) => s.name)).toEqual(['Libros', 'Resultados', 'Balance general', 'Flujo de efectivo', 'Balanza', 'Diario', 'Mayor']);
    expect(rowsOf(sheets, 'Libros').slice(0, 2)).toEqual([
      ['Colmado La Esquina', '01/01/2026 a 15/06/2026', null], ['Resultados', '01/01/2026 a 15/06/2026', 'Cuenta lo que se vendió y se gastó, aunque no se haya cobrado o pagado'],
    ]);
    expect(rowsOf(sheets, 'Resultados')).toEqual([
      [null, 'Ingresos', null], ['4.1.01', 'Ventas', 5_100], [null, 'Total de ingresos', 5_100],
      [null, 'Costo de lo vendido', null], ['5.1.01', 'Compra de mercancía', 2_000], [null, 'Total del costo', 2_000],
      [null, 'Ganancia bruta', 3_100], [null, 'Otros ingresos', null], [null, 'Total de otros ingresos', 0],
      [null, 'Gastos', null], [expect.any(String), 'Alquiler', 700], [null, 'Total de gastos', 700], [null, 'Resultado', 2_400],
    ]);
    const balance = rowsOf(sheets, 'Balance general');
    expect(balance.slice(-5).map((r) => r.slice(1))).toEqual([['Capital inicial', 1_000], ['Resultados de años anteriores', 900], ['Resultado del ejercicio', 2_400], ['Total patrimonio', 4_300], ['Total pasivo y patrimonio', 5_018]]);
    expect(balance.find((r) => r[1] === 'Total activo')![2]).toBe(5_018);
    expect(rowsOf(sheets, 'Flujo de efectivo').at(-1)).toEqual([null, 'Dinero al terminar', 4_900]);

    const trial = sheets[4]!;
    for (const key of ['openingDebit', 'openingCredit', 'debit', 'credit', 'closingDebit', 'closingCredit']) {
      expect(sum(trial, key), key).toBe(trial.rows.at(-1)![trial.columns.findIndex((c) => c.key === key)]);
    }
    const journal = sheets[5]!;
    expect(sum(journal, 'debit')).toBe(sum(journal, 'credit'));
    expect(journal.rows.at(-1)).toEqual([null, null, 'Total', null, null, sum(journal, 'debit'), sum(journal, 'credit'), null]);
    expect(journal.rows.find((r) => r[4] === 'ITBIS por pagar')).toEqual([4, '2026-06-05', 'Cliente 7', expect.any(String), 'ITBIS por pagar', null, 18, 'Factura n.º 7']);
    expect(rowsOf(sheets, 'Mayor').filter((r) => r[1] === 'Caja').map((r) => r.slice(2, 9))).toEqual([
      ['2026-01-01', 'Saldo inicial', null, null, null, 1_900, null],
      ['2026-06-01', '=SUMA(A1)', 'Ventas', 5_000, null, 6_900, 'Movimiento n.º 3'],
      ['2026-06-02', 'Movimiento de ejemplo', 'Compra de mercancía', null, 2_000, 4_900, 'Movimiento n.º 4'],
      ['2026-06-15', 'Total', null, 5_000, 2_000, 4_900, null],
    ]);
  });

  it('con comparación añade la cifra de antes y el cambio', async () => {
    const p = await pack('last_year');
    const s = incomeStatementToSheet(p.incomeStatement);
    expect(s.columns.map((c) => c.header)).toEqual(['Código', 'Concepto', '01/01/2026 a 15/06/2026', '01/01/2025 a 15/06/2025', 'Cambio']);
    expect(s.rows[1]).toEqual(['4.1.01', 'Ventas', 5_100, 900, 4_200]);
    expect(booksToSheets(p).every((x) => x.rows.every((r) => r.length === x.columns.length))).toBe(true);
  });

  it('pasa al Excel y al CSV que ya hay: dinero con decimales, y el texto nunca es una fórmula', async () => {
    const sheets = booksToSheets(await pack());
    const excel = sheetsToExcel(sheets);
    expect(excel.map((s) => s.sheet)).toEqual(sheets.map((s) => s.name));
    const csv = sheetToRows(sheets[5]!);
    expect(csv[1]).toEqual([1, '2026-06-01', "'=SUMA(A1)", '1.1.1.01', 'Caja', '50.00', null, 'Movimiento n.º 3']);
  });

  it('los textos por defecto son los de la pantalla', () => {
    const own = Object.entries(LABELS_ES).filter(([key]) => key.startsWith('books.'));
    expect(own.length).toBeGreaterThan(30);
    for (const [key, text] of own) expect((es as Record<string, string>)[key], key).toBe(text);
  });
});
