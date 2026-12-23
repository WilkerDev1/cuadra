// Ayudas de PRUEBA para los libros. No lo importa ningún módulo de la app.
// Los impuestos y las facturas todavía no tienen servicio en esta rama: se siembran con SQL, como lo harán ellos.
import { createTestCuadra, type TestCuadra } from './harness';
import type { BookAccount, BookEntry, TrialBalance } from '../core/books/types';
import type { SqlExecutor } from '../core/ports';
import { insertAccountTx } from '../core/services/accounts';
import { insertSql, recordValues } from '../core/sql/rows';
import type { Id, IsoDate, Minor } from '../core/types';

export interface BooksKit extends TestCuadra {
  ws: Id;
  /** Por clave de plantilla: caja, banco, tarjeta. */
  acc: Record<string, Id>;
  /** Por clave de categoría: ventas, mercancia… */
  cat: Record<string, Id>;
  categoryField: Id;
}

export async function booksKit(opts: { template?: string; today?: IsoDate; seed?: number } = {}): Promise<BooksKit> {
  const h = await createTestCuadra({ ...(opts.today === undefined ? {} : { today: opts.today }), ...(opts.seed === undefined ? {} : { seed: opts.seed }) });
  const { value } = await h.cuadra.templates.applyWithKeys(opts.template ?? 'negocio', { name: 'Colmado La Esquina' });
  const fields = await h.cuadra.fields.list(value.workspace.id);
  const field = fields.find((f) => f.role === 'category')!;
  const accounts = await h.cuadra.accounts.list(value.workspace.id);
  const key = (name: string) => name.toLowerCase().split(' ')[0]!;
  return {
    ...h, ws: value.workspace.id, acc: Object.fromEntries(accounts.map((a) => [key(a.name), a.id])), categoryField: field.id,
    cat: Object.fromEntries(field.options.map((o) => [o.key!, o.id])),
  };
}

/** Escribe sin triggers de sello ni de cierre, como hace la app al restaurar. */
export const maintain = (k: Pick<BooksKit, 'driver'>, fn: (tx: SqlExecutor) => Promise<void>): Promise<void> =>
  k.driver.transaction(async (tx) => {
    await tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', '')");
    await fn(tx);
    await tx.run("DELETE FROM settings WHERE scope_id = '' AND key = 'sys.maintenance'");
  });

export async function income(k: BooksKit, amountMinor: Minor, category: string | null, more: { date?: IsoDate; account?: string; kind?: 'income' | 'expense'; description?: string } = {}): Promise<Id> {
  const { value } = await k.cuadra.transactions.create({
    accountId: k.acc[more.account ?? 'caja']!, kind: more.kind ?? 'income', amountMinor, date: more.date ?? '2026-06-10', description: more.description ?? 'Movimiento de ejemplo',
    ...(category === null ? {} : { values: { [k.categoryField]: { type: 'list', optionId: k.cat[category]! } } }),
  });
  return value.id;
}
export const expense = (k: BooksKit, amountMinor: Minor, category: string | null, more: { date?: IsoDate; account?: string; description?: string } = {}) =>
  income(k, amountMinor, category, { ...more, kind: 'expense' });

export async function addTax(k: BooksKit, name: string, kind: 'vat' | 'withholding', rateBp: number): Promise<Id> {
  const id = k.ids.next();
  const at = k.clock.now().toISOString();
  await k.driver.run(insertSql('taxes'), recordValues('taxes', { id, workspace_id: k.ws, key: null, name, kind, rate_bp: rateBp, applies_to: 'both', sort_order: 0, deactivated_at: null, created_at: at, updated_at: at }));
  return id;
}
export const taxed = (k: BooksKit, transactionId: Id, ...taxes: Array<[taxId: Id, base: Minor, amount: Minor]>): Promise<void> =>
  maintain(k, async (tx) => {
    for (const [taxId, base, amount] of taxes) await tx.run('INSERT INTO transaction_taxes (transaction_id, tax_id, base_minor, amount_minor) VALUES (?, ?, ?, ?)', [transactionId, taxId, base, amount]);
  });

/** La cuenta que guarda el dinero de un san. */
export async function sanAccount(k: BooksKit, name: string): Promise<Id> {
  let id = '';
  await maintain(k, async (tx) => {
    id = (await insertAccountTx({ tx, clock: k.clock, ids: k.ids }, { workspaceId: k.ws, name, type: 'other', color: null, icon: null, heldFor: 'san' })).id;
  });
  return id;
}

/** Factura emitida con su cargo en «Me deben». Devuelve la deuda y la factura. */
export async function invoice(
  k: BooksKit, input: { number: number; date?: IsoDate; category?: string | null; discount?: Minor; lines: Array<{ net: Minor; tax?: [taxId: Id, amount: Minor] }> },
): Promise<{ invoiceId: Id; debtId: Id; entryId: Id; total: Minor }> {
  const date = input.date ?? '2026-06-05';
  const subtotal = input.lines.reduce((s, l) => s + l.net, 0);
  const tax = input.lines.reduce((s, l) => s + (l.tax?.[1] ?? 0), 0);
  const discount = input.discount ?? 0;
  const total = subtotal - discount + tax;
  const debt = (await k.cuadra.debts.create({ workspaceId: k.ws, side: 'owed', name: `Cliente ${input.number}`, initial: { amountMinor: total, date } })).value;
  const entryId = (await k.cuadra.debts.get(debt.id)).entries[0]!.id;
  const invoiceId = k.ids.next();
  const at = k.clock.now().toISOString();
  await maintain(k, async (tx) => {
    await tx.run(insertSql('invoices'), recordValues('invoices', {
      id: invoiceId, workspace_id: k.ws, kind: 'invoice', number: input.number, status: 'issued', contact_option_id: null, issue_date: date, due_date: null, fiscal_number: null,
      category_option_id: input.category === null ? null : k.cat[input.category ?? 'ventas']!, notes: '', subtotal_minor: subtotal, discount_minor: discount, tax_minor: tax, total_minor: total,
      quote_id: null, debt_entry_id: entryId, issued_at: at, voided_at: null, void_reason: null, created_at: at, updated_at: at,
    }));
    for (const [ord, l] of input.lines.entries()) {
      await tx.run(insertSql('invoice_lines'), recordValues('invoice_lines', {
        invoice_id: invoiceId, ord, description: `Línea ${ord + 1}`, quantity_milli: 1000, unit_price_minor: l.net, discount_minor: 0, tax_id: l.tax?.[0] ?? null, tax_minor: l.tax?.[1] ?? 0, total_minor: l.net + (l.tax?.[1] ?? 0),
      }));
    }
  });
  return { invoiceId, debtId: debt.id, entryId, total };
}

/** Deuda que una versión anterior dejó cerrar como pagada con dinero pendiente. Hoy `debts.settle` lo impide. */
export const settledBefore = (k: BooksKit, debtId: Id): Promise<unknown> =>
  maintain(k, (tx) => tx.run("UPDATE debts SET settled_at = ?, settled_as = 'paid' WHERE id = ?", [k.clock.now().toISOString(), debtId]).then(() => undefined));

/** Saldos por clave de la cuenta (o su nombre si es de dinero): + debe, − haber. */
export async function netByKey(k: BooksKit, to?: IsoDate): Promise<Record<string, Minor>> {
  const trial = await k.cuadra.books.trialBalance(k.ws, { from: null, ...(to === undefined ? {} : { to }) });
  const accounts = new Map((await k.cuadra.books.catalog(k.ws)).accounts.map((a) => [a.id, a]));
  return named(trial, accounts);
}
export function named(trial: TrialBalance, accounts: ReadonlyMap<Id, BookAccount>): Record<string, Minor> {
  return Object.fromEntries(
    trial.rows.map((r) => [accounts.get(r.accountId)?.systemKey ?? r.name, r.closingDebitMinor - r.closingCreditMinor] as const).filter(([, v]) => v !== 0),
  );
}

/** 'Caja 100 | Ventas -100' */
export const showEntry = (e: BookEntry): string => e.lines.map((l) => `${l.name} ${l.debitMinor - l.creditMinor}`).join(' | ');
