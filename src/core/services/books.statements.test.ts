// Lo que se lee: diario por páginas, mayor con saldo corrido, balanza, estados y flujo de efectivo.
import { afterEach, describe, expect, it } from 'vitest';
import type { BookOpen, LedgerBook, Figure } from '../books/types';
import type { Id } from '../types';
import { addTax, booksKit, expense, income, invoice, maintain, sanAccount, settledBefore, taxed, type BooksKit } from '../../test/booksKit';
import { codeOf } from './movements.testkit';

let k: BooksKit;
afterEach(() => k?.driver.close());

const accountId = async (key: string): Promise<Id> => (await k.cuadra.books.catalog(k.ws)).accounts.find((a) => a.systemKey === key || a.name === key)!.id;
/** Abre lo que dice una cifra y devuelve el mayor. */
const openLedger = async (open: BookOpen): Promise<LedgerBook> => {
  if (open.type !== 'ledger') throw new Error(open.type);
  const { type: _type, ...opts } = open;
  return k.cuadra.books.ledger(k.ws, opts);
};
const brief = (s: { lines: Array<{ key: string; account: { name: string } | null } & Figure> }) => s.lines.map((l) => [l.account?.name ?? l.key, l.minor]);

/** Dos años de un colmado pequeño: ventas, compras, un préstamo con interés, tarjeta, fiado y un aporte. */
async function twoYears(): Promise<void> {
  k = await booksKit();
  await k.cuadra.transactions.setOpening(k.acc['caja']!, { amountMinor: 1_000, direction: 'in', date: '2025-01-01' });
  await income(k, 4_000, 'ventas', { date: '2025-03-10' });
  await expense(k, 1_500, 'mercancia', { date: '2025-03-11' });
  await expense(k, 500, 'alquiler', { date: '2025-12-31' });
  await income(k, 6_000, 'ventas', { date: '2026-01-01' });
  await expense(k, 2_000, 'mercancia', { date: '2026-02-01' });
  await expense(k, 600, 'alquiler', { date: '2026-03-01', account: 'tarjeta' });
  await income(k, 700, 'aporte_dueno', { date: '2026-03-02', account: 'banco' });
  await k.cuadra.transactions.createTransfer({ fromAccountId: k.acc['banco']!, toAccountId: k.acc['tarjeta']!, amountMinor: 250, date: '2026-03-05', description: 'Pago tarjeta' });
  const loan = (await k.cuadra.debts.create({ workspaceId: k.ws, side: 'owe', name: 'Banco', initial: { accountId: k.acc['banco']!, amountMinor: 3_000, date: '2026-04-01' } })).value.id;
  await k.cuadra.debts.addPayment(loan, { accountId: k.acc['banco']!, amountMinor: 550, principalMinor: 500, date: '2026-05-01' });
  const ana = (await k.cuadra.debts.create({ workspaceId: k.ws, side: 'owed', name: 'Ana', initial: { amountMinor: 900, categoryOptionId: k.cat['ventas']!, date: '2026-05-02' } })).value.id;
  await k.cuadra.debts.addPayment(ana, { accountId: k.acc['caja']!, amountMinor: 400, date: '2026-05-20' });
}

describe('estados', () => {
  it('«el anterior» cuenta los meses como el espacio', async () => {
    k = await booksKit();
    await k.cuadra.settings.setWs(k.ws, 'period.monthStart', 25);
    await income(k, 800, 'ventas', { date: '2026-04-24' });
    await income(k, 900, 'ventas', { date: '2026-05-25' });
    const s = await k.cuadra.books.incomeStatement(k.ws, { from: '2026-04-25', to: '2026-05-24', compare: 'previous' });
    expect(s.compare).toEqual({ with: 'previous', from: '2026-03-25', to: '2026-04-24' });
    expect([s.net.minor, s.net.compareMinor]).toEqual([0, 800]);
  });
  it('un año que va por el 28 de febrero no se compara con el 29 del bisiesto', async () => {
    k = await booksKit({ today: '2025-02-28' });
    await income(k, 100, 'ventas', { date: '2024-02-28' });
    await income(k, 5_000, 'ventas', { date: '2024-02-29' });
    const { books } = k.cuadra;
    const year = { from: '2025-01-01', to: '2025-12-31', compare: 'last_year' } as const;
    const s = await books.incomeStatement(k.ws, year);
    expect([s.to, s.compare, s.net.compareMinor]).toEqual(['2025-02-28', { with: 'last_year', from: '2024-01-01', to: '2024-02-28' }, 100]);
    expect((await books.balanceSheet(k.ws, { asOf: year.to, compareTo: 'last_year' })).compareTo).toBe('2024-02-28');
    expect((await books.pack(k.ws, year)).balanceSheet.compareTo).toBe('2024-02-28');
    // Febrero entero, contra febrero entero.
    const month = await books.incomeStatement(k.ws, { from: '2025-02-01', to: '2025-02-28', compare: 'last_year' });
    expect([month.compare?.to, month.net.compareMinor]).toEqual(['2024-02-29', 5_100]);
  });
  it('resultados con ventas, costo, bruto, gastos y neto, comparado', async () => {
    await twoYears();
    const { books } = k.cuadra;
    const s = await books.incomeStatement(k.ws, { compare: 'last_year' });
    expect(s).toMatchObject({ basis: 'accrual', from: '2026-01-01', to: '2026-06-15', compare: { with: 'last_year', from: '2025-01-01', to: '2025-06-15' } });
    expect([brief(s.income), brief(s.cost), brief(s.otherIncome), brief(s.expense)]).toEqual([[['Ventas', 6_900]], [['Compra de mercancía', 2_000]], [], [['Alquiler', 600], ['Intereses pagados', 50]]]);
    expect(s.gross).toMatchObject({ minor: 4_900, compareMinor: 2_500, changeMinor: 2_400, changeShare: 0.96 });
    expect(s.net).toMatchObject({ minor: 4_250, compareMinor: 2_500 });
    expect(s.expense.lines[0]).toMatchObject({ minor: 600, compareMinor: 0, changeShare: null });
    // De ganar a perder no hay porcentaje que valga: −1,098 % no dice nada.
    const loss = await books.incomeStatement(k.ws, { from: '2026-02-01', to: '2026-02-28', compare: 'previous' });
    expect(loss.net).toMatchObject({ minor: -2_000, compareMinor: 6_000, changeMinor: -8_000, changeShare: null });
    const quarter = await books.incomeStatement(k.ws, { from: '2026-04-01', to: '2026-06-30', compare: 'previous' });
    // El trimestre va por el 15 de junio: 76 días. Los mismos 76 del anterior acaban el 17 de marzo (31 + 28 + 17).
    expect([quarter.to, quarter.compare]).toEqual(['2026-06-15', { with: 'previous', from: '2026-01-01', to: '2026-03-17' }]);
    expect([quarter.net.minor, quarter.net.compareMinor]).toEqual([850, 3_400]);
    // Cada cifra abre lo que la forma.
    for (const f of [s.gross, s.net, s.income.lines[0]!, s.expense.total]) {
      const book = await openLedger(f.open);
      const net = book.creditMinor - book.debitMinor;
      expect(Math.abs(net)).toBe(Math.abs(f.minor));
    }
    // Y el mayor dice arriba esa misma cifra, no el saldo que arrastra la cuenta desde siempre.
    for (const f of [s.net, s.income.lines[0]!, s.cost.lines[0]!, s.expense.total]) expect((await openLedger(f.open)).netMinor).toBe(f.minor);
    const sales = await openLedger(s.income.lines[0]!.open);
    expect([sales.openingMinor, sales.netMinor, sales.closingMinor]).toEqual([4_000, 6_900, 10_900]);
  });

  it('balance general: años anteriores y ejercicio al vuelo, y cuadra en cualquier fecha', async () => {
    await twoYears();
    const { books } = k.cuadra;
    const s = await books.balanceSheet(k.ws, { compareTo: 'last_year' });
    expect(brief(s.assets.current)).toEqual([['Caja', 7_400], ['Banco', 2_900], ['Cuentas por cobrar', 500]]);
    expect(brief(s.liabilities.current)).toEqual([['Cuentas por pagar', 2_500], ['Tarjeta de crédito', 350]]);
    expect(brief(s.equity)).toEqual([['Capital inicial', 1_000], ['Aportes del dueño', 700], ['accumulated', 2_000], ['year_result', 4_250]]);
    expect(s).toMatchObject({ balanced: true, compareTo: '2025-06-15', fiscalYear: { label: '2026' } });
    expect(s.equity.lines.map((l) => l.compareMinor)).toEqual([1_000, 0, 0, 2_500]);
    expect(s.equity.lines.at(-1)!.open).toEqual({ type: 'income_statement', from: '2026-01-01', to: '2026-06-15' });
    expect(s.equity.lines.at(-2)!.open).toEqual({ type: 'income_statement', from: null, to: '2025-12-31' });
    expect((await books.incomeStatement(k.ws, { from: null, to: '2025-12-31' })).net.minor).toBe(2_000);
    for (const asOf of ['2024-12-31', '2025-01-01', '2025-12-31', '2026-01-01', '2026-04-30', '2027-01-01']) expect((await books.balanceSheet(k.ws, { asOf })).balanced, asOf).toBe(true);
  });

  it('el año fiscal puede empezar en otro mes', async () => {
    await twoYears();
    const { books, settings } = k.cuadra;
    await settings.setWs(k.ws, 'books.fiscalYearStart', 4);
    expect(await books.fiscalYear(k.ws)).toEqual({
      startMonth: 4, current: { from: '2026-04-01', to: '2027-03-31', label: '2026-2027' }, previous: { from: '2025-04-01', to: '2026-03-31', label: '2025-2026' },
    });
    const s = await books.balanceSheet(k.ws);
    expect(brief(s.equity).slice(-2)).toEqual([['accumulated', 5_400], ['year_result', 850]]);
    expect(s.balanced).toBe(true);
    expect((await books.incomeStatement(k.ws)).from).toBe('2026-04-01');
    expect(await codeOf(settings.setWs(k.ws, 'books.fiscalYearStart', 13))).toBe('invalid_setting');
  });

  it('flujo de efectivo: operación, inversión y financiación, y termina en el saldo de las cuentas', async () => {
    await twoYears();
    const { books, debts, queries } = k.cuadra;
    await debts.create({ workspaceId: k.ws, side: 'owed', name: 'Primo', initial: { accountId: k.acc['caja']!, amountMinor: 100, date: '2026-05-21' } });
    const itbis = await addTax(k, 'ITBIS', 'vat', 1800);
    await taxed(k, await income(k, 118, 'servicios', { date: '2026-06-01' }), [itbis, 100, 18]);
    const f = await books.cashFlow(k.ws, { compare: 'last_year' });
    expect(f.basis).toBe('cash');
    expect(brief(f.operating)).toEqual([
      // Primero lo que se vendió y se gastó; después lo que se cobró de antes, la tarjeta y los impuestos.
      ['Ventas', 6_000], ['Servicios', 100], ['Compra de mercancía', -2_000], ['Intereses pagados', -50], ['Cuentas por cobrar', 400], ['Tarjeta de crédito', -250], ['ITBIS por pagar', 18],
    ]);
    expect(brief(f.investing)).toEqual([['Cuentas por cobrar', -100]]);
    expect(brief(f.financing)).toEqual([['Cuentas por pagar', 2_500], ['Aportes del dueño', 700]]);
    expect([f.opening.minor, f.net.minor, f.closing.minor]).toEqual([3_000, 7_318, 10_318]);
    const { byAccount } = await queries.balances(k.ws, { asOf: '2026-06-15' });
    expect(f.closing.minor).toBe(byAccount[k.acc['caja']!]! + byAccount[k.acc['banco']!]!);
    expect([f.opening.compareMinor, f.openingBalances.compareMinor, f.net.compareMinor, f.closing.compareMinor]).toEqual([0, 1_000, 2_500, 3_500]);
    for (const line of [...f.operating.lines, ...f.investing.lines, ...f.financing.lines, f.operating.total, f.financing.total]) {
      const book = await openLedger(line.open);
      expect(book.creditMinor - book.debitMinor, JSON.stringify(line.open)).toBe(line.minor);
      expect(book.lines.reduce((s, l) => s + l.creditMinor - l.debitMinor, 0)).toBe(line.minor);
    }
  });
});

describe('flujo con una categoría que va a por cobrar', () => {
  it('cada línea abre lo suyo: el préstamo en inversión y lo demás en operación', async () => {
    k = await booksKit();
    const { books, debts } = k.cuadra;
    await books.link({ workspaceId: k.ws, source: 'option_in', sourceId: k.cat['otros_ingresos']!, ledgerAccountId: await accountId('receivable') });
    await income(k, 70, 'otros_ingresos', { date: '2026-06-01' });
    const id = (await debts.create({ workspaceId: k.ws, side: 'owed', name: 'Primo', initial: { accountId: k.acc['caja']!, amountMinor: 100, date: '2026-06-02' } })).value.id;
    // Devuelve 60, y de eso 45 a la deuda: lo demás va a la categoría, que también cae en por cobrar.
    await debts.addPayment(id, { accountId: k.acc['caja']!, amountMinor: 60, principalMinor: 45, date: '2026-06-03', values: { [k.categoryField]: { type: 'list', optionId: k.cat['otros_ingresos']! } } });
    const f = await books.cashFlow(k.ws);
    expect([brief(f.operating), brief(f.investing)]).toEqual([[['Cuentas por cobrar', 70]], [['Cuentas por cobrar', -40]]]);
    for (const line of [...f.operating.lines, ...f.investing.lines]) {
      const book = await openLedger(line.open);
      expect(book.creditMinor - book.debitMinor).toBe(line.minor);
      expect(book.lines.reduce((s, l) => s + l.creditMinor - l.debitMinor, 0)).toBe(line.minor);
    }
  });
});

describe('diario y mayor', () => {
  it('el diario por páginas es el mismo que entero, y suma lo que la balanza', async () => {
    await twoYears();
    const { books } = k.cuadra;
    const whole = await books.journal(k.ws, { from: null, limit: 1_000 });
    expect(whole.nextCursor).toBeNull();
    const pages = [];
    for (let cursor: string | undefined; ; ) {
      const page = await books.journal(k.ws, { from: null, limit: 3, ...(cursor === undefined ? {} : { cursor }) });
      pages.push(...page.entries);
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }
    expect(pages).toEqual(whole.entries);
    expect(pages.map((e) => e.position)).toEqual(pages.map((_, i) => i + 1));
    for (const e of pages) expect(e.lines.reduce((s, l) => s + l.debitMinor - l.creditMinor, 0), e.memo).toBe(0);
    const { totals, balanced } = await books.trialBalance(k.ws, { from: null });
    expect(balanced).toBe(true);
    expect(pages.reduce((s, e) => s + e.totalMinor, 0)).toBe(totals.debitMinor);
    expect((await books.journal(k.ws, { from: null, sources: ['debts'] })).entries.map((e) => e.memo)).toEqual(['Ana']);
    expect(await codeOf(books.journal(k.ws, { cursor: 'roto' }))).toBe('invalid_recipe');
  });

  it('mayor con saldo inicial, saldo corrido, contrapartida y páginas', async () => {
    await twoYears();
    const { books } = k.cuadra;
    const sales = await books.ledger(k.ws, { accountIds: [await accountId('sales')] });
    expect(sales).toMatchObject({ debitNature: false, openingMinor: 4_000, debitMinor: 0, creditMinor: 6_900, closingMinor: 10_900 });
    expect(sales.lines.map((l) => [l.date, l.creditMinor, l.balanceMinor, l.against.map((a) => a.name), l.source.type])).toEqual([
      ['2026-01-01', 6_000, 10_000, ['Caja'], 'movement'], ['2026-05-02', 900, 10_900, ['Cuentas por cobrar'], 'debt'],
    ]);
    const bank = await accountId('Banco');
    const whole = await books.ledger(k.ws, { accountIds: [bank] });
    expect(whole.lines.map((l) => l.balanceMinor)).toEqual([700, 450, 3_450, 2_900]);
    expect(whole.lines[1]!.against.map((a) => a.name)).toEqual(['Tarjeta de crédito']);
    const first = await books.ledger(k.ws, { accountIds: [bank], limit: 3 });
    const second = await books.ledger(k.ws, { accountIds: [bank], limit: 3, cursor: first.nextCursor! });
    expect([...first.lines, ...second.lines]).toEqual(whole.lines);
    expect(second).toMatchObject({ openingMinor: 0, closingMinor: 2_900, nextCursor: null });
    expect(await codeOf(books.ledger(k.ws, { accountIds: ['nadie'] }))).toBe('not_found');
  });

  it('la balanza trae saldo inicial, movimiento y saldo final por cuenta', async () => {
    await twoYears();
    const t = await k.cuadra.books.trialBalance(k.ws);
    const row = t.rows.find((r) => r.name === 'Caja')!;
    expect(row).toMatchObject({ openingDebitMinor: 3_000, debitMinor: 6_400, creditMinor: 2_000, closingDebitMinor: 7_400, closingCreditMinor: 0 });
    expect(t.totals.openingDebitMinor).toBe(t.totals.openingCreditMinor);
    // Los subtotales por clase van en el orden de los códigos y suman el total.
    expect(t.classes.map((c) => c.class)).toEqual(['asset', 'liability', 'equity', 'income', 'cost', 'expense']);
    for (const key of Object.keys(t.totals) as Array<keyof typeof t.totals>) {
      expect(t.classes.reduce((s, c) => s + c[key], 0), key).toBe(t.totals[key]);
      expect(t.classes[0]![key]).toBe(t.rows.filter((r) => r.class === 'asset').reduce((s, r) => s + r[key], 0));
    }
    expect(t.totals.closingDebitMinor).toBe(t.totals.closingCreditMinor);
    const { lines, ...rest } = await openLedger(row.open);
    expect(rest).toMatchObject({ openingMinor: 3_000, closingMinor: 7_400 });
    expect(lines.at(-1)!.balanceMinor).toBe(7_400);
    expect(await codeOf(k.cuadra.books.trialBalance(k.ws, { from: '2026-07-01', to: '2026-06-01' }))).toBe('invalid_date');
    expect(await codeOf(k.cuadra.books.trialBalance('nadie'))).toBe('not_found');
  });

  it('el paquete dice lo mismo que cada documento por separado', async () => {
    await twoYears();
    const itbis = await addTax(k, 'ITBIS', 'vat', 1800);
    await invoice(k, { number: 3, lines: [{ net: 200, tax: [itbis, 36] }], date: '2026-06-05' });
    const { books } = k.cuadra;
    const pack = await books.pack(k.ws, { compare: 'last_year' });
    expect(pack.trialBalance).toEqual(await books.trialBalance(k.ws));
    expect(pack.incomeStatement).toEqual(await books.incomeStatement(k.ws, { compare: 'last_year' }));
    expect(pack.balanceSheet).toEqual(await books.balanceSheet(k.ws, { compareTo: 'last_year' }));
    expect(pack.cashFlow).toEqual(await books.cashFlow(k.ws, { compare: 'last_year' }));
    expect(pack.journal).toEqual(await books.journal(k.ws));
    expect(pack.ledgers.map((l) => l.accounts[0]!.code)).toEqual(pack.trialBalance.rows.map((r) => r.code));
    const plain = (l: LedgerBook) => ({ ...l, lines: l.lines.map(({ key: _key, against, ...x }) => ({ ...x, against: against.map((a) => a.name).sort() })) });
    for (const l of pack.ledgers) expect(plain(l)).toEqual(plain(await books.ledger(k.ws, { accountIds: [l.accounts[0]!.accountId] })));
  });
});

describe('el dinero de un san', () => {
  it('es dinero que me deben, no una caja: ni suma en el efectivo ni es un gasto', async () => {
    k = await booksKit();
    const { transactions, books, queries } = k.cuadra;
    await income(k, 5_000, 'ventas', { date: '2026-06-01' });
    const san = await sanAccount(k, 'San del trabajo');
    for (const date of ['2026-06-02', '2026-06-09']) await transactions.createTransfer({ fromAccountId: k.acc['caja']!, toAccountId: san, amountMinor: 300, date, description: 'Cuota' });

    const own = (await books.catalog(k.ws)).accounts.find((a) => a.moneyAccountIds.includes(san))!;
    expect([own.code, own.class, own.name]).toEqual(['1.1.2.03', 'asset', 'San del trabajo']);
    const flow = await books.cashFlow(k.ws, { from: '2026-06-01' });
    expect(flow.closing.minor).toBe((await queries.balances(k.ws)).totalMinor);
    expect(flow.closing.minor).toBe(4_400);
    expect(flow.financing.lines.map((l) => [l.account!.name, l.minor])).toEqual([['San del trabajo', -600]]);
    const open = flow.financing.lines[0]!.open;
    if (open.type !== 'ledger') throw new Error(open.type);
    const { type: _type, ...opts } = open;
    expect((await books.ledger(k.ws, opts)).lines.map((l) => l.debitMinor)).toEqual([300, 300]);
    const sheet = await books.balanceSheet(k.ws);
    expect([sheet.assets.total.minor, sheet.balanced]).toEqual([5_000, true]);
    expect((await books.incomeStatement(k.ws)).net.minor).toBe(5_000);

    // Después de cobrar la mano se debe lo que falta por poner: es lo normal, no un saldo al revés.
    await transactions.createTransfer({ fromAccountId: san, toAccountId: k.acc['caja']!, amountMinor: 1_500, date: '2026-06-12', description: 'Mano' });
    expect(await books.check(k.ws)).toMatchObject({ ready: true, issues: [] });
  });
});

describe('antes de usar los libros', () => {
  it('un libro limpio está listo', async () => {
    k = await booksKit();
    await income(k, 100, 'ventas');
    expect(await k.cuadra.books.check(k.ws)).toMatchObject({ ready: true, issues: [] });
  });

  it('dice qué falta, cuántos, cuánto y cómo abrirlo', async () => {
    k = await booksKit();
    const { books, debts, fields } = k.cuadra;
    const itbis = await addTax(k, 'ITBIS', 'vat', 1800);
    await income(k, 100, null);
    await taxed(k, await expense(k, 118, null), [itbis, 100, 18]);
    const rara = (await fields.addOption(k.categoryField, { label: 'Fulano', appliesTo: 'out' })).value.id;
    k.cat['rara'] = rara;
    await expense(k, 40, 'rara');
    await income(k, 25, 'otros_ingresos', { account: 'tarjeta' });
    const pagada = (await debts.create({ workspaceId: k.ws, side: 'owed', name: 'Ana', initial: { amountMinor: 70 } })).value.id;
    await settledBefore(k, pagada);
    const demas = (await debts.create({ workspaceId: k.ws, side: 'owed', name: 'Luis', initial: { amountMinor: 10, categoryOptionId: k.cat['ventas']! } })).value.id;
    await debts.addPayment(demas, { accountId: k.acc['caja']!, amountMinor: 12 });
    const f = await invoice(k, { number: 5, lines: [{ net: 300 }] });
    // La app no deja anular el cargo de una factura emitida: esto es un libro dañado.
    await maintain(k, async (tx) => void (await tx.run("UPDATE debt_entries SET voided_at = ? WHERE id = ?", ['2026-06-15T12:00:00.000Z', f.entryId])));
    await books.adjust({ workspaceId: k.ws, date: '2026-06-15', memo: 'Provisión', lines: [{ ledgerAccountId: await accountId('bad_debts'), debitMinor: 5 }, { ledgerAccountId: await accountId('receivable'), creditMinor: 5 }] });
    const check = await books.check(k.ws);
    expect(check.ready).toBe(false);
    expect(check.issues.map((i) => [i.code, i.level, i.count, i.minor])).toEqual([
      ['unclassified_movements', 'fix', 2, 218], ['unclassified_charges', 'fix', 1, 70], ['category_unlinked', 'fix', 1, 40], ['tax_without_category', 'fix', 1, 118],
      ['debt_settled_with_balance', 'fix', 1, 70], ['debt_overpaid', 'review', 1, 2], ['invoice_without_charge', 'fix', 1, 300], ['control_adjusted', 'review', 1, 5],
      ['card_in_favor', 'review', 1, 25], ['contrary_balance', 'review', 1, 46],
    ]);
    const by = new Map(check.issues.map((i) => [i.code, i]));
    expect(by.get('contrary_balance')!.items[0]!.label).toBe('1.1.1.01 Caja');
    expect(by.get('debt_overpaid')!.open).toEqual({ type: 'debts', ids: [demas] });
    const unlinked = by.get('category_unlinked')!;
    expect(unlinked.open).toEqual({ type: 'links', source: 'option', ids: [rara] });
    const open = unlinked.items[0]!.open;
    if (open.type !== 'movements') throw new Error(open.type);
    expect((await k.cuadra.queries.listTransactions(k.ws, { filter: open.filter })).items).toHaveLength(1);
    // Enlazarla la quita de la lista.
    await books.link({ workspaceId: k.ws, source: 'option_out', sourceId: rara, ledgerAccountId: await accountId('fees') });
    expect((await books.check(k.ws)).issues.some((i) => i.code === 'category_unlinked')).toBe(false);
  });

  it('una cuenta de banco que pasa a tarjeta después de guardar el catálogo', async () => {
    k = await booksKit();
    await k.cuadra.books.createAccount({ workspaceId: k.ws, class: 'expense', name: 'Uniformes' });
    await k.cuadra.accounts.update(k.acc['banco']!, { type: 'card' });
    const { issues } = await k.cuadra.books.check(k.ws);
    expect(issues.map((i) => i.code)).toEqual(['class_mismatch']);
    expect(issues[0]!.open).toEqual({ type: 'links', source: 'account', ids: [k.acc['banco']] });
  });
});

