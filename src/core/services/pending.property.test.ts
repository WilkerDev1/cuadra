// Una cifra, un número: para libros al azar, lo que dice la cartera, lo que dice la lista de cierre y lo que suma la lista
// que se abre desde ahí son lo mismo. Lo que falta de comprobantes y categorías se compara además con una cuenta hecha aparte.
import { afterEach, expect, it } from 'vitest';
import { attentionFilter } from '../../app/data/attention';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { createRng, type Rng } from '../demo/prng';
import type { AttentionItem, Id, Minor } from '../types';
import type { CloseStepKey } from './month-close';

const AT = '2026-01-01T00:00:00.000Z';
let h: TestCuadra;
afterEach(() => h.driver.close());

interface Expected {
  ws: Id;
  isClient: boolean;
  /** Hasta dónde está cerrado. */
  from: string;
  loose: Array<{ date: string; net: Minor }>;
  receipts: Array<{ date: string; out: Minor }>;
  questions: number;
}

async function book(r: Rng, n: number): Promise<Expected> {
  const run = (sql: string, params: Array<string | number | null>) => h.driver.run(sql, params);
  const ws = (await h.cuadra.workspaces.create({ name: `Libro ${n}` })).value.id;
  const isClient = r.chance(0.7);
  if (isClient) {
    await run("INSERT INTO fiscal_profiles (workspace_id, legal_name, person, regime, size, billing, has_employees, created_at, updated_at) VALUES (?, 'X', 'company', 'ordinary', 'small', 'paper', ?, ?, ?)", [ws, r.int(0, 1), AT, AT]);
  }
  const accounts: Id[] = [];
  for (const type of ['cash', 'bank', 'card', 'bank'] as const) {
    if (r.chance(0.8)) accounts.push((await h.cuadra.accounts.create({ workspaceId: ws, name: `${type} ${accounts.length}`, type })).value.id);
  }
  if (accounts.length === 0) accounts.push((await h.cuadra.accounts.create({ workspaceId: ws, name: 'Caja', type: 'cash' })).value.id);
  const category = r.chance(0.85) ? (await h.cuadra.fields.create({ workspaceId: ws, label: 'Categoría', type: 'list', role: 'category', options: [{ label: 'Normal' }, { label: 'Del 606' }] })).value : null;
  const [plain, reported] = category?.options.map((o) => o.id) ?? [];
  if (reported !== undefined) await run('INSERT INTO option_fiscal (option_id, purchase_type, updated_at) VALUES (?, 2, ?)', [reported, AT]);
  const [vat, held] = [h.ids.next(), h.ids.next()];
  for (const [id, kind] of [[vat, 'vat'], [held, 'withholding']] as const) {
    await run('INSERT INTO taxes (id, workspace_id, name, kind, rate_bp, created_at, updated_at) VALUES (?, ?, ?, ?, 1800, ?, ?)', [id, ws, kind, kind, AT, AT]);
  }

  const out: Expected = { ws, isClient, from: '', loose: [], receipts: [], questions: 0 };
  const ids: Id[] = [];
  const day = () => `2026-0${r.int(3, 6)}-${String(r.int(1, 28)).padStart(2, '0')}`;
  for (let i = 0; i < r.int(0, 40); i += 1) {
    const kind = r.chance(0.6) ? 'expense' : 'income';
    const amountMinor = r.int(1, 90_000);
    const date = day();
    const option = category === null || r.chance(0.3) ? undefined : r.chance(0.5) ? plain : reported;
    const tax = r.chance(0.3) ? vat : r.chance(0.2) ? held : null;
    const id = (await h.cuadra.transactions.create({
      accountId: r.pick(accounts), kind, amountMinor, date, description: `Movimiento ${i}`,
      ...(option === undefined ? {} : { values: { [category!.id]: { type: 'list', optionId: option } } }),
    })).value.id;
    ids.push(id);
    if (tax !== null) await run('INSERT INTO transaction_taxes (transaction_id, tax_id, base_minor, amount_minor) VALUES (?, ?, 100, 18)', [id, tax]);
    // Con número, «No tiene» y anulado: los dos primeros contestan.
    const paper = r.chance(0.4) ? r.pick(['number', 'none', 'voided'] as const) : null;
    if (paper !== null && kind === 'expense') {
      const voucher = h.ids.next();
      await run("INSERT INTO vouchers (id, workspace_id, side, number, doc_date, report_month, created_at, updated_at, voided_at) VALUES (?, ?, 'received', ?, ?, ?, ?, ?, ?)", [
        voucher, ws, paper === 'none' ? null : `B01${String(i).padStart(8, '0')}`, date, date.slice(0, 7), AT, AT, paper === 'voided' ? AT : null,
      ]);
      await run('INSERT INTO voucher_links (id, voucher_id, transaction_id, created_at) VALUES (?, ?, ?, ?)', [h.ids.next(), voucher, id, AT]);
    }
    if (r.chance(0.1)) {
      await h.cuadra.transactions.void(id, 'Prueba');
      continue;
    }
    if (category !== null && option === undefined) out.loose.push({ date, net: kind === 'income' ? amountMinor : -amountMinor });
    if (kind === 'expense' && (tax === vat || option === reported && option !== undefined) && paper !== 'number' && paper !== 'none') out.receipts.push({ date, out: amountMinor });
  }
  for (const a of accounts) {
    if (r.chance(0.4)) {
      const status = r.pick(['open', 'done'] as const);
      await run("INSERT INTO statements (id, workspace_id, account_id, source, through_date, closing_minor, status, done_at, created_at, updated_at) VALUES (?, ?, ?, 'manual', ?, 0, ?, ?, ?, ?)", [
        h.ids.next(), ws, a, day(), status, status === 'done' ? AT : null, AT, AT,
      ]);
    }
  }
  for (let i = 0; i < r.int(0, 3) && ids.length > 0; i += 1) {
    const q = (await h.cuadra.questions.ask({ workspaceId: ws, transactionIds: [r.pick(ids)], text: `¿Qué es? ${i}` })).value;
    if (r.chance(0.4)) await h.cuadra.questions.answer(q.id, { text: 'Hielo' });
    else out.questions += 1;
  }
  if (r.chance(0.3)) {
    await h.cuadra.closings.close(ws, { throughDate: '2026-04-30' });
    out.from = '2026-05-01';
  }
  return out;
}

const listOf = async (ws: Id, item: AttentionItem) => (await h.cuadra.queries.listTransactions(ws, { filter: attentionFilter(item)!, limit: 1 })).totals;

it.each([1, 2, 3, 4, 5, 6, 7, 8])('cartera = cierre = lista (semilla %i)', async (seed) => {
  h = await createTestCuadra({ today: '2026-07-08' });
  const r = createRng(seed);
  const books: Expected[] = [];
  for (let i = 0; i < 4; i += 1) books.push(await book(r, i));

  const rows = new Map((await h.cuadra.clients.portfolio('2026-06')).map((x) => [x.workspaceId, x]));
  expect([...rows.keys()].sort()).toEqual(books.filter((b) => b.isClient).map((b) => b.ws).sort());

  for (const b of books) {
    const { steps } = await h.cuadra.monthClose.review(b.ws, '2026-06-30');
    const step = (key: CloseStepKey) => steps.find((s) => s.key === key);
    const count = (key: CloseStepKey) => step(key)?.count ?? 0;
    const inPeriod = <T extends { date: string }>(xs: T[]) => xs.filter((x) => x.date >= b.from);

    // La cuenta hecha aparte.
    const loose = inPeriod(b.loose);
    const receipts = inPeriod(b.receipts);
    expect([count('categories'), step('categories')?.amountMinor ?? 0]).toEqual([loose.length, loose.reduce((n, x) => n + x.net, 0)]);
    expect([count('receipts'), step('receipts')?.amountMinor ?? 0]).toEqual([receipts.length, receipts.reduce((n, x) => n + x.out, 0)]);
    expect(count('questions')).toBe(b.questions);

    // La lista que abre cada paso de movimientos.
    for (const s of steps.filter((x) => x.amountMinor !== null)) {
      const totals = await listOf(b.ws, s.items[0]!);
      expect([s.key, totals.count, s.key === 'receipts' ? totals.outMinor : totals.netMinor]).toEqual([s.key, s.count, s.amountMinor]);
    }

    const row = rows.get(b.ws);
    if (row !== undefined) {
      expect({ unclassified: row.unclassified, receipts: row.receiptsMissing, questions: row.openQuestions, banks: row.unreconciled, cash: row.uncounted }).toEqual({
        unclassified: count('categories'), receipts: count('receipts'), questions: count('questions'), banks: count('banks'), cash: count('cash'),
      });
    }

    // Claves únicas y estables: con ellas se recuerda lo que ya se dijo.
    const keys = async () => (await h.cuadra.attention.closing(b.ws, { from: b.from === '' ? null : b.from, to: '2026-06-30' })).items.map((i) => i.key);
    const first = await keys();
    expect(new Set(first).size).toBe(first.length);
    expect(await keys()).toEqual(first);
    const asked = (await h.cuadra.attention.list(b.ws)).filter((i) => i.kind === 'question_open');
    expect(asked.reduce((n, i) => n + i.count, 0)).toBe(b.questions);
  }
});
