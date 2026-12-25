import { afterEach, describe, expect, it } from 'vitest';
import { sheetsToExcel } from '../../app/data/sheets';
import es from '../../i18n/es/fiscal';
import { fiscalKit, ncf, type FiscalKit } from '../../test/fiscalKit';
import { fiscalPackToSheets } from './fiscal';
import { FISCAL_LABELS } from './fiscal-labels';

let k: FiscalKit;
afterEach(() => k?.driver.close());

describe('el Excel del mes fiscal', () => {
  it('una hoja por cosa, solo las que tienen algo, y sin claves a la vista', async () => {
    k = await fiscalKit();
    const supplier = await k.contact('Almacén Ficticio', '999000012');
    const helper = await k.contact('Técnico de Ejemplo', '99900000011');
    await k.buy(100_000, { who: supplier, voucher: ncf('B01', 1) });
    await k.buy(50_000, { who: helper, voucher: ncf('B11', 1), category: 'contador', taxes: ['itbis_18', 'ret_itbis_100', 'ret_isr_2'] });
    await k.buy(10_000, { who: supplier });
    await k.sell(300_000, { who: supplier, voucher: ncf('B01', 9) });
    await k.sell(20_000, { voucher: ncf('B02', 1), account: 'caja' });
    await k.cuadra.fiscal.voidUnused(k.ws, { from: ncf('B01', 7), to: ncf('B01', 8), date: '2026-06-12', code: 5 });
    const pack = await k.cuadra.fiscal.pack(k.ws, '2026-06');
    const sheets = fiscalPackToSheets(pack);
    expect(sheets.map((s) => s.name)).toEqual(['ITBIS del mes', 'IT-1', '606 Compras', 'Ventas', 'Consumo', '608 Anulados', 'IR-17', 'Por arreglar']);
    const rowsOf = (name: string) => sheets.find((s) => s.name === name)!.rows;
    expect(rowsOf('606 Compras')).toHaveLength(2);
    expect(rowsOf('IT-1').at(-1)).toEqual(['68', expect.any(String), pack.month.vat.totalMinor]);
    const summary = rowsOf('ITBIS del mes');
    const [from, to] = [summary.findIndex((r) => r[1] === FISCAL_LABELS['export.fiscal.byDate']), summary.length - 1];
    expect(summary.slice(from, to).reduce((s, r) => s + Number(r[2]), 0)).toBe(summary[to]![2]);
    const texts = sheets.flatMap((s) => [s.name, ...s.columns.map((c) => c.header), ...s.rows.flat()]).filter((c): c is string => typeof c === 'string');
    expect(texts.filter((t) => /^(export|fiscal)\./.test(t))).toEqual([]);
    expect(sheetsToExcel(sheets)).toHaveLength(sheets.length);
  });

  it('sus textos copiados dicen lo mismo que la app', () => {
    const copied = Object.entries(FISCAL_LABELS).filter(([key]) => key.startsWith('fiscal.'));
    expect(copied.length).toBeGreaterThan(0);
    // Todos los motivos del puente: uno sin copiar saldría con su clave en el Excel.
    expect(Object.keys(es).filter((key) => key.startsWith('fiscal.bridge.') && !(key in FISCAL_LABELS))).toEqual([]);
    expect(copied.filter(([key, text]) => (es as Record<string, string>)[key] !== text)).toEqual([]);
  });
});
