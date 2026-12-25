// Los libros sobre una base de verdad: cada caso del encargo, visto en la balanza y en el diario.
import { afterEach, describe, expect, it } from 'vitest';
import { codeOf } from './movements.testkit';
import { addTax, booksKit, expense, income, invoice, netByKey, settledBefore, showEntry, taxed, type BooksKit } from '../../test/booksKit';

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

  it('la venta del día deducida al contar es una venta; el ajuste de un conteo, un sobrante', async () => {
    k = await booksKit();
    await k.cuadra.cash.count({ accountId: k.acc['caja']!, countedMinor: 9_000, mode: 'day_sales' });
    await k.cuadra.cash.count({ accountId: k.acc['caja']!, countedMinor: 9_050, adjustment: {} });
    expect(await netByKey(k)).toEqual({ Caja: 9_050, sales: -9_000, cash_over_short: -50 });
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

  it('perdonar una deuda, reabrirla, y la que una versión anterior saldó con dinero pendiente', async () => {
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
    await settledBefore(k, owed);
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
    await k.driver.run("UPDATE invoices SET status = 'voided', voided_at = ?, void_reason = 'Error' WHERE id = ?", ['2026-06-15T12:00:00.000Z', g.invoiceId]);
    await k.cuadra.debts.voidEntry(g.entryId);
    expect(await netByKey(k)).toEqual({ Caja: 1_000, Banco: 642, sales: -1_400, vat_payable: -242 });
  });

  it('retención al cobrar una factura: lo retenido también salda la deuda', async () => {
    k = await booksKit();
    const isr = await addTax(k, 'Retención', 'withholding', 1000);
    const f = await invoice(k, { number: 1, lines: [{ net: 1_000 }] });
    const pay = await k.cuadra.debts.addPayment(f.debtId, { accountId: k.acc['banco']!, amountMinor: 900, date: '2026-06-12' });
    await taxed(k, pay.value.transaction!.id, [isr, 1_000, 100]);
    expect(await netByKey(k)).toEqual({ Banco: 900, withholding_advance: 100, sales: -1_000 });
    expect((await k.cuadra.debts.get(f.debtId)).balanceMinor).toBe(0);
    await k.cuadra.debts.settle(f.debtId, 'paid');
    expect(await netByKey(k)).toEqual({ Banco: 900, withholding_advance: 100, sales: -1_000 });
    // Lo que falta es justo lo retenido: no hay nada que arreglar.
    expect(await k.cuadra.books.check(k.ws)).toMatchObject({ ready: true, issues: [] });
  });

  it('el ITBIS de una factura cobrada con retención se cuenta una vez, igual que en la posición del mes', async () => {
    k = await booksKit();
    await k.cuadra.taxes.enable(k.ws);
    const byKey = new Map((await k.cuadra.taxes.list(k.ws)).map((t) => [t.key, t.id]));
    const f = await invoice(k, { number: 1, lines: [{ net: 100_000, tax: [byKey.get('itbis_18')!, 18_000] }] });
    const taxes = ['itbis_18', 'ret_itbis_30'].map((key) => ({ taxId: byKey.get(key)! }));
    // De 1,180.00 entran 1,126.00: el cliente se queda con el 30 % del ITBIS.
    const pay = await k.cuadra.debts.addPayment(f.debtId, { accountId: k.acc['banco']!, amountMinor: 112_600, date: '2026-06-12', taxes });
    expect((await k.cuadra.transactions.get(pay.value.transaction!.id)).taxes.map((x) => x.amountMinor)).toEqual([18_000, 5_400]);
    expect(await netByKey(k)).toEqual({ Banco: 112_600, withholding_advance: 5_400, sales: -100_000, vat_payable: -18_000 });
    const [, line] = await entries();
    expect(line!.lines.reduce((s, l) => s + l.debitMinor - l.creditMinor, 0)).toBe(0);
    expect(line!.lines).toHaveLength(3);
    expect(await k.cuadra.taxes.position(k.ws, '2026-06')).toMatchObject({ chargedMinor: 18_000, withheldMinor: 5_400, payableMinor: 12_600 });
    // Lo mismo con una compra a crédito: el ITBIS va en el cargo.
    const buy = (await k.cuadra.debts.create({ workspaceId: k.ws, side: 'owe', name: 'Suplidor', initial: { amountMinor: 11_800, categoryOptionId: k.cat['mercancia']!, date: '2026-06-03', taxes: [taxes[0]!] } })).value;
    await k.cuadra.debts.addPayment(buy.id, { accountId: k.acc['banco']!, amountMinor: 11_800, date: '2026-06-20', taxes: [taxes[0]!] });
    const now = await netByKey(k);
    expect(now['vat_advance'] ?? 0).toBe((await k.cuadra.taxes.position(k.ws, '2026-06')).advancedMinor);
    expect(now).toMatchObject({ vat_advance: 1_800, cost_of_sales: 10_000 });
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

describe('impuestos de un cargo a crédito', () => {
  it('compra a crédito con ITBIS: el gasto va sin él, y la factura manda sobre lo anotado en el cargo', async () => {
    k = await booksKit();
    const itbis = await addTax(k, 'ITBIS', 'vat', 1800);
    const isr = await addTax(k, 'Retención', 'withholding', 500);
    const debt = (await k.cuadra.debts.create({ workspaceId: k.ws, side: 'owe', name: 'Suplidor', initial: { amountMinor: 1_130, categoryOptionId: k.cat['mercancia']!, date: '2026-06-02' } })).value.id;
    const entry = (await k.cuadra.debts.get(debt)).entries[0]!.id;
    const tax = (entryId: string, taxId: string, amount: number) => k.driver.run('INSERT INTO debt_entry_taxes (debt_entry_id, tax_id, base_minor, amount_minor) VALUES (?, ?, 1000, ?)', [entryId, taxId, amount]);
    await tax(entry, itbis, 180);
    await tax(entry, isr, 50);
    const net = { payable: -1_130, cost_of_sales: 1_000, vat_advance: 180, withholding_payable: -50 };
    expect(await netByKey(k)).toEqual(net);
    expect((await entries()).map(showEntry)).toEqual(['Compra de mercancía 1000 | ITBIS adelantado 180 | Cuentas por pagar -1130 | Retenciones por pagar -50']);
    const f = await invoice(k, { number: 1, lines: [{ net: 100, tax: [itbis, 18] }] });
    await tax(f.entryId, itbis, 18);
    expect(await netByKey(k)).toEqual({ ...net, receivable: 118, sales: -100, vat_payable: -18 });
  });
});

describe('enlaces con meses cerrados', () => {
  const at = async (key: string) => (await k.cuadra.books.catalog(k.ws)).accounts.find((a) => a.systemKey === key)!.id;
  const rows = () => k.driver.all<{ from_date: string; key: string }>(
    "SELECT l.from_date, a.system_key AS key FROM ledger_links l JOIN ledger_accounts a ON a.id = l.ledger_account_id WHERE l.source_id = ? ORDER BY 1", [k.cat['publicidad']!]);
  const link = (target: string | null) => k.cuadra.books.link({ workspaceId: k.ws, source: 'option_out', sourceId: k.cat['publicidad']!, ledgerAccountId: target });

  it('cambiar un enlace vale desde el día siguiente al cierre, y lo cerrado no se mueve', async () => {
    k = await booksKit();
    const { books, closings } = k.cuadra;
    await expense(k, 100, 'publicidad', { date: '2026-05-31' });
    await expense(k, 30, 'publicidad', { date: '2026-06-01' });
    await closings.close(k.ws, { throughDate: '2026-05-31' });
    const may = await books.trialBalance(k.ws, { from: null, to: '2026-05-31' });
    const view = (await link(await at('fees'))).value;
    expect(view).toMatchObject({ how: 'explicit', since: '2026-06-01', target: { name: 'Honorarios profesionales' } });
    expect(await rows()).toEqual([{ from_date: '1000-01-01', key: 'advertising' }, { from_date: '2026-06-01', key: 'fees' }]);
    expect(await netByKey(k)).toEqual({ Caja: -130, advertising: 100, fees: 30 });
    expect((await books.trialBalance(k.ws, { from: null, to: '2026-05-31' })).rows).toEqual(may.rows);
    // Diario y mayor usan la misma fecha.
    expect((await entries()).map(showEntry)).toEqual(['Publicidad 100 | Caja -100', 'Honorarios profesionales 30 | Caja -30']);
    expect((await books.ledger(k.ws, { accountIds: [await at('advertising')], from: null })).closingMinor).toBe(100);
    // Otro cambio en el mismo mes abierto sustituye al anterior, y volver a lo de antes quita la fila que sobra.
    await link(await at('utilities'));
    expect(await rows()).toHaveLength(2);
    await link(null);
    expect(await rows()).toEqual([{ from_date: '1000-01-01', key: 'advertising' }]);
    expect((await k.cuadra.integrity.verify(k.ws)).ok).toBe(true);
  });

  it('sin nada cerrado vale para todo; con el mes entero cerrado se ve lo que valdrá', async () => {
    k = await booksKit();
    const { books, closings } = k.cuadra;
    await expense(k, 100, 'publicidad', { date: '2026-05-31' });
    await link(await at('fees'));
    expect(await rows()).toEqual([{ from_date: '1000-01-01', key: 'fees' }]);
    expect(await netByKey(k)).toEqual({ Caja: -100, fees: 100 });
    await closings.close(k.ws, { throughDate: '2026-06-15' });
    expect((await link(await at('utilities'))).value).toMatchObject({ since: '2026-06-16', target: { accountId: await at('utilities') } });
    expect((await books.links(k.ws)).find((l) => l.sourceId === k.cat['publicidad'])).toMatchObject({ since: '2026-06-16' });
    // Quitarlo con meses cerrados detrás vuelve a la propuesta desde ahora, sin tocar lo de antes.
    await link(null);
    expect(await rows()).toEqual([{ from_date: '1000-01-01', key: 'fees' }, { from_date: '2026-06-16', key: 'advertising' }]);
  });

  it('lo cerrado tampoco se mueve si su propuesta aún no se había guardado', async () => {
    k = await booksKit();
    const itbis = await addTax(k, 'ITBIS', 'vat', 1800);
    await taxed(k, await income(k, 118, 'ventas', { date: '2026-05-31' }), [itbis, 100, 18]);
    await taxed(k, await income(k, 236, 'ventas', { date: '2026-06-01' }), [itbis, 200, 36]);
    await expense(k, 40, 'publicidad', { date: '2026-05-30' });
    // Una devolución usa el enlace de su categoría, que es de salidas.
    await income(k, 5, 'publicidad', { date: '2026-06-02' });
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-05-31' });
    await k.cuadra.books.link({ workspaceId: k.ws, source: 'tax_in', sourceId: itbis, ledgerAccountId: await at('withholding_payable') });
    await k.cuadra.books.link({ workspaceId: k.ws, source: 'option_in', sourceId: k.cat['publicidad']!, ledgerAccountId: await at('fees') });
    expect(await rows()).toEqual([{ from_date: '1000-01-01', key: 'advertising' }, { from_date: '2026-06-01', key: 'fees' }]);
    expect(await netByKey(k)).toEqual({ Caja: 319, sales: -300, vat_payable: -18, withholding_payable: -36, advertising: 40, fees: -5 });
  });

  it('lo que nunca tuvo cuenta se clasifica también en lo cerrado', async () => {
    k = await booksKit();
    k.cat['publicidad'] = (await k.cuadra.fields.addOption(k.categoryField, { label: 'Fulano', appliesTo: 'out' })).value.id;
    await expense(k, 100, 'publicidad', { date: '2026-05-31' });
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-05-31' });
    expect(await netByKey(k)).toEqual({ Caja: -100, unclassified_out: 100 });
    expect((await link(await at('fees'))).value.since).toBeNull();
    expect(await netByKey(k)).toEqual({ Caja: -100, fees: 100 });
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
