// La cartera de un contador con 20 clientes: 100,000 movimientos y menos de 300 ms.
import { expect, it } from 'vitest';
import { createTestCuadra } from '../../test/harness';
import { cpuNow, underLoad } from '../../test/cpu';

const CLIENTS = 20;
const EACH = 5_000;

it(`${CLIENTS} clientes de ${EACH} movimientos en menos de 300 ms`, { timeout: 60_000 }, async () => {
  const h = await createTestCuadra({ today: '2026-07-08' });
  const d = h.driver;
  const at = '2026-01-01T00:00:00.000Z';
  const books: Array<{ ws: string; account: string; field: string; option: string }> = [];
  for (let i = 0; i < CLIENTS; i += 1) {
    const ws = (await h.cuadra.workspaces.create({ name: `Cliente ${i + 1}`, currency: { code: 'DOP', minorDigits: 2 } })).value.id;
    const account = (await h.cuadra.accounts.create({ workspaceId: ws, name: 'Banco', type: 'bank' })).value.id;
    const field = (await h.cuadra.fields.create({ workspaceId: ws, label: 'Categoría', type: 'list', role: 'category', options: [{ label: 'Ventas' }] })).value;
    await d.run("INSERT INTO fiscal_profiles (workspace_id, legal_name, person, regime, size, billing, has_employees, created_at, updated_at) VALUES (?, 'X', 'company', 'ordinary', 'small', 'paper', 0, ?, ?)", [ws, at, at]);
    books.push({ ws, account, field: field.id, option: field.options[0]!.id });
  }
  await d.transaction(async (tx) => {
    await tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', '')");
    for (const b of books) {
      // 18 meses de libro; uno de cada diez sin categoría.
      await tx.run(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${EACH})
         INSERT INTO transactions (id, workspace_id, account_id, seq, kind, direction, amount_minor, date, description, notes, search_text, status, recorded_at, updated_at)
         SELECT ? || '-' || i, ?, ?, i, CASE i % 3 WHEN 0 THEN 'income' ELSE 'expense' END, CASE i % 3 WHEN 0 THEN 'in' ELSE 'out' END, 1000 + i,
           date('2025-01-01', '+' || (i % 545) || ' days'), 'Movimiento ' || i, '', 'movimiento', 'active', ?, ? FROM n`,
        [b.ws, b.ws, b.account, at, at]);
      await tx.run(
        "INSERT INTO transaction_field_values (transaction_id, field_id, value_option_id) SELECT id, ?, ? FROM transactions WHERE workspace_id = ? AND seq % 10 <> 0", [b.field, b.option, b.ws]);
    }
    await tx.run("DELETE FROM settings WHERE key = 'sys.maintenance'");
  });
  const times: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const start = cpuNow();
    const rows = await h.cuadra.clients.portfolio('2026-06');
    times.push(cpuNow() - start);
    expect(rows).toHaveLength(CLIENTS);
    expect(rows.every((r) => r.unclassified === EACH / 10)).toBe(true);
  }
  times.sort((a, b) => a - b);
  console.log(`cartera: mediana ${times[2]!.toFixed(0)} ms, peor ${times[4]!.toFixed(0)} ms`);
  expect(times[2]).toBeLessThan(underLoad(300));
  await h.driver.close();
});
