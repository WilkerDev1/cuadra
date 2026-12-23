// Los libros sobre una base de verdad: cada caso del encargo, visto en la balanza y en el diario.
import { afterEach, describe, expect, it } from 'vitest';
import { codeOf } from './movements.testkit';
import { addTax, booksKit, expense, income, invoice, netByKey, showEntry, taxed, type BooksKit } from './books.testkit';

let k: BooksKit;
afterEach(() => k?.driver.close());

const entries = async () => (await k.cuadra.books.journal(k.ws, { from: null })).entries;

describe('derivación', () => {
  it('ventas, gastos, transferencia y saldo inicial, incluso negativo', async () => {
    k = await booksKit();
    await k.cuadra.transactions.setOpening(k.acc['caja']!, { amountMinor: 1_000, direction: 'in', date: '2026-06-01' });
    await k.cuadra.transactions.setOpening(k.acc['banco']!, { amountMinor: 300, direction: 'out', date: '2026-06-01' });
    await income(k, 500, 'ventas');
    await expense(k, 200, 'electricidad');
    await expense(k, 70, null);
    await k.cuadra.transactions.createTransfer({ fromAccountId: k.acc['caja']!, toAccountId: k.acc['banco']!, amountMinor: 400, date: '2026-06-11', description: 'Depósito' });
    expect(await netByKey(k)).toEqual({ Caja: 830, Banco: 100, opening_equity: -700, sales: -500, utilities: 200, unclassified_out: 70 });
    const book = await entries();
    expect(book.map((e) => e.kind)).toEqual(['opening', 'opening', 'movement', 'movement', 'movement', 'transfer']);
    expect(showEntry(book.at(-1)!)).toBe('Banco 400 | Caja -400');
    expect(book.at(-1)!.lines.map((l) => l.source.type)).toEqual(['movement', 'movement']);
  });

  it('impuestos y retenciones dentro del movimiento', async () => {
    k = await booksKit();
    const itbis = await addTax(k, 'ITBIS 18 %', 'vat', 1800);
    const isr = await addTax(k, 'Retención ISR', 'withholding', 1000);
    await taxed(k, await income(k, 1_080, 'servicios'), [itbis, 1_000, 180], [isr, 1_000, 100]);
    await taxed(k, await expense(k, 590, 'mercancia'), [itbis, 500, 90]);
    expect(await netByKey(k)).toEqual({ Caja: 490, services: -1_000, vat_payable: -180, withholding_advance: 100, cost_of_sales: 500, vat_advance: 90 });
    expect((await entries()).map(showEntry)).toEqual([
      'Caja 1080 | Retenciones a favor 100 | Servicios -1000 | ITBIS por pagar -180', 'Compra de mercancía 500 | ITBIS adelantado 90 | Caja -590',
    ]);
  });

  it('fiado, compra a crédito, abono con interés y abono de más', async () => {
    k = await booksKit();
    const { debts } = k.cuadra;
    const ana = (await debts.create({ workspaceId: k.ws, side: 'owed', name: 'Ana', initial: { amountMinor: 1_000, categoryOptionId: k.cat['ventas']!, date: '2026-06-02' } })).value.id;
    await debts.addCharge(ana, { amountMinor: 50, date: '2026-06-03' }); // sin decir de qué
    const suplidor = (await debts.create({ workspaceId: k.ws, side: 'owe', name: 'Suplidor', initial: { amountMinor: 800, categoryOptionId: k.cat['mercancia']!, date: '2026-06-02' } })).value.id;
    await debts.addPayment(suplidor, { accountId: k.acc['caja']!, amountMinor: 330, principalMinor: 300, date: '2026-06-09' });
    expect(await netByKey(k)).toEqual({ Caja: -330, receivable: 1_050, sales: -1_000, unclassified_in: -50, payable: -500, cost_of_sales: 800, interest_expense: 30 });
    await debts.addPayment(ana, { accountId: k.acc['caja']!, amountMinor: 1_100, date: '2026-06-10' });
    expect((await netByKey(k))['receivable']).toBe(-50); // lo mismo que dice la deuda
    expect((await debts.get(ana)).balanceMinor).toBe(-50);
    const last = (await entries()).at(-1)!;
    expect(last.lines.map((l) => l.source.type)).toEqual(['movement', 'debt']);
  });

  it('préstamo recibido y dado, con su categoría puesta, no son ingreso ni gasto', async () => {
    k = await booksKit();
    const { debts } = k.cuadra;
    const values = { [k.categoryField]: { type: 'list', optionId: k.cat['prestamo_recibido']! } } as const;
    await debts.create({ workspaceId: k.ws, side: 'owe', name: 'Banco Ademi', initial: { accountId: k.acc['caja']!, amountMinor: 9_000, values } });
    await debts.create({ workspaceId: k.ws, side: 'owed', name: 'Primo', initial: { accountId: k.acc['caja']!, amountMinor: 2_000 } });
    expect(await netByKey(k)).toEqual({ Caja: 7_000, payable: -9_000, receivable: 2_000 });
    expect((await k.cuadra.books.incomeStatement(k.ws)).net.minor).toBe(0);
  });

  it('perdonar una deuda, reabrirla y saldarla con dinero pendiente', async () => {
    k = await booksKit();
    const { debts } = k.cuadra;
    const owed = (await debts.create({ workspaceId: k.ws, side: 'owed', name: 'Ana', initial: { amountMinor: 100, categoryOptionId: k.cat['ventas']!, date: '2026-06-02' } })).value.id;
    const owe = (await debts.create({ workspaceId: k.ws, side: 'owe', name: 'Suplidor', initial: { amountMinor: 60, categoryOptionId: k.cat['mercancia']!, date: '2026-06-02' } })).value.id;
    await debts.settle(owed, 'forgiven');
    await debts.settle(owe, 'forgiven');
    expect(await netByKey(k)).toEqual({ sales: -100, bad_debts: 100, cost_of_sales: 60, other_income: -60 });
    expect(await netByKey(k, '2026-06-14')).toEqual({ receivable: 100, sales: -100, cost_of_sales: 60, payable: -60 }); // se perdonó hoy, día 15
    const forgiven = (await entries()).at(-1)!;
    expect(forgiven).toMatchObject({ kind: 'settlement', settledAs: 'forgiven', date: '2026-06-15' });
    await debts.reopen(owed);
    await debts.reopen(owe);
    expect(await netByKey(k)).toEqual({ receivable: 100, sales: -100, cost_of_sales: 60, payable: -60 });
    await debts.settle(owed, 'paid');
    expect(await netByKey(k)).toEqual({ unclassified_in: 100, sales: -100, cost_of_sales: 60, payable: -60 });
  });

  it('factura con descuento y dos impuestos: una sola vez, cobrada en partes y anulada', async () => {
    k = await booksKit();
    const itbis = await addTax(k, 'ITBIS 18 %', 'vat', 1800);
    const reducido = await addTax(k, 'ITBIS 16 %', 'vat', 1600);
    const f = await invoice(k, { number: 7, discount: 100, lines: [{ net: 1_000, tax: [itbis, 162] }, { net: 500, tax: [reducido, 80] }] });
    expect(f.total).toBe(1_642);
    expect(await netByKey(k)).toEqual({ receivable: 1_642, sales: -1_400, vat_payable: -242 });
    const [entry] = await entries();
    expect(entry).toMatchObject({ kind: 'invoice', totalMinor: 1_642 });
    expect(entry!.lines.every((l) => l.source.type === 'invoice' && l.source.id === f.invoiceId && l.source.number === 7)).toBe(true);
    await k.cuadra.debts.addPayment(f.debtId, { accountId: k.acc['banco']!, amountMinor: 642, date: '2026-06-12' });
    await k.cuadra.debts.addPayment(f.debtId, { accountId: k.acc['caja']!, amountMinor: 1_000, date: '2026-06-13' });
    expect(await netByKey(k)).toEqual({ Caja: 1_000, Banco: 642, sales: -1_400, vat_payable: -242 });
    // Anular: la factura y su cargo dejan de contar.
    const g = await invoice(k, { number: 8, lines: [{ net: 300 }] });
    await k.cuadra.debts.voidEntry(g.entryId);
    await k.driver.run("UPDATE invoices SET status = 'voided', voided_at = ?, void_reason = 'Error' WHERE id = ?", ['2026-06-15T12:00:00.000Z', g.invoiceId]);
    expect(await netByKey(k)).toEqual({ Caja: 1_000, Banco: 642, sales: -1_400, vat_payable: -242 });
  });

  it('retención al cobrar una factura: si se salda el resto, se compensa', async () => {
    k = await booksKit();
    const isr = await addTax(k, 'Retención', 'withholding', 1000);
    const f = await invoice(k, { number: 1, lines: [{ net: 1_000 }] });
    const pay = await k.cuadra.debts.addPayment(f.debtId, { accountId: k.acc['banco']!, amountMinor: 900, date: '2026-06-12' });
    await taxed(k, pay.value.transaction!.id, [isr, 1_000, 100]);
    expect(await netByKey(k)).toEqual({ Banco: 900, receivable: 100, withholding_advance: 100, sales: -1_000, unclassified_in: -100 });
    await k.cuadra.debts.settle(f.debtId, 'paid');
    expect(await netByKey(k)).toEqual({ Banco: 900, withholding_advance: 100, sales: -1_000 });
  });

  it('la tarjeta es un pasivo: gastar con ella y pagarla', async () => {
    k = await booksKit();
    await income(k, 5_000, 'ventas', { account: 'banco' });
    await expense(k, 700, 'suministros', { account: 'tarjeta' });
    await k.cuadra.transactions.createTransfer({ fromAccountId: k.acc['banco']!, toAccountId: k.acc['tarjeta']!, amountMinor: 500, date: '2026-06-12', description: 'Pago tarjeta' });
    const sheet = await k.cuadra.books.balanceSheet(k.ws);
    expect(sheet.assets.total.minor).toBe(4_500);
    expect(sheet.liabilities.current.lines.map((l) => [l.account!.name, l.minor])).toEqual([['Tarjeta de crédito', 200]]);
    expect(sheet.equity.lines.map((l) => [l.key, l.minor])).toEqual([['year_result', 4_300]]);
    expect(sheet.balanced).toBe(true);
  });

  it('el ajuste de un arqueo va a faltantes y sobrantes, aunque lleve categoría', async () => {
    k = await booksKit();
    await income(k, 1_000, 'ventas');
    await k.cuadra.cash.count({ accountId: k.acc['caja']!, countedMinor: 940, adjustment: { values: { [k.categoryField]: { type: 'list', optionId: k.cat['otros_gastos']! } } } });
    expect(await netByKey(k)).toEqual({ Caja: 940, sales: -1_000, cash_over_short: 60 });
  });

  it('categoría fusionada, desactivada y devolución', async () => {
    k = await booksKit();
    await expense(k, 100, 'agua');
    await expense(k, 40, 'publicidad');
    await income(k, 15, 'mercancia');
    await k.cuadra.fields.deactivateOption(k.cat['publicidad']!);
    expect(await netByKey(k)).toEqual({ Caja: -125, utilities: 100, advertising: 40, cost_of_sales: -15 });
    const debt = (await k.cuadra.debts.create({ workspaceId: k.ws, side: 'owe', name: 'CAASD', initial: { amountMinor: 30, categoryOptionId: k.cat['agua']! } })).value.id;
    await k.cuadra.fields.mergeOptions(k.cat['agua']!, k.cat['alquiler']!);
    // Los movimientos pasaron al destino; el cargo sigue apuntando a la opción vieja y se lee por el destino.
    expect((await k.cuadra.debts.get(debt)).entries[0]!.categoryOptionId).toBe(k.cat['agua']);
    expect(await netByKey(k)).toEqual({ Caja: -125, rent: 130, advertising: 40, cost_of_sales: -15, payable: -30 });
  });

  it('anular y restaurar', async () => {
    k = await booksKit();
    const id = await income(k, 100, 'ventas');
    const before = await entries();
    await k.cuadra.transactions.void(id, 'Error');
    expect(await netByKey(k)).toEqual({});
    expect(await entries()).toEqual([]);
    await k.cuadra.transactions.restore(id);
    expect(await entries()).toEqual(before);
  });

  it('una compra dividida es un solo asiento con el dinero junto', async () => {
    k = await booksKit();
    const ids = [await expense(k, 100, 'mercancia', { description: 'Compra' }), await expense(k, 50, 'suministros', { description: 'Compra' }), await expense(k, 7, null, { description: 'Compra' })];
    for (const id of ids) await k.driver.run('INSERT INTO transaction_groups (transaction_id, group_id, created_at) VALUES (?, ?, ?)', [id, 'g1', '2026-06-15T00:00:00.000Z']);
    const book = await entries();
    expect(book).toHaveLength(1);
    expect(book[0]).toMatchObject({ kind: 'split', totalMinor: 157, position: 1 });
    expect(showEntry(book[0]!)).toBe('Compra de mercancía 100 | Materiales y suministros 50 | Salidas sin clasificar 7 | Caja -157');
  });
});

describe('catálogo y enlaces', () => {
  it('mirar no guarda nada; el primer cambio guarda el catálogo entero con los mismos ids', async () => {
    k = await booksKit();
    const { books } = k.cuadra;
    await income(k, 100, 'ventas');
    const before = await books.catalog(k.ws);
    const count = async (t: string) => Number((await k.driver.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`))!.n);
    await books.check(k.ws);
    await books.pack(k.ws);
    expect([before.started, await count('ledger_accounts'), await count('ledger_links')]).toEqual([false, 0, 0]);
    const net = await netByKey(k);

    const sales = before.accounts.find((a) => a.systemKey === 'sales')!;
    const renamed = await books.updateAccount(k.ws, sales.id, { name: 'Ventas del mostrador', code: '4.1.09' });
    expect(renamed.auditActionId).not.toBeNull();
    const after = await books.catalog(k.ws);
    expect(after.started).toBe(true);
    expect(after.accounts.map((a) => a.id).sort()).toEqual(before.accounts.map((a) => a.id).sort());
    expect(await count('ledger_accounts')).toBe(before.accounts.length);
    expect(await netByKey(k)).toEqual(net);
    expect((await books.updateAccount(k.ws, sales.id, { name: 'Ventas del mostrador' })).auditActionId).toBeNull();
    // Lo que nace después se ve igual, y se guarda con el siguiente cambio.
    await k.cuadra.accounts.create({ workspaceId: k.ws, name: 'Popular', type: 'bank' });
    expect((await books.catalog(k.ws)).accounts.find((a) => a.name === 'Popular')).toMatchObject({ stored: false, code: '1.1.1.03' });
    expect((await k.cuadra.integrity.verify(k.ws)).ok).toBe(true);
  });

  it('alta, códigos y archivo, con sus errores', async () => {
    k = await booksKit();
    const { books } = k.cuadra;
    const a = (await books.createAccount({ workspaceId: k.ws, class: 'expense', name: ' Uniformes ' })).value;
    expect(a).toMatchObject({ code: '6.3.07', name: 'Uniformes', locked: false, postable: true });
    expect(await books.suggestCode(k.ws, { accountId: a.id })).toBe('6.3.08');
    expect(await codeOf(books.createAccount({ workspaceId: k.ws, class: 'expense', name: 'Otra', code: '6.3.07' }))).toBe('ledger_code_used');
    expect(await codeOf(books.createAccount({ workspaceId: k.ws, class: 'expense', name: 'Otra', code: '4.3' }))).toBe('ledger_code_invalid');
    expect(await codeOf(books.createAccount({ workspaceId: k.ws, class: 'expense', name: 'Otra', code: '6..3' }))).toBe('ledger_code_invalid');
    expect(await codeOf(books.createAccount({ workspaceId: k.ws, class: 'expense', name: '  ' }))).toBe('name_required');
    expect((await books.archiveAccount(k.ws, a.id)).value.archivedAt).not.toBeNull();
    expect((await books.unarchiveAccount(k.ws, a.id)).value.archivedAt).toBeNull();
    const { accounts } = await books.catalog(k.ws);
    for (const key of ['receivable', 'sales']) expect(await codeOf(books.archiveAccount(k.ws, accounts.find((x) => x.systemKey === key)!.id)), key).toBe('ledger_account_in_use');
    expect(await codeOf(books.archiveAccount(k.ws, accounts.find((x) => x.name === 'Caja')!.id))).toBe('ledger_account_in_use');
  });

  it('cambiar un enlace mueve lo ya anotado, y con null vuelve la propuesta', async () => {
    k = await booksKit();
    const { books } = k.cuadra;
    await expense(k, 80, 'transporte');
    const by = new Map((await books.catalog(k.ws)).accounts.map((a) => [a.systemKey ?? a.name, a.id]));
    const link = (source: 'account' | 'option_out' | 'option_in', sourceId: string, key: string | null) => books.link({ workspaceId: k.ws, source, sourceId, ledgerAccountId: key === null ? null : by.get(key)! });
    const done = await link('option_out', k.cat['transporte']!, 'cost_of_sales');
    expect(done.value).toMatchObject({ how: 'explicit', label: 'Transporte y combustible', target: { name: 'Compra de mercancía' } });
    expect(await netByKey(k)).toEqual({ Caja: -80, cost_of_sales: 80 });
    expect((await link('option_out', k.cat['transporte']!, 'cost_of_sales')).auditActionId).toBeNull();
    expect((await link('option_out', k.cat['transporte']!, null)).value).toMatchObject({ how: 'proposed', target: { name: 'Transporte y combustible' } });
    expect(await codeOf(link('option_out', k.cat['transporte']!, 'Caja'))).toBe('ledger_account_locked');
    expect(await codeOf(link('account', k.acc['caja']!, 'payable'))).toBe('ledger_class_mismatch');
    expect(await codeOf(link('account', k.acc['caja']!, 'receivable'))).toBe('ledger_account_in_use');
    expect(await codeOf(link('option_out', 'nadie', 'rent'))).toBe('not_found');
    // Dos cuentas de dinero pueden compartir una del catálogo.
    await link('account', k.acc['banco']!, 'Caja');
    await income(k, 200, 'ventas', { account: 'banco' });
    expect(await netByKey(k)).toEqual({ Caja: 120, sales: -200, transport: 80 });
    expect((await books.links(k.ws)).filter((l) => l.source === 'account').map((l) => l.target.name)).toEqual(['Caja', 'Caja', 'Tarjeta de crédito']);
  });
});
