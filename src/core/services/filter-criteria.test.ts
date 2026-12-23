// Los criterios que llevan de una cifra a sus movimientos: cada uno trae los suyos y la suma de la lista es la misma por
// la lista, por los totales y por el resumen.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id, Minor, TxFilter } from '../types';
import { deactivateField, seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';

const T = '2026-06-01T00:00:00.000Z';
let h: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
let category: SeededField;
const m: Record<string, Id> = {};
const on: Record<'tax' | 'otherTax' | 'group' | 'statement' | 'openStatement' | 'debt' | 'invoice' | 'schedule' | 'transfers', Id> = {} as never;

const add = async (name: string, kind: 'income' | 'expense', amountMinor: Minor, opts: { accountId?: Id; label?: string; date?: string } = {}) => {
  const values = opts.label === undefined ? {} : { [category.id]: { type: 'list' as const, optionId: category.options[opts.label]! } };
  const r = await h.cuadra.transactions.create({ accountId: opts.accountId ?? cash, kind, amountMinor, date: opts.date ?? '2026-06-10', description: name, values });
  m[name] = r.value.id;
  return r.value.id;
};
const run = (sql: string, params: Array<string | number>) => h.driver.run(sql, params);
const statement = async (accountId: Id, items: Id[], done: boolean) => {
  const id = h.ids.next();
  await run('INSERT INTO statements (id, workspace_id, account_id, source, through_date, closing_minor, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)', [id, ws, accountId, 'manual', '2026-06-30', T, T]);
  for (const t of items) await run('INSERT INTO statement_items (transaction_id, statement_id, created_at) VALUES (?, ?, ?)', [t, id, T]);
  if (done) await run("UPDATE statements SET status = 'done', done_at = ? WHERE id = ?", [T, id]);
  return id;
};

beforeAll(async () => {
  h = await createTestCuadra(); // 2026-06-15
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Caja' });
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  category = await seedField(h, ws, { key: 'categoria', label: 'Categoría', type: 'list', role: 'category', options: ['Ventas', 'Compras', 'Limpieza'] });
  await h.cuadra.transactions.setOpening(cash, { amountMinor: 1_000_000, direction: 'in', date: '2026-01-01' });

  await add('Venta', 'income', 90_000, { label: 'Ventas' });
  await add('Ferretería', 'expense', 11_800, { label: 'Compras' });
  await add('Sin categoría', 'expense', 3_000);
  await add('Del banco', 'expense', 7_000, { accountId: bank, label: 'Compras' });
  await add('Del banco, otra', 'expense', 7_500, { accountId: bank, label: 'Compras' });

  // Impuestos
  for (const key of ['tax', 'otherTax'] as const) {
    on[key] = h.ids.next();
    await run('INSERT INTO taxes (id, workspace_id, name, kind, rate_bp, created_at, updated_at) VALUES (?, ?, ?, ?, 1800, ?, ?)', [on[key], ws, key, 'vat', T, T]);
  }
  await run('INSERT INTO transaction_taxes (transaction_id, tax_id, base_minor, amount_minor) VALUES (?, ?, 10000, 1800)', [m['Ferretería']!, on.tax]);

  // Compra dividida
  const whole = await add('Súper', 'expense', 10_000, { label: 'Compras' });
  const parts = (await h.cuadra.transactions.split(whole, {
    parts: [
      { id: whole, amountMinor: 7_000 },
      { amountMinor: 3_000, values: { [category.id]: { type: 'list', optionId: category.options['Limpieza']! } } },
    ],
  })).value.parts;
  m['Súper, parte'] = parts.find((p) => p.id !== whole)!.id;
  on.group = (await h.driver.get<{ g: string }>('SELECT group_id AS g FROM transaction_groups WHERE transaction_id = ?', [whole]))!.g;

  // Conciliación: una terminada en Caja y una abierta en Banco
  on.statement = await statement(cash, [m['Venta']!, m['Ferretería']!], true);
  on.openStatement = await statement(bank, [m['Del banco']!], false);

  // Deuda con dos abonos, uno anulado, y la factura que cobra el otro
  on.debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'Juana', initial: { amountMinor: 60_000, date: '2026-05-01' } })).value.id;
  await add('Cobro', 'income', 20_000);
  await add('Cobro anulado', 'income', 5_000);
  await h.cuadra.debts.addPayment(on.debt, { transactionId: m['Cobro']! });
  await h.cuadra.debts.addPayment(on.debt, { transactionId: m['Cobro anulado']! });
  await h.cuadra.transactions.void(m['Cobro anulado']!, 'error');
  on.invoice = h.ids.next();
  await run(
    `INSERT INTO invoices (id, workspace_id, kind, number, status, issue_date, subtotal_minor, total_minor, issued_at, created_at, updated_at)
     VALUES (?, ?, 'invoice', 7, 'issued', '2026-06-01', 20000, 20000, ?, ?, ?)`, [on.invoice, ws, T, T, T]);
  const entry = (await h.driver.get<{ id: string }>('SELECT id FROM debt_entries WHERE transaction_id = ? AND voided_at IS NULL', [m['Cobro']!]))!.id;
  await run('INSERT INTO invoice_payments (invoice_id, debt_entry_id, amount_minor, created_at) VALUES (?, ?, 20000, ?)', [on.invoice, entry, T]);

  // Fijos: uno de salida ya registrado y uno que pasa dinero entre cuentas
  const fixed = async (input: { kind: 'expense' | 'transfer'; description: string; toAccountId?: Id }) =>
    (await h.cuadra.schedules.create({ workspaceId: ws, accountId: cash, amountMinor: 4_000, mode: 'auto', rule: { freq: 'month', startDate: '2026-06-12' }, ...input })).value.id;
  on.schedule = await fixed({ kind: 'expense', description: 'Internet' });
  on.transfers = await fixed({ kind: 'transfer', description: 'Ahorro', toAccountId: bank });
  await h.cuadra.schedules.runDue(ws);
  for (const [name, id] of [['Internet', on.schedule], ['Ahorro', on.transfers]] as const) {
    m[name] = (await h.driver.get<{ t: string }>("SELECT transaction_id AS t FROM schedule_occurrences WHERE schedule_id = ? AND status = 'posted'", [id]))!.t;
  }

  // Fotos: una puesta y otra quitada
  const photo = (seed: number) => ({ name: 'recibo.jpg', bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, seed, 1, 2, 3]), width: 10, height: 10 });
  await h.cuadra.attachments.add(m['Ferretería']!, [photo(1)]);
  const gone = (await h.cuadra.attachments.add(m['Venta']!, [photo(2)])).value[0]!;
  await h.cuadra.attachments.remove(gone.id);
});
afterAll(() => h?.driver.close());

const nameOf = (id: Id) => Object.keys(m).find((k) => m[k] === id) ?? id;
const names = async (filter: TxFilter) => (await h.cuadra.queries.listTransactions(ws, { filter, limit: 500 })).items.map((r) => nameOf(r.id)).sort();

describe('cada criterio trae los suyos', () => {
  it('estos movimientos y no otros; una selección vacía no trae ninguno', async () => {
    expect(await names({ ids: [m['Venta']!, m['Cobro']!, m['Venta']!, 'no-existe'] })).toEqual(['Cobro', 'Venta']);
    expect(await names({ ids: [] })).toEqual([]);
    expect(await names({ ids: [m['Cobro anulado']!] })).toEqual([]);
    expect(await names({ ids: [m['Cobro anulado']!], status: 'all' })).toEqual(['Cobro anulado']);
  });

  it('una selección muy grande no choca con el tope de parámetros', async () => {
    expect(await names({ ids: [...Array.from({ length: 40_000 }, (_, i) => `x${i}`), m['Venta']!] })).toEqual(['Venta']);
  });

  it('impuesto, compra dividida y conciliación', async () => {
    expect(await names({ taxIds: [on.tax] })).toEqual(['Ferretería']);
    expect(await names({ taxIds: [on.tax, on.otherTax] })).toEqual(['Ferretería']);
    expect(await names({ taxIds: [on.otherTax] })).toEqual([]);
    expect(await names({ groupId: on.group })).toEqual(['Súper', 'Súper, parte']);
    expect(await names({ statementId: on.statement })).toEqual(['Ferretería', 'Venta']);
    expect(await names({ statementId: on.openStatement })).toEqual(['Del banco']);
  });

  it('deuda y factura: lo que se cobró, sin lo que ya no cuenta', async () => {
    expect(await names({ debtId: on.debt })).toEqual(['Cobro']);
    // El anulado sigue ligado, por si se restaura: solo sale cuando se piden también los anulados.
    expect(await names({ debtId: on.debt, status: 'all' })).toEqual(['Cobro', 'Cobro anulado']);
    expect(await names({ invoiceId: on.invoice })).toEqual(['Cobro']);
  });

  it('fijo: uno por fecha registrada; en una transferencia, el lado que sale', async () => {
    expect(await names({ scheduleId: on.schedule })).toEqual(['Internet']);
    expect(await names({ scheduleId: on.transfers })).toEqual(['Ahorro']);
  });

  it('conciliado es estar en una conciliación terminada', async () => {
    expect(await names({ reconciled: true })).toEqual(['Ferretería', 'Venta']);
    const open = await names({ reconciled: false });
    expect(open).toContain('Del banco');
    expect(open).not.toContain('Venta');
    expect(await names({ reconciled: false, accountIds: [bank], kinds: ['expense'] })).toEqual(['Del banco', 'Del banco, otra']);
  });

  it('con foto y sin foto; una foto quitada no cuenta', async () => {
    expect(await names({ hasAttachment: true })).toEqual(['Ferretería']);
    expect(await names({ hasAttachment: false })).toContain('Venta');
  });

  it('por completar: entradas y salidas sin categoría que no son el cobro de una deuda', async () => {
    expect(await names({ incomplete: true })).toEqual(['Internet', 'Sin categoría']);
    const done = await names({ incomplete: false });
    for (const name of ['Cobro', 'Venta', 'Ahorro']) expect(done).toContain(name);
    expect(done).not.toContain('Sin categoría');
  });

  it('una cuenta de los libros, mientras nadie la resuelva, no trae nada: nunca todo el espacio', async () => {
    expect(await names({ ledgerAccountId: 'cualquiera' })).toEqual([]);
  });

  it('se combinan entre sí y con lo de siempre', async () => {
    expect(await names({ reconciled: true, taxIds: [on.tax], hasAttachment: true, kinds: ['expense'] })).toEqual(['Ferretería']);
    expect(await names({ reconciled: true, incomplete: true })).toEqual([]);
  });
});

it('la suma de la lista es la misma por la lista, por los totales y por el resumen', async () => {
  const cases: TxFilter[] = [
    { ids: [m['Venta']!, m['Ferretería']!] }, { ids: [] }, { taxIds: [on.tax] }, { groupId: on.group }, { statementId: on.statement }, { debtId: on.debt },
    { invoiceId: on.invoice }, { scheduleId: on.schedule }, { scheduleId: on.transfers }, { reconciled: true }, { reconciled: false },
    { hasAttachment: true }, { hasAttachment: false }, { incomplete: true }, { incomplete: false },
  ];
  for (const filter of cases) {
    const page = await h.cuadra.queries.listTransactions(ws, { filter, limit: 500 });
    const sum = (kind: string) => page.items.filter((r) => r.kind === kind).reduce((s, r) => s + r.amountMinor, 0);
    const name = JSON.stringify(filter);
    expect([page.totals.inMinor, page.totals.outMinor], name).toEqual([sum('income'), sum('expense')]);
    const totals = await h.cuadra.queries.totals(ws, filter);
    expect([totals.inMinor, totals.outMinor], name).toEqual([sum('income'), sum('expense')]);
    const summary = await h.cuadra.queries.summarize(ws, { filter, groupBy: { by: 'account' } });
    expect([summary.totals.inMinor, summary.totals.outMinor], name).toEqual([sum('income'), sum('expense')]);
    expect(summary.filtered, name).toBe(true);
  }
});

it('sin campo de categoría nada queda por completar: no habría cómo completarlo', async () => {
  const other = await createTestCuadra();
  const id = await seedWorkspace(other);
  const account = await seedAccount(other, id);
  await other.cuadra.transactions.create({ accountId: account, kind: 'expense', amountMinor: 100, date: '2026-06-10', description: 'Algo' });
  const count = async () => (await other.cuadra.queries.listTransactions(id, { filter: { incomplete: true } })).items.length;
  expect(await count()).toBe(0);
  const field = await seedField(other, id, { key: 'categoria', type: 'list', role: 'category', options: ['Una'] });
  expect(await count()).toBe(1);
  await deactivateField(other, field.id);
  expect(await count()).toBe(0);
  await other.driver.close();
});

it('una vista atada a una deuda o a una selección no viaja en la plantilla: sin su criterio enseñaría de más', async () => {
  const save = (name: string, filter: TxFilter) => h.cuadra.views.save({ workspaceId: ws, name, recipe: { v: 1, kind: 'filter', filter } });
  await save('De Juana', { debtId: on.debt });
  await save('Elegidos', { ids: [m['Venta']!] });
  await save('Con ITBIS', { taxIds: [on.tax] });
  await save('Por completar', { incomplete: true });
  const file = await h.cuadra.templates.exportFromWorkspace(ws);
  expect(file.views.map((v) => [v.name, (v.recipe as { filter: TxFilter }).filter])).toEqual([['Por completar', { incomplete: true }]]);
});
