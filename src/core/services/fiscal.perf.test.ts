// El mes fiscal de un libro de 100,000 movimientos, en menos de 300 ms de procesador.
import { expect, it } from 'vitest';
import { cpuNow, underLoad } from '../../test/cpu';
import { fiscalKit } from '../../test/fiscalKit';

const MOVEMENTS = 100_000;

it(`el mes de un libro de ${MOVEMENTS} movimientos en menos de 300 ms`, { timeout: 60_000 }, async () => {
  const k = await fiscalKit({ today: '2026-07-08' });
  const supplier = await k.contact('Almacén Ficticio', '999000012');
  const at = '2026-01-01T00:00:00.000Z';
  await k.driver.transaction(async (tx) => {
    await tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', '')");
    // Cuatro años de libro, unos 2,000 movimientos al mes. Dos de cada tres son compras con su ITBIS y su comprobante.
    await tx.run(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${MOVEMENTS})
       INSERT INTO transactions (id, workspace_id, account_id, seq, kind, direction, amount_minor, date, description, notes, search_text, status, recorded_at, updated_at)
       SELECT 'm' || i, ?, ?, i, CASE i % 3 WHEN 0 THEN 'income' ELSE 'expense' END, CASE i % 3 WHEN 0 THEN 'in' ELSE 'out' END, 118000,
         date('2022-07-08', '+' || (i % 1461) || ' days'), 'Movimiento ' || i, '', 'movimiento', 'active', ?, ? FROM n`,
      [k.ws, k.acc['banco']!, at, at]);
    await tx.run("INSERT INTO transaction_field_values (transaction_id, field_id, value_option_id) SELECT id, ?, CASE kind WHEN 'income' THEN ? ELSE ? END FROM transactions", [k.categoryField, k.cat['ventas']!, k.cat['mercancia']!]);
    await tx.run("INSERT INTO transaction_field_values (transaction_id, field_id, value_option_id) SELECT id, ?, ? FROM transactions WHERE kind = 'expense'", [k.field.contact, supplier]);
    await tx.run("INSERT INTO transaction_field_values (transaction_id, field_id, value_text) SELECT id, ?, 'B01' || printf('%08d', seq) FROM transactions WHERE kind = 'expense'", [k.field.reference]);
    await tx.run('INSERT INTO transaction_taxes (transaction_id, tax_id, base_minor, amount_minor) SELECT id, ?, 100000, 18000 FROM transactions', [k.tax['itbis_18']!]);
    await tx.run(
      `INSERT INTO vouchers (id, workspace_id, side, number, doc_date, report_month, source, created_at, updated_at)
       SELECT 'v' || seq, workspace_id, 'received', 'B01' || printf('%08d', seq), date, substr(date, 1, 7), 'typed', ?, ? FROM transactions WHERE kind = 'expense'`, [at, at]);
    await tx.run("INSERT INTO voucher_links (id, voucher_id, transaction_id, created_at) SELECT 'l' || seq, 'v' || seq, id, ? FROM transactions WHERE kind = 'expense'", [at]);
    await tx.run("DELETE FROM settings WHERE key = 'sys.maintenance'");
  });
  await k.driver.run('ANALYZE');
  // Con lo de antes presentado: es lo que pasa cada mes.
  await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-05' });
  const times: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const start = cpuNow();
    const month = await k.cuadra.fiscal.month(k.ws, '2026-06');
    times.push(cpuNow() - start);
    expect(month.vat.advancedMinor).toBeGreaterThan(0);
    expect(month.vat.bridge).toEqual([]);
  }
  times.sort((a, b) => a - b);
  console.log(`mes fiscal: mediana ${times[2]!.toFixed(0)} ms, peor ${times[4]!.toFixed(0)} ms`);
  expect(times[2]).toBeLessThan(underLoad(300));
  await k.driver.close();
});
