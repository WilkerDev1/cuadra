// Cada consulta declara las tablas de las que sale: con `staleTime: Infinity`, la que falte deja la pantalla con lo de
// antes. Aquí se ejecutan TODAS contra libros con de todo y se compara lo que leen con lo que dicen.
//
// Si añades una consulta, `tsc` pide su caso en `casesFor`; si añades otro grupo (`…Defs`), lo pide la prueba de abajo.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { def, queryDefs } from '../app/data/queryDefs';
import type { QueryDef } from '../app/data/useCuadraQuery';
import { CLAUDE } from '../core/compose.testkit';
import { businessProfile } from '../core/profile';
import type { Id, IsoDate, TableName, TxFilter } from '../core';
import { auditDefs } from '../features/audit/data';
import { authDefs } from '../features/auth/data';
import { backupDefs } from '../features/backup/data';
import { booksDefs } from '../features/books/data';
import { captureDefs } from '../features/capture/data';
import { closingDefs } from '../features/closing/data';
import { signalDefs } from '../features/signals/data';
import { verifyDefs } from '../features/verify/data';
import { connectionDefs } from '../features/connections/data';
import { ledgerDefs } from '../features/ledger/data';
import { reportsDefs } from '../features/reports/data';
import { reviewDefs } from '../features/review/data';
import { settingsDefs } from '../features/settings/data';
import { taxDefs } from '../features/taxes/data';
import { workspacesDefs } from '../features/workspaces/data';
import { createTestCuadra, type TestCuadra } from './harness';
import { recordTables } from './tablesRead';

const GROUPS = { queryDefs, taxDefs, booksDefs, captureDefs, settingsDefs, ledgerDefs, reviewDefs, closingDefs, signalDefs, verifyDefs, backupDefs, authDefs, workspacesDefs, reportsDefs, auditDefs, connectionDefs };
type Groups = typeof GROUPS;
/** Las llamadas de cada consulta, con los parámetros que cambian lo que lee. `null`: no es una consulta. */
type Cases = { [G in keyof Groups]: { [K in keyof Groups[G]]: Groups[G][K] extends (...args: never[]) => QueryDef<unknown> ? QueryDef<unknown>[] : null } };

/** Las que no dependen de ninguna tabla, con su porqué. */
const NO_TABLES: Readonly<Record<string, string>> = {
  'queryDefs.attachmentFile': 'el contenido de un adjunto no cambia: quitarlo lo saca de la lista',
};
/** Las que no leen la base. */
const NO_READS: ReadonlySet<string> = new Set(['backupDefs.copies']);

interface Space {
  id: Id;
  accounts: Array<{ id: Id; type: string }>;
  /** Movimientos que cubren cada cosa a la que puede estar ligado uno. */
  txs: Id[];
  debts: Id[];
  invoices: Id[];
  contacts: Id[];
  schedules: Id[];
  goals: Id[];
  sans: Id[];
  counts: Id[];
  statements: Id[];
  /** Una línea del banco de cada conciliación. */
  bankLines: Array<{ id: Id; statementId: Id }>;
  closings: Id[];
  codes: string[];
  batches: Id[];
  adjustments: Id[];
  attachments: Id[];
  views: Id[];
  vouchers: Array<{ id: Id; contactId: Id | null }>;
  fields: Array<{ id: Id; role: string | null; options: Array<{ id: Id; label: string }> }>;
  taxes: Id[];
  /** Cuentas de los libros: las de dinero y alguna de categoría. */
  ledgers: Id[];
}

let k: TestCuadra;
let spaces: Space[];
/** Un grupo del asistente con un gasto con comprobante, y su mes marcado como presentado después. */
let assisted: { ws: Id; group: Id };
/** El libro de otro equipo abierto para revisar: solo en él hay algo que devolver. */
let copy: Id;
/** Un programa de fuera conectado: sin él no hay de quién leer lo que salió. */
let connected: Id;

const ids = async (sql: string, ...params: string[]): Promise<Id[]> => (await k.driver.all<{ id: Id }>(sql, params)).map((r) => r.id);

/** Un movimiento de cada clase: ligado a cada tabla que apunta a movimientos, y de cada forma que tiene. */
async function sampleTxs(ws: Id): Promise<Id[]> {
  const linked = ['transaction_taxes', 'transaction_groups', 'attachments', 'debt_entries', 'statement_items', 'schedule_occurrences', 'voucher_links', 'question_items', 'goal_moves', 'san_payments'];
  const found: Id[] = [];
  const columns = async (table: string) => (await k.driver.all<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`)).map((c) => c.name);
  for (const table of [...linked, 'invoice_payments', 'cash_counts']) {
    const column = (await columns(table)).find((c) => c === 'transaction_id' || c === 'adjustment_tx_id');
    if (column === undefined) continue;
    found.push(...(await ids(`SELECT t.id FROM ${table} x JOIN transactions t ON t.id = x.${column} WHERE t.workspace_id = ? LIMIT 2`, ws)));
  }
  for (const where of ["kind = 'opening'", "kind = 'income' AND status = 'active'", "kind = 'expense' AND status = 'active'", "status = 'voided'", 'batch_id IS NOT NULL', 'transfer_group_id IS NOT NULL']) {
    found.push(...(await ids(`SELECT id FROM transactions WHERE workspace_id = ? AND ${where} ORDER BY date DESC LIMIT 1`, ws)));
  }
  return [...new Set(found)];
}

async function space(ws: Id): Promise<Space> {
  const c = k.cuadra;
  const of = (table: string, more = '') => ids(`SELECT id FROM ${table} WHERE workspace_id = ?${more} LIMIT 4`, ws);
  return {
    id: ws,
    accounts: (await c.accounts.list(ws, { includeArchived: true })).map((a) => ({ id: a.id, type: a.type })),
    txs: await sampleTxs(ws),
    debts: [...(await ids('SELECT debt_id AS id FROM debt_entries WHERE transaction_id IS NOT NULL AND debt_id IN (SELECT id FROM debts WHERE workspace_id = ?) LIMIT 2', ws)), ...(await of('debts'))],
    invoices: await of('invoices', ' ORDER BY kind, status'),
    contacts: await ids('SELECT DISTINCT contact_option_id AS id FROM debts WHERE workspace_id = ? AND contact_option_id IS NOT NULL LIMIT 4', ws),
    schedules: await of('schedules'),
    goals: await of('goals'),
    sans: await of('sans'),
    counts: await of('cash_counts'),
    statements: await of('statements'),
    bankLines: await k.driver.all<{ id: Id; statementId: Id }>('SELECT MIN(l.id) AS id, l.statement_id AS statementId FROM statement_lines l JOIN statements s ON s.id = l.statement_id WHERE s.workspace_id = ? GROUP BY l.statement_id LIMIT 4', [ws]),
    closings: await of('period_closings'),
    codes: await ids('SELECT code AS id FROM verification_codes WHERE workspace_id = ? LIMIT 4', ws),
    batches: await of('batches'),
    adjustments: await of('journal_entries'),
    attachments: await of('attachments'),
    views: await of('saved_views'),
    vouchers: await k.driver.all<{ id: Id; contactId: Id | null }>('SELECT id, contact_option_id AS contactId FROM vouchers WHERE workspace_id = ? LIMIT 6', [ws]),
    fields: (await c.fields.list(ws, { includeInactive: true })).map((f) => ({ id: f.id, role: f.role, options: f.options.map((o) => ({ id: o.id, label: o.label })) })),
    taxes: (await c.taxes.list(ws, { includeInactive: true })).map((t) => t.id),
    ledgers: (await c.books.catalog(ws)).accounts.filter((_, i) => i % 5 === 0).slice(0, 6).map((a) => a.id),
  };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const TODAY: IsoDate = '2026-06-15';
const MONTH = '2026-05';
const RANGE = { from: '2026-05-01', to: '2026-05-31' };
const YEAR = { from: '2026-01-01', to: '2026-12-31' };

/** Lo que los datos de ejemplo no traen: adjuntos, preguntas, una conciliación abierta, una compra dividida, una copia. */
async function complete(): Promise<void> {
  const c = k.cuadra;
  const all = (await c.workspaces.list()).map((w) => w.id);
  for (const ws of all) {
    const accounts = (await c.accounts.list(ws)).filter((a) => a.type !== 'card');
    const account = accounts[0]!.id;
    const values = async () => {
      const category = (await c.fields.list(ws)).find((f) => f.role === 'category')!;
      return (kind: 'in' | 'out') => ({ [category.id]: { type: 'list' as const, optionId: category.options.find((o) => o.active && (o.appliesTo === kind || o.appliesTo === 'both'))!.id } });
    };
    const of = await values();
    const split = await c.transactions.createSplit({ accountId: account, kind: 'expense', amountMinor: 90_00, date: TODAY, description: 'Compra repartida de ejemplo', parts: [{ amountMinor: 60_00, values: of('out') }, { amountMinor: 30_00 }] });
    const part = split.value.parts[0]!.id;
    await c.attachments.add(part, [{ name: 'recibo.png', bytes: PNG }]);
    const tx = (await c.transactions.create({ accountId: account, kind: 'expense', amountMinor: 12_00, date: TODAY, description: 'Gasto de ejemplo' })).value.id;
    await c.attachments.add(tx, [{ name: 'foto.png', bytes: PNG }]);
    await c.questions.ask({ workspaceId: ws, transactionIds: [tx], text: '¿Qué fue esto?' });
    const san = (await c.sans.list(ws))[0];
    if (san !== undefined) await c.sans.setPaid(san.id, { round: 1, number: 1, paid: true, on: TODAY });
    const signal = (await c.signals.list(ws))[0];
    if (signal !== undefined) await c.signals.review(signal.key, 'visto');
    const free = accounts.find((a) => a.type === 'cash') ?? accounts.at(-1)!;
    if ((await c.reconciliation.current(free.id)) === null) await c.reconciliation.start({ accountId: free.id, closingMinor: 100_00, throughDate: TODAY });
    const category = (await c.fields.list(ws)).find((f) => f.role === 'category')!;
    await c.budgets.set(ws, { optionId: category.options.find((o) => o.active && o.appliesTo === 'out')!.id, amountMinor: 5_000_00, fromMonth: MONTH });
  }
  await c.settings.setWs(all[0]!, 'capture.kind', 'last');

  const client = await createTestCuadra({ seed: 7 });
  const ws = (await client.cuadra.workspaces.create({ name: 'Libro de un cliente', currency: { code: 'DOP', minorDigits: 2 } })).value.id;
  const account = (await client.cuadra.accounts.create({ workspaceId: ws, name: 'Caja', type: 'cash' })).value.id;
  await client.cuadra.transactions.create({ accountId: account, kind: 'expense', amountMinor: 50_00, date: TODAY, description: 'Gasoil' });
  const book = (await client.cuadra.backup.export({ scope: 'workspace', workspaceId: ws })).blob;
  await client.driver.close();
  copy = (await c.reviews.openBook(book)).workspaceId;
  const noted = (await c.transactions.create({ accountId: account, kind: 'expense', amountMinor: 8_00, date: TODAY, description: 'Anotado al revisar' })).value.id;
  await c.questions.ask({ workspaceId: copy, transactionIds: [noted], text: '¿Es del negocio?' });
}

function casesFor(): Cases {
  const each = (make: (w: Space) => QueryDef<unknown> | QueryDef<unknown>[]): QueryDef<unknown>[] => spaces.flatMap(make);
  const forTx = (make: (w: Space, id: Id) => QueryDef<unknown>) => each((w) => w.txs.map((id) => make(w, id)));
  const forAccount = (make: (w: Space, id: Id) => QueryDef<unknown>) => each((w) => w.accounts.map((a) => make(w, a.id)));
  const field = (w: Space, role: string) => w.fields.find((f) => f.role === role)!;
  /** Cada filtro puede sumar tablas a la consulta. */
  const filters = (w: Space): TxFilter[] => {
    const category = field(w, 'category');
    const one = (make: (id: Id) => TxFilter, from: Id[]): TxFilter[] => from.slice(0, 1).map(make);
    return [
      {},
      { status: 'all', period: { preset: 'all' } },
      { period: { preset: 'this_month' } }, // con periodo, lee cuándo empieza el mes
      { period: { preset: 'this_week' } },
      { text: 'compra', kinds: ['expense'], amount: { min: 1 } },
      { taxIds: w.taxes.slice(0, 1) },
      { reconciled: false },
      { reconciled: true },
      { hasAttachment: true },
      { incomplete: true },
      { receiptMissing: true },
      { fields: [{ fieldId: category.id, op: 'any_of', optionIds: [category.options[0]!.id] }] },
      { accountIds: w.accounts.slice(0, 1).map((a) => a.id), ids: w.txs },
      ...one((debtId) => ({ debtId }), w.debts),
      ...one((invoiceId) => ({ invoiceId }), w.invoices),
      ...one((scheduleId) => ({ scheduleId }), w.schedules),
      ...one((batchId) => ({ batchId }), w.batches),
      ...one((statementId) => ({ statementId }), w.statements),
      ...one((groupId) => ({ groupId }), w.txs),
      ...one((ledgerAccountId) => ({ ledgerAccountId }), w.ledgers),
    ];
  };
  const groupings = (w: Space) => [
    { by: 'period' as const, unit: 'month' as const },
    { by: 'account' as const },
    { by: 'kind' as const },
    ...w.fields.slice(0, 4).map((f) => ({ by: 'field' as const, fieldId: f.id })),
  ];
  const refs = (w: Space) =>
    [
      ...w.txs.map((id) => ({ type: 'movement' as const, id })),
      ...w.accounts.map((a) => ({ type: 'account' as const, id: a.id })),
      ...w.batches.map((id) => ({ type: 'batch' as const, id })),
      ...w.contacts.map((id) => ({ type: 'contact' as const, id })),
      ...w.debts.map((id) => ({ type: 'debt' as const, id })),
      ...w.invoices.map((id) => ({ type: 'invoice' as const, id })),
      ...w.statements.map((id) => ({ type: 'statement' as const, id })),
      ...w.goals.map((id) => ({ type: 'goal' as const, id })),
      ...w.closings.map((id) => ({ type: 'closing' as const, id })),
      ...w.counts.map((id) => ({ type: 'count' as const, id })),
      ...w.adjustments.map((id) => ({ type: 'journal' as const, id })),
      ...w.views.map((id) => ({ type: 'view' as const, id })),
      ...w.ledgers.slice(0, 2).map((id) => ({ type: 'ledger_account' as const, id })),
      ...field(w, 'category').options.slice(0, 2).map((o) => ({ type: 'category' as const, id: o.id, fieldId: field(w, 'category').id })),
    ];
  const range = { from: RANGE.from, to: RANGE.to };
  const view = (w: Space) => ({ accountIds: w.ledgers.slice(0, 3), from: YEAR.from, to: YEAR.to, cashOnly: false, loans: false });
  const draft = (w: Space) => ({ accountId: w.accounts[0]!.id, kind: 'expense' as const, amountMinor: 12_00, date: TODAY, description: 'Gasto de ejemplo' });

  return {
    queryDefs: {
      workspaces: [queryDefs.workspaces(), queryDefs.workspaces({ includeArchived: true })],
      demoPending: [queryDefs.demoPending()],
      workspace: each((w) => queryDefs.workspace(w.id)),
      spaceProfile: each((w) => queryDefs.spaceProfile(w.id)),
      accounts: each((w) => [queryDefs.accounts(w.id), queryDefs.accounts(w.id, { includeArchived: true, asOf: RANGE.to })]),
      accountsOverview: each((w) => queryDefs.accountsOverview(w.id)),
      search: each((w) => [{ text: 'luz' }, { text: 'a 500' }, { text: 'caja 2 marzo' }, { text: 'de', only: 'contact' as const }].map((input) => queryDefs.search(w.id, input))),
      searchRecent: each((w) =>
        queryDefs.searchRecent(w.id, [
          ...w.txs.slice(0, 3).map((id) => ({ kind: 'transaction' as const, id })),
          ...w.contacts.slice(0, 2).map((id) => ({ kind: 'contact' as const, id })),
          { kind: 'account', id: w.accounts[0]!.id },
          ...w.debts.slice(0, 1).map((id) => ({ kind: 'debt' as const, id })),
          ...w.invoices.slice(0, 1).map((id) => ({ kind: 'invoice' as const, id })),
          ...w.schedules.slice(0, 1).map((id) => ({ kind: 'schedule' as const, id })),
          ...w.goals.slice(0, 1).map((id) => ({ kind: 'goal' as const, id })),
          ...w.sans.slice(0, 1).map((id) => ({ kind: 'san' as const, id })),
          ...w.views.slice(0, 1).map((id) => ({ kind: 'report' as const, id })),
        ]),
      ),
      searchFrequent: each((w) => queryDefs.searchFrequent(w.id)),
      searchDue: each((w) => w.schedules.map((id) => queryDefs.searchDue(w.id, id, TODAY))),
      namesakes: each((w) => [null, TODAY].map((day) => queryDefs.namesakes(w.id, { name: 'luz', kind: 'expense', day }))),
      archiveCheck: forAccount((w, id) => queryDefs.archiveCheck(w.id, id)),
      cashExpected: forAccount((w, id) => queryDefs.cashExpected(w.id, id)),
      cashCompare: each((w) => w.accounts.filter((a) => a.type !== 'card').flatMap((a) => [queryDefs.cashCompare(w.id, a.id, 100), queryDefs.cashCompare(w.id, a.id, 100_000_00)])),
      cashExplain: forAccount((w, id) => queryDefs.cashExplain(w.id, id, -100_00)),
      cashDeposit: forAccount((w, id) => queryDefs.cashDeposit(w.id, id)),
      cashCount: each((w) => w.counts.map((id) => queryDefs.cashCount(w.id, id))),
      cashCounts: forAccount((w, id) => queryDefs.cashCounts(w.id, id)),
      statement: each((w) => w.statements.map((id) => queryDefs.statement(w.id, id))),
      statementCandidates: each((w) => w.bankLines.flatMap((l) => ['', 'luz 12'].map((text) => queryDefs.statementCandidates(w.id, l.statementId, l.id, { text, limit: 40 })))),
      openStatement: forAccount((w, id) => queryDefs.openStatement(w.id, id)),
      statements: forAccount((w, id) => queryDefs.statements(w.id, id)),
      relations: each((w) => refs(w).map((ref) => queryDefs.relations(w.id, ref))),
      balances: each((w) => [queryDefs.balances(w.id), queryDefs.balances(w.id, { asOf: RANGE.to })]),
      balanceSeries: each((w) => queryDefs.balanceSeries(w.id, { period: range, unit: 'day' })),
      fields: each((w) => queryDefs.fields(w.id, { includeInactive: true })),
      fieldDimensions: each((w) => queryDefs.fieldDimensions(w.id)),
      formSchema: each((w) => (['income', 'expense', 'transfer'] as const).map((kind) => queryDefs.formSchema(w.id, kind))),
      captureDefaults: each((w) => queryDefs.captureDefaults(w.id)),
      transactions: each((w) => [...filters(w).map((f) => queryDefs.transactions(w.id, f)), queryDefs.transactions(w.id, {}, { sort: { by: 'amount', dir: 'asc' }, limit: 5 })]),
      transactionsInfinite: each((w) => filters(w).map((f) => queryDefs.transactionsInfinite(w.id, f, { limit: 20 }))),
      transactionsByDay: each((w) => filters(w).map((f) => queryDefs.transactionsByDay(w.id, f, { limit: 20 }))),
      transaction: forTx((w, id) => queryDefs.transaction(w.id, id)),
      splitOf: forTx((w, id) => queryDefs.splitOf(w.id, id)),
      voucherOf: forTx((w, id) => queryDefs.voucherOf(w.id, id)),
      companionsOf: forTx((w, id) => queryDefs.companionsOf(w.id, id)),
      allTaxes: each((w) => queryDefs.allTaxes(w.id)),
      transactionHistory: forTx((w, id) => queryDefs.transactionHistory(w.id, id)),
      totals: each((w) => filters(w).map((f) => queryDefs.totals(w.id, f))),
      summary: each((w) => [...groupings(w).map((groupBy) => queryDefs.summary(w.id, { filter: {}, groupBy, split: { by: 'account' } })), ...filters(w).map((f) => queryDefs.summary(w.id, { filter: f, groupBy: { by: 'kind' } }))]),
      rhythm: each((w) => filters(w).map((f) => queryDefs.rhythm(w.id, f))),
      rhythmSplit: each((w) => filters(w).map((f) => queryDefs.rhythmSplit(w.id, f, { by: 'field', fieldId: field(w, 'category').id }))),
      home: each((w) => [queryDefs.home(w.id), queryDefs.home(w.id, { month: MONTH })]),
      dashboard: each((w) => [queryDefs.dashboard(w.id), queryDefs.dashboard(w.id, { months: 6 })]),
      attention: each((w) => queryDefs.attention(w.id)),
      waiting: [queryDefs.waiting(spaces[0]!.id)],
      budget: each((w) => [queryDefs.budget(w.id), queryDefs.budget(w.id, MONTH)]),
      goals: each((w) => [queryDefs.goals(w.id), queryDefs.goals(w.id, { includeClosed: true, accountId: w.accounts[0]!.id })]),
      budgetProposal: each((w) => queryDefs.budgetProposal(w.id, '2026-06')),
      goalsOverview: each((w) => queryDefs.goalsOverview(w.id)),
      goal: each((w) => w.goals.map((id) => queryDefs.goal(w.id, id))),
      attachments: forTx((w, id) => queryDefs.attachments(w.id, id)),
      attachmentUsage: [queryDefs.attachmentUsage()],
      attachmentFile: each((w) => w.attachments.map((id) => queryDefs.attachmentFile(w.id, id))),
      views: each((w) => (['filter', 'summary', 'report'] as const).map((kind) => queryDefs.views(w.id, kind))),
      audit: each((w) => queryDefs.audit(w.id, { limit: 50 })),
      // Un grupo con un gasto con comprobante y su mes presentado después: es lo que más lee.
      undoOutlook: [queryDefs.undoOutlook(assisted.ws, assisted.group)],
      bookCopy: each((w) => queryDefs.bookCopy(w.id)),
      reviewDraft: [queryDefs.reviewDraft(copy)],
      questionCounts: each((w) => queryDefs.questionCounts(w.id)),
      anyQuestion: each((w) => queryDefs.anyQuestion(w.id)),
      closing: each((w) => queryDefs.closing(w.id)),
      closingSuggestion: each((w) => queryDefs.closingSuggestion(w.id)),
      moduleUsage: each((w) => queryDefs.moduleUsage(w.id)),
      profile: each((w) => queryDefs.profile(w.id)),
      profilePreview: each((w) => queryDefs.profilePreview(w.id, businessProfile(), ['san', 'goals'])),
      setupTasks: each((w) => queryDefs.setupTasks(w.id)),
      payday: each((w) => [queryDefs.payday(w.id), queryDefs.payday(w.id, 30)]),
      schedules: each((w) => queryDefs.schedules(w.id)),
      schedule: each((w) => w.schedules.map((id) => queryDefs.schedule(w.id, id))),
      agenda: each((w) => queryDefs.agenda(w.id, { from: '2026-06-01', to: '2026-07-31' })),
      scheduleIdeas: each((w) => queryDefs.scheduleIdeas(w.id)),
      noted: each((w) => queryDefs.noted(w.id)),
      settled: each((w) => queryDefs.settled(w.id, { from: '2026-05-01', to: '2026-06-30' })),
      forecast: each((w) => [queryDefs.forecast(w.id, { days: 30 }), ...w.schedules.slice(0, 1).map((scheduleId) => queryDefs.forecast(w.id, { days: 90, trying: { scheduleId, amountMinor: 1_00 } }))]),
      monthlyFixed: each((w) => queryDefs.monthlyFixed(w.id)),
      openDebts: each((w) => [queryDefs.openDebts(w.id, 'owe'), queryDefs.openDebts(w.id, 'owed')]),
      allocation: each((w) => [queryDefs.allocation(w.id), ...w.txs.slice(0, 2).map((id) => queryDefs.allocation(w.id, id))]),
      subscriptions: each((w) => queryDefs.subscriptions(w.id)),
      subscriptionIdeas: each((w) => queryDefs.subscriptionIdeas(w.id)),
      smallSpend: each((w) => queryDefs.smallSpend(w.id, range)),
      sans: each((w) => queryDefs.sans(w.id, { includeClosed: true })),
      san: each((w) => w.sans.map((id) => queryDefs.san(w.id, id))),
      contacts: each((w) => [queryDefs.contacts(w.id), queryDefs.contacts(w.id, { side: 'owed', text: 'a' })]),
      contact: each((w) => w.contacts.map((id) => queryDefs.contact(w.id, id))),
      peopleOutlook: each((w) => [queryDefs.peopleOutlook(w.id)]),
      contactHabits: each((w) => w.contacts.map((id) => queryDefs.contactHabits(w.id, id))),
      contactStatement: each((w) => w.contacts.map((id) => queryDefs.contactStatement(w.id, id))),
      contactDuplicates: each((w) => queryDefs.contactDuplicates(w.id)),
      debts: each((w) => [queryDefs.debts(w.id), queryDefs.debts(w.id, { side: 'owed', includeSettled: true })]),
      debtOutlook: each((w) => queryDefs.debtOutlook(w.id)),
      debt: each((w) => w.debts.map((id) => queryDefs.debt(w.id, id))),
      debtTotals: each((w) => queryDefs.debtTotals(w.id)),
      invoices: each((w) => [queryDefs.invoices(w.id), queryDefs.invoices(w.id, { text: 'a', limit: 5 })]),
      invoiceOutlook: each((w) => [queryDefs.invoiceOutlook(w.id), queryDefs.invoiceOutlook(w.id, w.contacts[0] === undefined ? {} : { contactId: w.contacts[0] })]),
      invoice: each((w) => w.invoices.map((id) => queryDefs.invoice(w.id, id))),
      invoiceDocument: each((w) => w.invoices.map((id) => queryDefs.invoiceDocument(w.id, id))),
      invoiceDefaults: each((w) => (['invoice', 'quote', 'credit_note'] as const).map((kind) => queryDefs.invoiceDefaults(w.id, { kind, date: TODAY, contactId: w.contacts[0] ?? null }))),
      invoiceLines: each((w) => queryDefs.invoiceLines(w.id, { contactId: null, limit: 10 })),
      taxes: each((w) => queryDefs.taxes(w.id)),
      entityHistory: each((w) => [...w.txs.slice(0, 2).map((id) => queryDefs.entityHistory(w.id, 'transaction', id)), ...w.accounts.slice(0, 1).map((a) => queryDefs.entityHistory(w.id, 'account', a.id))]),
      card: each((w) => w.accounts.filter((a) => a.type === 'card').map((a) => queryDefs.card(w.id, a.id))),
      setting: [queryDefs.setting('theme'), queryDefs.setting('capture.systemKeyboard')],
      workspaceSetting: each((w) => [queryDefs.workspaceSetting(w.id, 'home.cards'), queryDefs.workspaceSetting(w.id, 'capture.required')]),
    },
    taxDefs: {
      profile: each((w) => taxDefs.profile(w.id)),
      start: each((w) => taxDefs.start(w.id)),
      next: each((w) => taxDefs.next(w.id)),
      outlook: each((w) => taxDefs.outlook(w.id, {}, MONTH)),
      month: each((w) => taxDefs.month(w.id, MONTH)),
      documents: each((w) => taxDefs.documents(w.id, MONTH)),
      filings: each((w) => (['606', '607', 'it1'] as const).map((o) => taxDefs.filings(w.id, o, MONTH))),
      preview: each((w) => (['606', '607', '608', '609'] as const).map((form) => taxDefs.preview(w.id, form, MONTH))),
      ir17: each((w) => taxDefs.ir17(w.id, MONTH)),
      consumers: each((w) => taxDefs.consumers(w.id, MONTH)),
      categories: each((w) => taxDefs.categories(w.id)),
      paper: forTx((w, id) => taxDefs.paper(w.id, id)),
      voucher: each((w) => w.vouchers.map((v) => taxDefs.voucher(w.id, v.id, v.contactId ?? w.contacts[0] ?? null))),
      newReceipts: each((w) => taxDefs.newReceipts(w.id, w.contacts)),
      sequences: each((w) => taxDefs.sequences(w.id)),
    },
    booksDefs: {
      income: each((w) => [booksDefs.income(w.id, YEAR, 'none'), booksDefs.income(w.id, YEAR, 'previous')]),
      balance: each((w) => booksDefs.balance(w.id, YEAR, 'previous', '2025-12-31')),
      cash: each((w) => booksDefs.cash(w.id, YEAR, 'last_year')),
      trial: each((w) => booksDefs.trial(w.id, YEAR)),
      pack: null,
      check: each((w) => booksDefs.check(w.id, YEAR)),
      catalog: each((w) => booksDefs.catalog(w.id)),
      links: each((w) => booksDefs.links(w.id)),
      issued: each((w) => booksDefs.issued(w.id)),
      closed: each((w) => booksDefs.closed(w.id)),
      adjustments: each((w) => booksDefs.adjustments(w.id, YEAR)),
      adjustment: each((w) => w.adjustments.map((id) => booksDefs.adjustment(w.id, id))),
      journal: each((w) => booksDefs.journal(w.id, YEAR)),
      ledger: each((w) => [booksDefs.ledger(w.id, view(w)), booksDefs.ledger(w.id, { ...view(w), cashOnly: true, loans: true })]),
    },
    captureDefs: {
      check: each((w) => captureDefs.check(w.id, draft(w), w.txs[0])),
      suggest: each((w) => captureDefs.suggest(w.id, 'co', 'expense')),
      fill: each((w) => captureDefs.fill(w.id)),
      optionCounts: each((w) => captureDefs.optionCounts(w.id, field(w, 'category').id, 'expense')),
      duplicate: each((w) => w.txs.filter((_, i) => i < 8).map((id) => def(['capture.duplicate', w.id, id], captureDefs.duplicate(w.id, id).tables, (c) => captureDefs.duplicate(w.id, id).fn(c).catch(() => null)))),
      reviewCheck: each((w) => captureDefs.reviewCheck(w.id, [draft(w), null])),
      // Uno nuevo, y completar cada lote que haya (los de un extracto no se completan ni se repiten: dan error).
      batchPreview: each((w) =>
        [undefined, ...w.batches].map((batchId) => {
          const d = captureDefs.batchPreview(w.id, { workspaceId: w.id, accountId: w.accounts[0]!.id, kind: 'expense', date: TODAY, ...(batchId === undefined ? {} : { batchId }), rows: [{ amount: '10', description: 'Gasto de ejemplo' }] });
          return def(['capture.batchPreview', w.id, batchId ?? null], d.tables, (c) => d.fn(c).catch(() => null));
        }),
      ),
      batch: each((w) => w.batches.map((id) => captureDefs.batch(w.id, id))),
      batchRepeat: each((w) => w.batches.map((id) => def(['capture.batchRepeat', w.id, id], captureDefs.batchRepeat(w.id, id, TODAY).tables, (c) => captureDefs.batchRepeat(w.id, id, TODAY).fn(c).catch(() => null)))),
      batchRecurring: each((w) => captureDefs.batchRecurring(w.id)),
    },
    settingsDefs: {
      optionUses: each((w) => w.fields.map((f) => settingsDefs.optionUses(w.id, f.id))),
      fieldUsage: each((w) => w.fields.map((f) => settingsDefs.fieldUsage(w.id, f.id))),
      similarOptions: each((w) => settingsDefs.similarOptions(w.id, field(w, 'category').id, 'a')),
      mergePreview: each((w) => settingsDefs.mergePreview(w.id, { id: field(w, 'category').options[0]!.id, fieldId: field(w, 'category').id })),
    },
    ledgerDefs: {
      similar: each((w) => {
        const category = field(w, 'category');
        return w.txs.slice(0, 6).map((id) => ledgerDefs.similar(w.id, id, category.id, { type: 'list', optionId: category.options[0]!.id }));
      }),
      asked: forTx((w, id) => ledgerDefs.asked(w.id, id)),
      bulkPreview: each((w) => [
        ledgerDefs.bulkPreview(w.id, { ids: w.txs }, { set: { [field(w, 'category').id]: { type: 'list', optionId: field(w, 'category').options[0]!.id } } }, false),
        ledgerDefs.bulkPreview(w.id, { filter: { period: { preset: 'this_month' } } }, { move: { op: 'date', date: TODAY } }, true),
        ledgerDefs.bulkPreview(w.id, { ids: w.txs }, { move: { op: 'account', accountId: w.accounts[1]!.id } }, false),
        ledgerDefs.bulkPreview(w.id, { ids: w.txs }, { move: { op: 'taxes', taxIds: w.taxes.slice(0, 1) } }, false),
        ledgerDefs.bulkPreview(w.id, { ids: w.txs }, { move: { op: 'void' } }, false),
      ]),
      filterNames: each((w) => ledgerDefs.filterNames(w.id, { taxIds: w.taxes.slice(0, 1), debtId: w.debts[0], invoiceId: w.invoices[0], scheduleId: w.schedules[0], batchId: w.batches[0] } as TxFilter)),
      batches: each((w) => ledgerDefs.batches(w.id)),
      batch: each((w) => w.batches.map((id) => ledgerDefs.batch(w.id, id))),
    },
    reviewDefs: {
      questions: [...each((w) => reviewDefs.questions(w.id)), reviewDefs.questions(copy)],
      usedOptions: each((w) => reviewDefs.usedOptions(w.id, field(w, 'category').id, 'expense')),
    },
    closingDefs: {
      year: each((w) => closingDefs.year(w.id, null)),
      list: each((w) => closingDefs.list(w.id)),
      get: each((w) => w.closings.map((id) => closingDefs.get(w.id, id))),
      review: each((w) => closingDefs.review(w.id, RANGE.to)),
    },
    signalDefs: { list: each((w) => signalDefs.list(w.id)) },
    verifyDefs: {
      run: each((w) => verifyDefs.run(w.id)),
      check: each((w) => w.codes.map((code) => verifyDefs.check(code))),
      closing: each((w) => w.codes.map((code) => verifyDefs.closing(w.id, code))),
    },
    backupDefs: {
      template: each((w) => backupDefs.template(w.id, ['san', 'invoices'])),
      copies: [backupDefs.copies()],
    },
    authDefs: { noted: each((w) => authDefs.noted(w.id, '2026-06-01T00:00:00.000Z')) },
    workspacesDefs: { portfolio: [workspacesDefs.portfolio(MONTH)] },
    reportsDefs: {
      build: each((w) => (['summary', 'detailed'] as const).map((form) => reportsDefs.build(w.id, k.cuadra.reports.preset(form, YEAR)))),
      issued: each((w) => [reportsDefs.issued(w.id)]),
    },
    auditDefs: { history: each((w) => auditDefs.history(w.id, {}, 50)) },
    connectionDefs: { list: [connectionDefs.list()], outgoing: [connectionDefs.outgoing(connected)] },
  };
}

async function assistedExpense(): Promise<{ ws: Id; group: Id }> {
  const w = spaces.find((x) => x.fields.some((f) => f.role === 'reference') && x.fields.some((f) => f.role === 'contact'))!;
  const field = (role: string) => w.fields.find((f) => f.role === role)!;
  const day = k.clock.today();
  const r = await k.cuadra.compose(CLAUDE, (c) => c.transactions.create({ accountId: w.accounts[0]!.id, kind: 'expense', amountMinor: 118_000, date: day, description: 'Con comprobante', values: { [field('category').id]: { type: 'list', optionId: field('category').options[0]!.id }, [field('reference').id]: { type: 'text', value: 'B0100000991' } } }), { workspaceId: w.id, mode: 'commit', expect: null });
  if (r.status !== 'committed') throw new Error(r.status);
  k.clock.advance(60_000);
  await k.cuadra.fiscal.file(w.id, { obligation: '606', period: day.slice(0, 7) });
  return { ws: w.id, group: r.group };
}

beforeAll(async () => {
  k = await createTestCuadra();
  await k.cuadra.demo.seedAll();
  await complete();
  spaces = [];
  for (const w of await k.cuadra.workspaces.list()) if (w.id !== copy) spaces.push(await space(w.id));
  assisted = await assistedExpense();
  connected = (await k.cuadra.connections.add({ program: 'claude-code', name: 'Claude Code', spaces: [spaces[0]!.id] })).connection.id;
}, 120_000);

describe('las tablas de cada consulta', () => {
  it('los libros de prueba traen de todo, para que se recorran las ramas que dependen de los datos', async () => {
    const tables = ['transaction_taxes', 'transaction_groups', 'attachments', 'debts', 'debt_entries', 'invoices', 'invoice_payments', 'schedules', 'subscriptions', 'card_terms', 'sans', 'san_payments', 'goals', 'goal_moves', 'cash_counts', 'vouchers', 'voucher_links', 'filings', 'fiscal_profiles', 'fiscal_sequences', 'period_closings', 'verification_codes', 'journal_entries', 'budget_lines', 'questions', 'signal_reviews', 'batches', 'saved_views'];
    const empty: string[] = [];
    for (const table of tables) if ((await k.driver.get(`SELECT 1 AS x FROM ${table} LIMIT 1`)) === undefined) empty.push(table);
    expect(empty).toEqual([]);
    expect(await ids("SELECT id FROM statements WHERE status = 'open' LIMIT 1")).toHaveLength(1);
    expect(await ids("SELECT id FROM statements WHERE status = 'done' LIMIT 1")).toHaveLength(1);
  });

  it('cada una declara todo lo que lee: lo que falte deja su pantalla con lo de antes', async () => {
    const cases = casesFor() as Record<string, Record<string, QueryDef<unknown>[] | null>>;
    const read = recordTables(k.driver);
    const missing: Record<string, string[]> = {};
    for (const [group, defs] of Object.entries(GROUPS)) {
      expect(Object.keys(cases[group]!).sort(), group).toEqual(Object.keys(defs).sort());
      for (const [name, calls] of Object.entries(cases[group]!)) {
        const label = `${group}.${name}`;
        if (calls === null) continue;
        expect(calls.length, `${label} no tiene con qué ejecutarse`).toBeGreaterThan(0);
        const left = new Set<TableName>();
        const seen = new Set<string>();
        for (const d of calls) {
          for (const t of await read(() => d.fn(k.cuadra).catch((e: unknown) => Promise.reject(new Error(`${label}: ${String(e)}`))))) {
            seen.add(t);
            if (!d.tables.includes(t as TableName)) left.add(t as TableName);
          }
          if (label in NO_TABLES) expect(d.tables, label).toEqual([]);
          else expect(d.tables.length, label).toBeGreaterThan(0);
        }
        if (!NO_READS.has(label)) expect(seen.size, `${label} no leyó nada`).toBeGreaterThan(0);
        if (left.size > 0 && !(label in NO_TABLES)) missing[label] = [...left].sort();
      }
    }
    expect(missing).toEqual({});
  }, 240_000);
});

const SRC = resolve(import.meta.dirname, '..');
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test(kit)?\./.test(e.name) ? [join(dir, e.name)] : []));
/** Donde se escriben las consultas. */
const isDefinitions = (path: string) => /^(app\/data\/(queryDefs|useCuadraQuery)\.ts|features\/[^/]+\/data\.ts)$/.test(path);

describe('ninguna consulta fuera de la comprobación', () => {
  it('cada grupo `…Defs` está en la lista', async () => {
    const modules = import.meta.glob(['../features/*/data.ts', '../app/data/queryDefs.ts'], { eager: true });
    const found = Object.values(modules).flatMap((m) => Object.entries(m as Record<string, unknown>).filter(([name]) => name.endsWith('Defs')));
    expect(found.map(([name]) => name).sort()).toEqual(Object.keys(GROUPS).sort());
  });

  it('nadie escribe una consulta suelta en un componente', () => {
    const loose: string[] = [];
    for (const file of [...sources(join(SRC, 'app')), ...sources(join(SRC, 'features'))]) {
      const path = relative(SRC, file).split(sep).join('/');
      const code = readFileSync(file, 'utf8');
      // Una clave escrita en la llamada, en cualquier archivo.
      if (/useCuadraQuery(<[^()]*>)?\(\s*\{\s*(key|tables|fn)\b/.test(code)) loose.push(`${path}: useCuadraQuery con la consulta escrita dentro`);
      if (isDefinitions(path)) continue;
      // Fuera de las definiciones, las tablas solo pasan de una definición a la caché.
      if (/\btables\s*:(?!\s*[a-zA-Z]+\.tables\b)/.test(code)) loose.push(`${path}: escribe una lista de tablas`);
      const calls = code.match(/\b(useQuery|useInfiniteQuery|useSuspenseQuery|usePrefetchQuery|useQueries|fetchQuery|prefetchQuery)\s*(<[^()]*>)?\(/g)?.length ?? 0;
      const fed = code.match(/meta:\s*\{\s*tables:\s*[a-zA-Z]+\.tables\b/g)?.length ?? 0;
      if (calls > fed) loose.push(`${path}: pide datos sin las tablas de una definición`);
    }
    expect(loose).toEqual([]);
  });
});
