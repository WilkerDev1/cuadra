// Propiedad de los libros: para cualquier historia, el debe es igual al haber en cada asiento y en total, el dinero es el
// de `queries`, lo que me deben y lo que debo es lo de `debts`, y el balance cuadra en cualquier fecha. Las sumas salen
// de SQL agregado y los asientos, uno a uno: que coincidan compara dos caminos distintos.
import { describe, expect, it } from 'vitest';
import type { BooksPack, JournalSource } from '../core/services/books';
import type { BookEntry, LedgerLine } from '../core/books/types';
import { addDays, diffDays } from '../core/dates';
import { DomainError, isDomainError } from '../core/errors';
import { addTax, booksKit, invoice, maintain, sanAccount, settledBefore, taxed, type BooksKit } from './booksKit';
import { insertSql, recordValues } from '../core/sql/rows';
import type { Id, IsoDate, Minor } from '../core/types';
import { prng } from './prng';

const FOREVER = '2099-12-31';
/** Lo que se puede contestar que no a una operación al azar; cualquier otro error es un fallo. */
const EXPECTED = [
  'period_closed', 'closing_date_invalid', 'closing_not_latest', 'already_voided', 'not_voided', 'merge_same_option', 'option_inactive', 'not_found', 'debt_settled',
  'debt_not_settled', 'debt_has_balance', 'ledger_account_in_use', 'split_mismatch', 'invoice_issued', 'tax_not_applicable',
] as const;

interface World {
  k: BooksKit;
  rng: ReturnType<typeof prng>;
  done: Map<string, number>;
  refused: Map<string, number>;
  /** La balanza de cada cierre, como quedó al cerrar. */
  sealed: Map<Id, Array<[Id, Minor, Minor]>>;
}

async function closedBook(k: BooksKit): Promise<{ id: Id; rows: Array<[Id, Minor, Minor]> } | null> {
  const closing = await k.cuadra.closings.current(k.ws);
  if (closing === null) return null;
  const { rows } = await k.cuadra.books.trialBalance(k.ws, { from: null, to: closing.throughDate });
  return { id: closing.id, rows: rows.map((r) => [r.accountId, r.closingDebitMinor, r.closingCreditMinor]) };
}

async function history(seed: number, steps: number, every: number, check: (w: World) => Promise<void>): Promise<World> {
  const rng = prng(seed);
  const k = await booksKit({ seed, today: '2026-02-20', template: rng.pick(['negocio', 'despacho', 'personal']) });
  const c = k.cuadra;
  const w: World = { k, rng, done: new Map(), refused: new Map(), sealed: new Map() };
  const accounts = Object.values(k.acc);
  const cash = accounts[0]!;
  const options = Object.values(k.cat);
  const vat = await addTax(k, 'ITBIS', 'vat', 1800);
  const isr = await addTax(k, 'Retención', 'withholding', 1000);
  // Dos categorías que nadie sabe a dónde van.
  for (const [label, appliesTo] of [['Fulano', 'out'], ['Zeta', 'both']] as const) options.push((await c.fields.addOption(k.categoryField, { label, appliesTo })).value.id);
  const san = await sanAccount(k, 'San de la oficina');
  const txs: Id[] = [];
  const debts: Id[] = [];
  const entries: Id[] = [];
  const journals: Id[] = [];
  const invoices: Id[] = [];
  let number = 0;
  const amount = (): Minor => rng.int(1, 90_000);
  let closedTo: IsoDate | null = null;
  /** Casi siempre en lo abierto: si no, un cierre temprano deja la historia parada. */
  const date = (): IsoDate => {
    const day = addDays(k.clock.today(), -rng.int(0, 150));
    return closedTo !== null && day <= closedTo && rng.chance(0.85) ? addDays(k.clock.today(), -rng.int(0, Math.max(0, diffDays(closedTo, k.clock.today()) - 1))) : day;
  };
  /** Lo que se escribe con SQL no pasa por el servicio, así que respeta el cierre aquí. */
  const openDate = (): IsoDate => {
    const day = date();
    return closedTo !== null && day <= closedTo ? k.clock.today() : day;
  };
  const category = () => (rng.chance(0.85) ? rng.pick(options) : null);
  const values = (option: Id | null) => (option === null ? {} : { values: { [k.categoryField]: { type: 'list' as const, optionId: option } } });
  const books = async () => (await c.books.catalog(k.ws)).accounts.filter((a) => a.archivedAt === null);

  /** Límite conocido (ARCHITECTURE.md 3.11): abrir otra vez una deuda dada por pagada con saldo quita su cierre, aunque ese mes esté cerrado. */
  const reopening = async (id: Id, act: (id: Id) => Promise<unknown>): Promise<void> => {
    const { settledAs, settledAt, balanceMinor } = await c.debts.get(id);
    await act(id);
    if (settledAs === 'paid' && balanceMinor !== 0 && closedTo !== null && settledAt!.slice(0, 10) <= addDays(closedTo, 1)) w.sealed.clear();
  };

  const operations: Array<[number, string, () => Promise<unknown>]> = [
    [26, 'crear', async () => {
      const amountMinor = amount();
      const kind = rng.chance(0.5) ? 'income' : 'expense';
      const id = (await c.transactions.create({ accountId: rng.pick(accounts), kind, amountMinor, date: date(), description: `M${rng.int(1, 9)}`, ...values(category()) })).value.id;
      txs.push(id);
      const taxes: Array<[Id, Minor, Minor]> = [];
      if (rng.chance(0.3)) taxes.push([vat, amountMinor, Math.floor((amountMinor * 18) / 118)]);
      if (rng.chance(0.15)) taxes.push([isr, amountMinor, rng.int(1, amountMinor)]);
      await taxed(k, id, ...taxes);
    }],
    [7, 'transferir', async () => {
      const [from, to] = [rng.pick(accounts), rng.pick(accounts)];
      if (from !== to) txs.push((await c.transactions.createTransfer({ fromAccountId: from, toAccountId: to, amountMinor: amount(), date: date(), description: 'Traspaso' })).value.in.id);
    }],
    [2, 'san', async () => {
      const ends = rng.chance(0.7) ? { fromAccountId: rng.pick(accounts), toAccountId: san } : { fromAccountId: san, toAccountId: rng.pick(accounts) };
      txs.push((await c.transactions.createTransfer({ ...ends, amountMinor: amount(), date: date(), description: 'San' })).value.in.id);
    }],
    [2, 'saldo inicial', () => c.transactions.setOpening(rng.pick(accounts), { amountMinor: amount(), direction: rng.chance(0.7) ? 'in' : 'out', date: '2025-08-01' })],
    [7, 'editar', () => c.transactions.update(rng.pick(txs), rng.chance(0.5) ? { amountMinor: rng.int(45_000, 90_000) } : { date: date() })],
    [6, 'anular', async () => {
      const id = rng.pick(txs);
      const line = await k.driver.get<{ debt: Id }>('SELECT debt_id AS debt FROM debt_entries WHERE transaction_id = ? AND voided_at IS NULL', [id]);
      return line === undefined ? c.transactions.void(id, 'azar') : reopening(line.debt, () => c.transactions.void(id, 'azar'));
    }],
    [4, 'restaurar', () => c.transactions.restore(rng.pick(txs))],
    [4, 'dividir', async () => {
      const parts = [amount(), amount(), amount()].map((amountMinor) => ({ amountMinor, ...values(category()) }));
      const amountMinor = parts.reduce((sum, p) => sum + p.amountMinor, 0);
      if (rng.chance(0.5)) {
        const receipt = (await c.transactions.createSplit({ accountId: rng.pick(accounts), kind: rng.chance(0.7) ? 'expense' : 'income', amountMinor, date: date(), description: 'Compra', parts })).value;
        txs.push(...receipt.parts.map((p) => p.id));
        if (rng.chance(0.4)) await taxed(k, receipt.parts[0]!.id, [vat, 1, rng.int(1, receipt.parts[0]!.amountMinor)]);
      } else txs.push(...(await c.transactions.split(rng.pick(txs), { parts, amountMinor })).value.parts.map((p) => p.id));
    }],
    [2, 'juntar', () => c.transactions.unsplit(rng.pick(txs))],
    [1, 'fusionar', async () => {
      const source = rng.pick(options);
      await c.fields.mergeOptions(source, rng.pick(options));
      // Límite conocido (ARCHITECTURE.md 3.11): fusionar mira los movimientos cerrados, no los fiados ni las facturas.
      const used = await k.driver.get(
        `SELECT 1 AS n FROM debt_entries e LEFT JOIN invoices i ON i.debt_entry_id = e.id WHERE e.date <= ? AND (e.category_option_id IN (SELECT id FROM field_options WHERE id = ? OR merged_into_id = ?)
           OR i.category_option_id IN (SELECT id FROM field_options WHERE id = ? OR merged_into_id = ?)) LIMIT 1`,
        [closedTo ?? '', source, source, source, source],
      );
      if (used !== undefined) w.sealed.clear();
    }],
    [4, 'arqueo', async () => {
      const { expectedMinor } = await c.cash.expected(cash);
      return c.cash.count({ accountId: cash, countedMinor: Math.max(0, expectedMinor + rng.int(-5_000, 5_000)), adjustment: values(category()) });
    }],
    [9, 'deuda', async () => {
      const option = category();
      const debt = (await c.debts.create({
        workspaceId: k.ws, side: rng.chance(0.5) ? 'owe' : 'owed', name: `D${debts.length}`,
        initial: { amountMinor: amount(), date: date(), ...(rng.chance(0.4) ? { accountId: rng.pick(accounts) } : option === null ? {} : { categoryOptionId: option }) },
      })).value.id;
      debts.push(debt);
      const [entry] = (await c.debts.get(debt)).entries;
      entries.push(entry!.id);
      // Compra o venta a crédito con impuesto, anotado en el cargo.
      if (entry!.transactionId === null && rng.chance(0.4)) {
        await maintain(k, async (tx) => {
          await tx.run('INSERT INTO debt_entry_taxes (debt_entry_id, tax_id, base_minor, amount_minor) VALUES (?, ?, 1, ?)', [entry!.id, vat, rng.int(1, entry!.amountMinor)]);
          if (rng.chance(0.4)) await tx.run('INSERT INTO debt_entry_taxes (debt_entry_id, tax_id, base_minor, amount_minor) VALUES (?, ?, 1, ?)', [entry!.id, isr, rng.int(1, 9_000)]);
        });
      }
    }],
    [12, 'abono', async () => {
      const amountMinor = amount();
      const more = { accountId: rng.pick(accounts), ...(rng.chance(0.4) ? { principalMinor: rng.int(1, amountMinor) } : {}), ...(rng.chance(0.2) ? values(category()) : {}) };
      const { entry } = (await c.debts.addPayment(rng.pick(debts), { amountMinor, date: date(), ...more })).value;
      entries.push(entry.id);
      if (entry.transactionId !== null) {
        txs.push(entry.transactionId);
        if (rng.chance(0.2)) await taxed(k, entry.transactionId, [isr, amountMinor, rng.int(1, 5_000)]);
      }
    }],
    [5, 'cargo', async () => entries.push((await c.debts.addCharge(rng.pick(debts), { amountMinor: amount(), date: date(), ...(rng.chance(0.4) ? { accountId: rng.pick(accounts), ...values(category()) } : {}) })).value.entry.id)],
    [2, 'quitar línea', () => c.debts.voidEntry(rng.pick(entries))],
    [6, 'cerrar deuda', () => c.debts.settle(rng.pick(debts), rng.chance(0.5) ? 'paid' : 'forgiven')],
    [2, 'pagada con saldo', async () => {
      const debt = await c.debts.get(rng.pick(debts));
      if (debt.settledAt === null) await settledBefore(k, debt.id);
    }],
    [3, 'reabrir deuda', () => reopening(rng.pick(debts), (id) => c.debts.reopen(id))],
    [5, 'factura', async () => {
      const net = rng.int(500, 60_000);
      const f = await invoice(k, { number: (number += 1), date: openDate(), category: rng.chance(0.8) ? 'ventas' in k.cat ? 'ventas' : Object.keys(k.cat)[0]! : null, discount: rng.int(0, 400), lines: [{ net, tax: [vat, Math.floor(net * 0.18)] }, { net: 100 }] });
      debts.push(f.debtId);
      entries.push(f.entryId);
      invoices.push(f.invoiceId);
    }],
    [3, 'nota de crédito', async () => {
      // Rebaja una deuda sin mover dinero, con su impuesto: hoy solo la crean las facturas.
      const id = k.ids.next();
      const at = k.clock.now().toISOString();
      const amountMinor = rng.int(118, 9_000);
      const debtId = rng.pick(debts);
      if ((await c.debts.get(debtId)).settledAt !== null) return;
      await maintain(k, async (tx) => {
        await tx.run(insertSql('debt_entries'), recordValues('debt_entries', {
          id, debt_id: debtId, kind: 'payment', date: openDate(), amount_minor: amountMinor, transaction_id: null, note: 'Nota de crédito', voided_at: null, created_at: at, category_option_id: category(),
        }));
        await tx.run('INSERT INTO debt_entry_taxes (debt_entry_id, tax_id, base_minor, amount_minor) VALUES (?, ?, 1, ?)', [id, vat, Math.floor((amountMinor * 18) / 118)]);
      });
      entries.push(id);
    }],
    [2, 'anular factura', () => maintain(k, async (tx) => {
      const id = rng.pick(invoices);
      const row = await tx.get<{ entry: Id; status: string; date: IsoDate }>('SELECT debt_entry_id AS entry, status, issue_date AS date FROM invoices WHERE id = ?', [id]);
      if (row?.status !== 'issued' || (closedTo !== null && row.date <= closedTo)) return;
      await tx.run("UPDATE invoices SET status = 'voided', voided_at = '2026-01-01T00:00:00.000Z', void_reason = 'azar' WHERE id = ?", [id]);
      await tx.run("UPDATE debt_entries SET voided_at = '2026-01-01T00:00:00.000Z' WHERE id = ?", [row.entry]);
    })],
    [6, 'asiento', async () => {
      const all = (await books()).filter((a) => a.postable);
      const [a, b, amountMinor] = [rng.pick(all), rng.pick(all), amount()];
      journals.push((await c.books.adjust({ workspaceId: k.ws, date: date(), memo: 'Ajuste', lines: [{ ledgerAccountId: a.id, debitMinor: amountMinor + 1 }, { ledgerAccountId: b.id, creditMinor: amountMinor }, { ledgerAccountId: b.id, creditMinor: 1 }] })).value.id);
    }],
    [2, 'anular asiento', () => c.books.voidAdjustment(rng.pick(journals), 'azar')],
    [6, 'enlazar', async () => {
      const links = await c.books.links(k.ws);
      const l = rng.pick(links.filter((x) => x.source !== 'account'));
      const target = rng.chance(0.25) ? null : rng.pick((await books()).filter((a) => a.postable)).id;
      await c.books.link({ workspaceId: k.ws, source: l.source, sourceId: l.sourceId, ledgerAccountId: target });
      // Lo que nunca tuvo cuenta la estrena también en lo cerrado. Es el único cambio que se admite allí.
      if (l.how === 'none') w.sealed.clear();
    }],
    [2, 'cuenta nueva', async () => c.books.createAccount({ workspaceId: k.ws, class: rng.pick(['expense', 'income', 'asset', 'liability', 'cost', 'equity']), name: `Cuenta ${rng.int(1, 999)}` })],
    [2, 'archivar cuenta', async () => c.books.archiveAccount(k.ws, rng.pick(await books()).id)],
    [3, 'cerrar', async () => {
      closedTo = (await c.closings.close(k.ws, { throughDate: addDays(k.clock.today(), -rng.int(5, 90)) })).value.throughDate;
      const { id, rows } = (await closedBook(k))!;
      w.sealed.set(id, rows);
    }],
    [3, 'reabrir', async () => {
      const last = await c.closings.current(k.ws);
      if (last === null) throw new DomainError('not_found');
      await c.closings.reopen(last.id, 'azar');
      closedTo = (await c.closings.current(k.ws))?.throughDate ?? null;
    }],
    [4, 'días', async () => k.clock.advance(rng.int(1, 9) * 86_400_000)],
  ];
  const total = operations.reduce((sum, [weight]) => sum + weight, 0);
  for (const name of ['crear', 'deuda', 'factura', 'asiento']) await operations.find((o) => o[1] === name)![2]();
  const recent: string[] = [];
  for (let i = 0; i < steps; i++) {
    let r = rng.next() * total;
    const [, name, run] = operations.find(([weight]) => (r -= weight) < 0) ?? operations[0]!;
    try {
      await run();
      w.done.set(name, (w.done.get(name) ?? 0) + 1);
    } catch (e) {
      const code = EXPECTED.find((x) => isDomainError(e, x));
      if (code === undefined) throw e;
      w.refused.set(code, (w.refused.get(code) ?? 0) + 1);
    }
    // Lo cerrado sigue diciendo lo que decía, se haga lo que se haga después.
    recent.push(name);
    if (recent.length === 5) {
      const now = await closedBook(k);
      const then = now === null ? undefined : w.sealed.get(now.id);
      if (now !== null && then !== undefined) expect(now.rows, `lo cerrado, después de ${recent.join(', ')}`).toEqual(then);
      recent.length = 0;
    }
    if (i % every === every - 1) await check(w);
  }
  return w;
}

async function allEntries(k: BooksKit, to: IsoDate, limit: number, sources?: JournalSource[]): Promise<BookEntry[]> {
  const out: BookEntry[] = [];
  let cursor: string | null = '';
  while (cursor !== null) {
    const page = await k.cuadra.books.journal(k.ws, { from: null, to, limit, cursor, ...(sources === undefined ? {} : { sources }) });
    out.push(...page.entries);
    cursor = page.nextCursor;
  }
  return out;
}

async function coherent({ k, rng }: World): Promise<void> {
  const { books, queries, debts, closings } = k.cuadra;
  const { accounts } = await books.catalog(k.ws);
  const byKey = new Map(accounts.filter((a) => a.systemKey !== null).map((a) => [a.systemKey!, a.id]));
  const closed = await closings.current(k.ws);
  const dates = [FOREVER, k.clock.today(), addDays(k.clock.today(), -rng.int(1, 160)), ...(closed === null ? [] : [closed.throughDate])];
  for (const to of dates) {
    const trial = await books.trialBalance(k.ws, { from: null, to });
    expect(trial.balanced, to).toBe(true);
    const net = new Map(trial.rows.map((r) => [r.accountId, r.closingDebitMinor - r.closingCreditMinor]));

    // Cada asiento cuadra, y los asientos uno a uno suman lo mismo que el SQL agregado, por cuenta y por columna.
    const entries = await allEntries(k, to, rng.int(7, 60));
    const debit = new Map<Id, Minor>();
    const credit = new Map<Id, Minor>();
    for (const e of entries) {
      expect(e.lines.reduce((s, l) => s + l.debitMinor - l.creditMinor, 0), e.key).toBe(0);
      for (const l of e.lines) {
        debit.set(l.accountId, (debit.get(l.accountId) ?? 0) + l.debitMinor);
        credit.set(l.accountId, (credit.get(l.accountId) ?? 0) + l.creditMinor);
      }
    }
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    const touched = trial.rows.filter((r) => r.debitMinor !== 0 || r.creditMinor !== 0);
    expect(new Map(touched.map((r) => [r.accountId, [r.debitMinor, r.creditMinor]]))).toEqual(
      new Map(accounts.filter((a) => (debit.get(a.id) ?? 0) !== 0 || (credit.get(a.id) ?? 0) !== 0).map((a) => [a.id, [debit.get(a.id) ?? 0, credit.get(a.id) ?? 0]])),
    );

    // El dinero de los libros es el de las cuentas. El de un san no está entre ellas y se compara con su cuenta.
    const { byAccount } = await queries.balances(k.ws, { asOf: to });
    const held = new Map((await k.cuadra.accounts.list(k.ws, { includeArchived: true, asOf: to })).flatMap((a) => (a.heldFor === undefined ? [] : [[a.id, a.balanceMinor]])));
    for (const a of accounts.filter((x) => x.moneyAccountIds.length > 0)) {
      expect(net.get(a.id) ?? 0, a.name).toBe(a.moneyAccountIds.reduce((s, id) => s + (byAccount[id] ?? held.get(id)!), 0));
    }

    const sheet = await books.balanceSheet(k.ws, { asOf: to, compareTo: addDays(k.clock.today(), -rng.int(1, 200)) });
    expect(sheet.balanced, to).toBe(true);
    expect(sheet.assets.total.minor).toBe(sheet.liabilities.total.minor + sheet.equity.total.minor);
    expect(sheet.assets.total.compareMinor).toBe(sheet.liabilitiesAndEquity.compareMinor);
  }

  // Por cobrar y por pagar son la suma de las deudas, más lo que alguien les haya puesto con un asiento.
  const forever = new Map((await books.trialBalance(k.ws, { from: null, to: FOREVER })).rows.map((r) => [r.accountId, r.closingDebitMinor - r.closingCreditMinor]));
  const manual = (await allEntries(k, FOREVER, 500, ['adjustments'])).flatMap((e) => e.lines);
  const linked = new Set((await books.links(k.ws)).map((l) => l.target.accountId));
  for (const [key, side, sign] of [['receivable', 'owed', 1], ['payable', 'owe', -1]] as const) {
    const id = byKey.get(key)!;
    if (linked.has(id) || (await k.driver.get('SELECT 1 AS n FROM ledger_links WHERE ledger_account_id = ?', [id])) !== undefined) continue; // una categoría enlazada a ella también suma
    const adjusted = manual.filter((l) => l.accountId === id).reduce((s, l) => s + l.debitMinor - l.creditMinor, 0);
    const open = (await debts.list(k.ws, { side })).reduce((s, d) => s + d.balanceMinor, 0);
    expect(forever.get(id) ?? 0, key).toBe(sign * open + adjusted);
  }

  // El flujo empieza y termina en el dinero que hay, y cada línea abre lo que la forma.
  const from = addDays(k.clock.today(), -rng.int(10, 160));
  const flow = await books.cashFlow(k.ws, { from, to: k.clock.today() });
  const isCash = accounts.filter((a) => a.class === 'asset').flatMap((a) => a.moneyAccountIds); // el san no sale en balances: suma 0
  const cashAt = async (asOf: IsoDate) => {
    const { byAccount } = await queries.balances(k.ws, { asOf });
    return isCash.reduce((s, id) => s + (byAccount[id] ?? 0), 0);
  };
  expect([flow.opening.minor, flow.closing.minor]).toEqual([await cashAt(addDays(from, -1)), await cashAt(k.clock.today())]);
  expect(flow.opening.minor + flow.net.minor).toBe(flow.closing.minor);
  const line = [...flow.operating.lines, ...flow.investing.lines, ...flow.financing.lines];
  for (const l of line.length === 0 ? [] : [rng.pick(line), rng.pick(line)]) {
    if (l.open.type !== 'ledger') throw new Error(l.open.type);
    const { type: _type, ...opts } = l.open;
    const book = await books.ledger(k.ws, { ...opts, limit: 1_000 });
    expect(book.creditMinor - book.debitMinor, JSON.stringify(opts)).toBe(l.minor);
    expect(book.lines.reduce((s, x) => s + x.creditMinor - x.debitMinor, 0)).toBe(l.minor);
  }

  // El mayor por páginas es el mayor entero, y termina en el saldo de la balanza.
  const year = await books.trialBalance(k.ws);
  if (year.rows.length > 0) {
    const row = rng.pick(year.rows);
    const whole = await books.ledger(k.ws, { accountIds: [row.accountId], limit: 1_000 });
    const lines: LedgerLine[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const page = await books.ledger(k.ws, { accountIds: [row.accountId], limit: rng.int(1, 9), cursor });
      lines.push(...page.lines);
      cursor = page.nextCursor;
    }
    expect(lines).toEqual(whole.lines);
    const sign = whole.debitNature ? 1 : -1;
    expect(whole.closingMinor).toBe(sign * (row.closingDebitMinor - row.closingCreditMinor));
    expect(lines.at(-1)?.balanceMinor ?? whole.openingMinor).toBe(whole.closingMinor);
    expect([whole.debitMinor, whole.creditMinor]).toEqual([row.debitMinor, row.creditMinor]);
  }

  const check = await books.check(k.ws);
  for (const issue of check.issues) expect(issue.count, issue.code).toBeGreaterThan(0);
  expect((await k.cuadra.integrity.verify(k.ws)).problems.filter((p) => p.code === 'journal_changed')).toEqual([]);
}

describe('propiedad de los libros', () => {
  for (const seed of [3, 58, 2026]) {
    it(`semilla ${seed}: cuadran siempre y dicen lo mismo que cuentas y deudas`, async () => {
      const w = await history(seed, 320, 40, coherent);
      const { k, done } = w;
      try {
        for (const name of ['crear', 'abono', 'factura', 'asiento', 'enlazar', 'cerrar', 'cerrar deuda', 'arqueo', 'dividir']) expect(done.get(name) ?? 0, name).toBeGreaterThan(0);
        // Derivar dos veces da lo mismo, también después de restaurar un respaldo.
        const read = (): Promise<BooksPack> => k.cuadra.books.pack(k.ws, { compare: 'previous' });
        const before = await read();
        expect(await read()).toEqual(before);
        const { blob } = await k.cuadra.backup.export({ scope: 'all' });
        await k.cuadra.backup.restoreAll(blob, { confirm: true });
        expect(await read()).toEqual(before);
      } finally {
        await k.driver.close();
      }
    }, 60_000);
  }
});
