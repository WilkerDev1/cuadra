import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { booksKit, expense, income, type BooksKit } from '../../test/booksKit';
import {
  accountsFor, balanceBlocks, cashBlocks, chartGroups, checkDraft, emptyLine, fillMissing, fixesOf, halvesOf, hasFigures, incomeBlocks, linkSections, moverOf, shareText, showsBefore, templateDraft, templatesFor, type Draft, type StatementBlock,
} from './model';

const keys = (blocks: readonly StatementBlock[]): string[] => blocks.flatMap((b) => (b.type === 'figure' ? [b.key] : [b.key, ...keys(b.groups).map((k) => `  ${k}`)]));

describe('esqueleto de los estados', () => {
  let k: BooksKit;
  beforeEach(async () => {
    k = await booksKit();
  });
  afterEach(() => k.driver.close());

  it('sin costo no se repiten los ingresos como ganancia bruta', async () => {
    await income(k, 4_000, 'ventas', { date: '2026-05-10' });
    expect(keys(incomeBlocks(await k.cuadra.books.incomeStatement(k.ws)))).toEqual(['income', 'expense', 'net']);
    await expense(k, 1_500, 'mercancia', { date: '2026-05-11' });
    expect(keys(incomeBlocks(await k.cuadra.books.incomeStatement(k.ws)))).toEqual(['income', 'cost', 'gross', 'expense', 'net']);
  });

  it('el balance parte en corriente y no corriente solo cuando hay de los dos', async () => {
    await income(k, 4_000, 'ventas', { date: '2026-05-10' });
    const blocks = balanceBlocks(await k.cuadra.books.balanceSheet(k.ws));
    expect(keys(blocks)).toEqual(['assets', 'liabilities', 'equity', 'both']);
    expect(blocks[0]).toMatchObject({ lines: [{ minor: 4_000 }], total: { minor: 4_000 } });
    const { accounts } = await k.cuadra.books.catalog(k.ws);
    const id = (key: string) => accounts.find((a) => a.systemKey === key)!.id;
    await k.cuadra.books.adjust({ workspaceId: k.ws, date: '2026-05-31', memo: 'Nevera a plazos', lines: [{ ledgerAccountId: id('equipment'), debitMinor: 900 }, { ledgerAccountId: id('loans'), creditMinor: 900 }] });
    const both = balanceBlocks(await k.cuadra.books.balanceSheet(k.ws));
    expect(keys(both)).toEqual(['assets', '  assets.current', '  assets.non_current', 'liabilities', 'equity', 'both']);
    expect(both[0]).toMatchObject({ lines: [], total: { minor: 4_900 } });
  });

  it('el flujo empieza y termina con el dinero que había', async () => {
    await income(k, 4_000, 'ventas', { date: '2026-05-10' });
    const blocks = cashBlocks(await k.cuadra.books.cashFlow(k.ws));
    expect(keys(blocks)).toEqual(['opening', 'operating', 'net', 'closing']);
    expect(blocks.at(-1)).toMatchObject({ rule: 'double', figure: { minor: 4_000 } });
  });

  it('las dos mitades suman lo mismo, y lo que sale en negativo pasa al otro lado', async () => {
    const sum = (list: Array<{ minor: number }>) => list.reduce((n, x) => n + x.minor, 0);
    await income(k, 4_000, 'ventas', { date: '2026-05-10' });
    await expense(k, 1_500, 'mercancia', { date: '2026-05-11' });
    const up = halvesOf(incomeBlocks(await k.cuadra.books.incomeStatement(k.ws)));
    expect(up.map((h) => h.map((x) => [x.key, x.minor, x.strong]))).toEqual([[['income', 4_000, false]], [['cost', 1_500, false], ['net', 2_500, true]]]);
    await expense(k, 9_000, 'mercancia', { date: '2026-05-12' });
    const down = halvesOf(incomeBlocks(await k.cuadra.books.incomeStatement(k.ws)));
    // Faltó: el hueco se pone al lado de lo que entró, y no se celebra.
    expect(down[0].at(-1)).toMatchObject({ key: 'net', minor: 6_500, figure: -6_500, strong: false });
    for (const blocks of [balanceBlocks(await k.cuadra.books.balanceSheet(k.ws)), cashBlocks(await k.cuadra.books.cashFlow(k.ws))]) {
      const [left, right] = halvesOf(blocks);
      expect(sum(left)).toBe(sum(right));
    }
  });

  it('dice qué cuenta explica el cambio, y calla si ninguna pesa', async () => {
    await income(k, 4_000, 'ventas', { date: '2025-05-10' });
    await income(k, 4_100, 'ventas', { date: '2026-05-10' });
    await expense(k, 3_000, 'mercancia', { date: '2026-05-11' });
    const s = await k.cuadra.books.incomeStatement(k.ws, { from: '2026-05-01', to: '2026-05-31', compare: 'last_year' });
    const blocks = incomeBlocks(s);
    expect(moverOf(s.net.changeMinor, blocks)).toMatchObject({ changeMinor: 3_000 });
    expect(moverOf(-20_000, blocks)).toBeNull();
    expect(moverOf(0, blocks)).toBeNull();
  });

  it('las columnas de antes salen solas si hubo algo; pedidas, siempre', async () => {
    await income(k, 4_000, 'ventas', { date: '2026-05-10' });
    const now = incomeBlocks(await k.cuadra.books.incomeStatement(k.ws, { compare: 'previous' }));
    expect([showsBefore(now, null), showsBefore(now, 'last_year'), showsBefore(now, 'none'), hasFigures(now)]).toEqual([false, true, false, true]);
    await income(k, 10, 'ventas', { date: '2025-05-10' });
    expect(showsBefore(incomeBlocks(await k.cuadra.books.incomeStatement(k.ws, { compare: 'last_year' })), null)).toBe(true);
    expect(hasFigures(incomeBlocks(await k.cuadra.books.incomeStatement(k.ws, { from: '2020-01-01', to: '2020-12-31' })))).toBe(false);
  });

  it('lo que hay que arreglar, por dinero, y cada cosa una vez', async () => {
    await expense(k, 300, null);
    await expense(k, 900, 'otros_gastos').catch(() => undefined);
    const { value } = await k.cuadra.fields.addOption(k.categoryField, { label: 'Zzz' });
    k.cat['zzz'] = value.id;
    await expense(k, 5_000, 'zzz');
    const fixes = fixesOf(await k.cuadra.books.check(k.ws));
    expect(fixes.map((f) => [f.code, f.item.label, f.item.minor, f.item.count])).toEqual([
      ['category_unlinked', 'Zzz', 5_000, 1],
      ['unclassified_movements', 'Salidas sin clasificar', 300, 1],
    ]);
  });

  it('a una salida se le ofrecen primero los gastos, y nunca «sin clasificar» ni una cuenta de dinero', async () => {
    const catalog = await k.cuadra.books.catalog(k.ws);
    const out = accountsFor(catalog, 'option_out');
    expect(out[0]?.class).toBe('expense');
    expect(out.some((a) => a.systemKey?.startsWith('unclassified') || a.moneyAccountIds.length > 0)).toBe(false);
    expect(accountsFor(catalog, 'option_in')[0]?.class).toBe('income');
    expect(new Set(accountsFor(catalog, 'account', { card: true }).map((a) => a.class))).toEqual(new Set(['liability']));
  });

  it('el catálogo enseña lo que se usa y dice cuánto calla', async () => {
    const [catalog, links] = [await k.cuadra.books.catalog(k.ws), await k.cuadra.books.links(k.ws)];
    const few = chartGroups(catalog, links, new Set(), false);
    const all = chartGroups(catalog, links, new Set(), true);
    expect(all.reduce((n, g) => n + g.rows.length, 0)).toBe(catalog.accounts.length);
    for (const g of few) expect(g.rows.length + g.hidden).toBe(all.find((a) => a.class === g.class)!.rows.length);
    expect(few.find((g) => g.class === 'income')!.rows.every((r) => r.sources.length > 0)).toBe(true);
    const sections = linkSections(links, null);
    expect(sections.map((s) => s.key)).toEqual(['out', 'in', 'money']);
    expect(linkSections(links, new Set([k.cat['ventas']!]))).toMatchObject([{ key: 'in', rows: [{ label: 'Ventas' }] }]);
  });
});

it('el cambio en tanto por ciento, corto y con su signo', () => {
  expect([0.25, -0.045, 1.234, 0].map((s) => shareText(s, 'es-DO').replace(/\s/g, ' '))).toEqual(['+25%', '−4.5%', '+123%', '0%'].map((s) => s));
});

describe('borrador de un asiento', () => {
  const parse = (text: string) => (/^\d+$/.test(text) ? Number(text) : null);
  const line = (key: number, accountId: string | null, debit: string, credit: string) => ({ ...emptyLine(key), accountId, debit, credit });
  const draft = (lines: Draft['lines'], over: Partial<Draft> = {}): Draft => ({ date: '2026-05-31', memo: 'Depreciación', lines, ...over });

  it('dice cuánto falta y en qué lado mientras se escribe', () => {
    expect(checkDraft(draft([line(1, 'a', '300', ''), emptyLine(2)]), parse)).toMatchObject({ debitMinor: 300, creditMinor: 0, missing: { side: 'credit', minor: 300 } });
    expect(checkDraft(draft([line(1, 'a', '300', ''), line(2, 'b', '', '500')]), parse)).toMatchObject({ missing: { side: 'debit', minor: 200 }, problems: [{ at: 'balance' }] });
    expect(checkDraft(draft([line(1, 'a', '300', ''), line(2, 'b', '', '300')]), parse)).toMatchObject({ missing: null, problems: [], lines: [{ ledgerAccountId: 'a', debitMinor: 300 }, { ledgerAccountId: 'b', creditMinor: 300 }] });
  });
  it('señala lo primero que falta', () => {
    const at = (d: Draft) => checkDraft(d, parse).problems.map((p) => (p.line === undefined ? p.at : `${p.at}:${p.line}`));
    expect(at(draft([], { memo: ' ', date: '' }))).toEqual(['memo', 'date', 'lines']);
    expect(at(draft([line(1, null, '300', ''), line(2, 'b', '', '300')]))).toEqual(['account:1']);
    expect(at(draft([line(1, 'a', '3x', ''), line(2, 'b', '5', '5'), line(3, 'c', '', '')]))).toEqual(['amount:1', 'amount:2', 'amount:3']);
  });
  it('completa en la línea que espera el monto, o en una nueva', () => {
    const missing = { side: 'credit' as const, minor: 300 };
    expect(fillMissing([line(1, 'a', '300', ''), line(2, 'b', '', '')], missing, String, 9)[1]).toMatchObject({ key: 2, accountId: 'b', credit: '300', debit: '' });
    expect(fillMissing([line(1, 'a', '300', '')], missing, String, 9)[1]).toMatchObject({ key: 9, accountId: null, credit: '300' });
  });
});

describe('asientos que ya traen sus dos cuentas', () => {
  let k: BooksKit;
  beforeEach(async () => {
    k = await booksKit();
  });
  afterEach(() => k.driver.close());

  it('cada uno pone la del debe y la del haber del catálogo, sin montos', async () => {
    const { accounts } = await k.cuadra.books.catalog(k.ws);
    const key = (id: string | null) => accounts.find((a) => a.id === id)?.systemKey;
    expect(templatesFor(accounts)).toEqual(['depreciacion', 'nomina', 'itbis']);
    const draft = templateDraft('depreciacion', accounts, '2026-05-31', 'Depreciación de mayo');
    expect(draft).toMatchObject({ date: '2026-05-31', memo: 'Depreciación de mayo' });
    expect(draft.lines.map((l) => [key(l.accountId), l.debit, l.credit])).toEqual([['depreciation', '', ''], ['accumulated_depreciation', '', '']]);
    expect(templateDraft('nomina', accounts, '2026-05-31', '').lines.map((l) => key(l.accountId))).toEqual(['payroll', 'payable']);
    expect(templateDraft('itbis', accounts, '2026-05-31', '').lines.map((l) => key(l.accountId))).toEqual(['vat_payable', 'vat_advance']);
  });

  it('el que no tiene sus cuentas en este catálogo no se ofrece', () => {
    expect(templatesFor([])).toEqual([]);
  });
});

