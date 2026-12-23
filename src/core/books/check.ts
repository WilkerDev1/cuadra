// Lo que un contador querría arreglar antes de usar los libros. Cada punto dice cuántos, cuánto y cómo abrirlos.
import { canonicalOf } from '../canonical';
import type { SqlExecutor } from '../ports';
import { loadDebts } from '../services/debts';
import { minorOf } from '../services/queries';
import type { Id, IsoDate, Minor } from '../types';
import { isEngineKey, TWO_SIDED_KEYS } from './catalog';
import { isHeld } from './chart';
import type { Books } from './context';
import { readTaxedLoose, readWithheld } from './facts';
import { isDebitNature } from './statements';
import { mergeSums, netOf, sumBook } from './sums';
import type { BookOpen, BooksCheck, CheckCode, CheckIssue, CheckItem } from './types';

/** Tope de elementos por punto. `count` siempre dice el total. */
export const MAX_CHECK_ITEMS = 100;

export async function checkBooks(tx: SqlExecutor, books: Books, asOf: IsoDate): Promise<BooksCheck> {
  const { chart, scope, settlements } = books;
  const { buckets, cells } = await sumBook(tx, scope, chart, settlements, { to: asOf });
  const sums = mergeSums(buckets);
  const issues: CheckIssue[] = [];
  const add = (code: CheckCode, level: CheckIssue['level'], items: CheckItem[], open: BookOpen, total?: { count: number; minor: Minor }) => {
    if (items.length === 0) return;
    const sum = (pick: (i: CheckItem) => number) => items.reduce((s, i) => s + pick(i), 0);
    issues.push({ code, level, count: total?.count ?? items.length, minor: total?.minor ?? sum((i) => i.minor), items: items.slice(0, MAX_CHECK_ITEMS), open });
  };
  const ledger = (...accountIds: Id[]): BookOpen => ({ type: 'ledger', accountIds, from: null, to: asOf });
  const until = { period: { to: asOf } };

  // ── Movimientos y cargos sin clasificar ──
  const loose = cells.contra.filter((c) => (c.kind === 'income' || c.kind === 'expense') && c.categoryId === null && c.debt === null && !c.counted);
  type Loose = ReadonlyArray<Pick<(typeof loose)[number], 'direction' | 'count' | 'amountMinor'>>;
  const bySide = (list: Loose): CheckItem[] =>
    (['in', 'out'] as const).flatMap((d) => {
      const side = list.filter((c) => c.direction === d);
      const account = chart.system(d === 'in' ? 'unclassified_in' : 'unclassified_out');
      if (side.length === 0) return [];
      return [{ id: account.id, label: account.name, count: side.reduce((s, c) => s + c.count, 0), minor: side.reduce((s, c) => s + c.amountMinor, 0), open: ledger(account.id) }];
    });
  const addLoose = (code: CheckCode, list: Loose) => {
    const items = bySide(list);
    add(code, 'fix', items, ledger(...items.map((i) => i.id)), { count: items.reduce((s, i) => s + i.count, 0), minor: items.reduce((s, i) => s + i.minor, 0) });
  };
  addLoose('unclassified_movements', loose);

  if (scope.hasDebts) {
    const rows = await tx.all<{ id: string; name: string; n: number; a: number }>(
      `SELECT d.id, d.name, COUNT(*) AS n, SUM(e.amount_minor) AS a FROM debts d CROSS JOIN debt_entries e ON e.debt_id = d.id
         LEFT JOIN invoices i ON i.debt_entry_id = e.id AND i.status = 'issued'
       WHERE d.workspace_id = ? AND e.transaction_id IS NULL AND e.voided_at IS NULL AND e.date <= ? AND COALESCE(i.category_option_id, e.category_option_id) IS NULL
       GROUP BY d.id ORDER BY a DESC, d.id`,
      [scope.workspaceId, asOf],
    );
    const items = rows.map((r): CheckItem => ({ id: r.id, label: r.name, count: Number(r.n), minor: minorOf(r.a), open: { type: 'debts', ids: [r.id] } }));
    add('unclassified_charges', 'fix', items, { type: 'debts', ids: items.map((i) => i.id) }, { count: items.reduce((s, i) => s + i.count, 0), minor: items.reduce((s, i) => s + i.minor, 0) });
  }

  // ── Categorías usadas que no van a ninguna cuenta ──
  const unlinked = new Map<Id, { count: number; minor: Minor }>();
  const note = (id: Id | null, direction: 'in' | 'out', count: number, minor: Minor) => {
    if (id === null || chart.linkOf({ to: 'option', id, direction }, asOf).how !== 'none') return;
    const own = canonicalOf(chart.categories, id);
    const seen = unlinked.get(own) ?? { count: 0, minor: 0 };
    unlinked.set(own, { count: seen.count + count, minor: seen.minor + minor });
  };
  for (const c of cells.contra) if (c.kind === 'income' || c.kind === 'expense') if (!c.counted && !(c.debt !== null && c.principalMinor === c.amountMinor)) note(c.categoryId, c.direction, c.count, c.amountMinor);
  for (const c of cells.debts) note(c.categoryId, c.side === 'owed' ? 'in' : 'out', c.count, c.amountMinor);
  const categoryItems = [...unlinked].map(([id, u]): CheckItem => {
    const c = chart.categories.get(id);
    const optionIds = [id, ...[...chart.categories.values()].filter((o) => o.mergedIntoId === id).map((o) => o.id)];
    return {
      id, label: c?.label ?? '', ...u,
      open: c === undefined ? ledger(chart.system('unclassified_in').id, chart.system('unclassified_out').id) : { type: 'movements', filter: { ...until, kinds: ['income', 'expense'], fields: [{ fieldId: c.fieldId, op: 'any_of', optionIds }] } },
    };
  });
  categoryItems.sort((a, b) => b.minor - a.minor);
  add('category_unlinked', 'fix', categoryItems, { type: 'links', source: 'option', ids: categoryItems.map((i) => i.id) });

  if (loose.some((c) => c.vatMinor !== 0 || c.withheldMinor !== 0)) addLoose('tax_without_category', await readTaxedLoose(tx, scope, asOf));

  // ── Deudas y facturas ──
  const short = settlements.filter((s) => s.as === 'paid' && s.balanceMinor > 0 && s.date <= asOf);
  // Si lo que falta es lo que se retuvo al pagar, está en su impuesto: no se perdió nada (misma regla que debts.settle).
  const withheld = short.length === 0 ? new Map<Id, Minor>() : await readWithheld(tx, short.map((s) => s.debtId));
  const half = short.filter((s) => s.balanceMinor > (withheld.get(s.debtId) ?? 0));
  add('debt_settled_with_balance', 'fix', half.map((s) => ({ id: s.debtId, label: s.name, count: 1, minor: s.balanceMinor, open: { type: 'debts', ids: [s.debtId] } })), { type: 'debts', ids: half.map((s) => s.debtId) });
  const over = scope.hasDebts ? (await loadDebts(tx, { workspaceId: scope.workspaceId, includeSettled: false })).filter((d) => d.balanceMinor < 0) : [];
  add('debt_overpaid', 'review', over.map((d) => ({ id: d.id, label: d.name, count: 1, minor: -d.balanceMinor, open: { type: 'debts', ids: [d.id] } })), { type: 'debts', ids: over.map((d) => d.id) });
  const orphans = await tx.all<{ id: string; number: number; total: number }>(
    `SELECT i.id, i.number, i.total_minor AS total FROM invoices i LEFT JOIN debt_entries e ON e.id = i.debt_entry_id
     WHERE i.workspace_id = ? AND i.kind = 'invoice' AND i.status = 'issued' AND i.issue_date <= ? AND i.total_minor > 0 AND (e.id IS NULL OR e.voided_at IS NOT NULL) ORDER BY i.number`,
    [scope.workspaceId, asOf],
  );
  add('invoice_without_charge', 'fix', orphans.map((i) => ({ id: i.id, label: String(i.number), count: 1, minor: minorOf(i.total), open: { type: 'invoices', ids: [i.id] } })), { type: 'invoices', ids: orphans.map((i) => i.id) });

  // Un asiento en por cobrar o por pagar las separa de la suma de las deudas.
  const touched = (['receivable', 'payable'] as const).flatMap((key): CheckItem[] => {
    const account = chart.system(key);
    const lines = cells.journal.filter((c) => c.ledgerAccountId === account.id);
    if (lines.length === 0) return [];
    return [{ id: account.id, label: account.name, count: lines.reduce((s, c) => s + c.count, 0), minor: Math.abs(lines.reduce((s, c) => s + c.debitMinor - c.creditMinor, 0)), open: ledger(account.id) }];
  });
  add('control_adjusted', 'review', touched, ledger(...touched.map((i) => i.id)));

  // ── Saldos que no cuadran con lo que es la cuenta ──
  const balances = new Map<Id, Minor>();
  for (const c of cells.money) balances.set(c.accountId, (balances.get(c.accountId) ?? 0) + (c.direction === 'in' ? c.amountMinor : -c.amountMinor));
  const cards = [...chart.money.values()].filter((m) => m.type === 'card' && (balances.get(m.id) ?? 0) > 0);
  add('card_in_favor', 'review', cards.map((m) => ({ id: m.id, label: m.name, count: 1, minor: balances.get(m.id)!, open: { type: 'movements', filter: { ...until, accountIds: [m.id] } } })), { type: 'money_accounts', ids: cards.map((m) => m.id) });

  const byJournal = new Map<Id, Minor>();
  for (const c of cells.journal) byJournal.set(c.ledgerAccountId, (byJournal.get(c.ledgerAccountId) ?? 0) + c.debitMinor - c.creditMinor);
  const contrary = chart.accounts.filter((a) => {
    const net = netOf(sums.get(a.id));
    if (net === 0 || net > 0 === isDebitNature(a) || TWO_SIDED_KEYS.has(a.systemKey ?? '')) return false;
    if (a.systemKey === 'receivable' || a.systemKey === 'payable') return false; // ya lo dicen debt_overpaid y control_adjusted
    if (cards.some((m) => a.moneyAccountIds.includes(m.id)) || isHeld(chart, a)) return false; // en un san, deber es lo normal después de cobrar
    // Si solo tiene asientos, alguien lo quiso así.
    return net !== (byJournal.get(a.id) ?? 0) || isEngineKey(a.systemKey);
  });
  add('contrary_balance', 'review', contrary.map((a) => ({ id: a.id, label: `${a.code} ${a.name}`, count: 1, minor: Math.abs(netOf(sums.get(a.id))), open: ledger(a.id) })), ledger(...contrary.map((a) => a.id)));

  const misplaced = [...chart.money.values()].filter((m) => chart.resolve({ to: 'money', id: m.id }, asOf).class !== (m.type === 'card' ? 'liability' : 'asset'));
  add('class_mismatch', 'fix', misplaced.map((m) => ({ id: m.id, label: m.name, count: 1, minor: Math.abs(balances.get(m.id) ?? 0), open: { type: 'links', source: 'account', ids: [m.id] } })), { type: 'links', source: 'account', ids: misplaced.map((m) => m.id) });

  return { workspaceId: scope.workspaceId, asOf, currency: books.workspace.currency, ready: !issues.some((i) => i.level === 'fix'), issues };
}
