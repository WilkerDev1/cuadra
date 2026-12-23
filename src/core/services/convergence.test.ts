// La misma cifra sale igual por todos los caminos, en cada libro de ejemplo y en ese mismo libro con de todo encima.
//
// Una pieza nueva añade su fila a FIGURES: el nombre con el que se ve en pantalla y cada camino que la calcula. Si un
// libro no la tiene, la fila devuelve null; la última prueba exige que cada fila se haya mirado en alguno.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { addDays, monthKey, monthRange } from '../dates';
import type { AccountWithBalance, AttentionItem, AttentionKind, DateRange, Field, Id, IsoDate, Minor, TxFilter } from '../types';
import { DUPLICATE_WINDOW_DAYS } from './attention';
import { accountMoney, spaceMoney } from './balances';
import type { DemoProfileId } from './demo';

const TODAY: IsoDate = '2026-11-27';
const MONTH = monthKey(TODAY);
const LAST_MONTH = monthKey(addDays(monthRange(MONTH).from, -1));
const FAR: IsoDate = '2099-12-31';

interface Book {
  h: TestCuadra;
  ws: Id;
  /** Las de la persona, también las archivadas; sin las que guardan un san. */
  accounts: AccountWithBalance[];
  category: Field | undefined;
}
/** Un camino → lo que dice. null: ese libro no tiene la cifra. */
type Paths = Record<string, unknown> | null;

const sum = (values: Iterable<Minor>): Minor => [...values].reduce((s, v) => s + v, 0);
const byId = (pairs: Iterable<readonly [Id, Minor]>) => Object.fromEntries([...pairs].sort(([a], [b]) => (a < b ? -1 : 1)));
const thisMonth = { from: monthRange(MONTH).from, to: TODAY };
/** Los periodos en curso, como los pide la pantalla: con su nombre o con sus fechas enteras. Terminan después de hoy. */
const YEAR = { from: `${TODAY.slice(0, 4)}-01-01`, to: `${TODAY.slice(0, 4)}-12-31` };
const RUNNING: ReadonlyArray<readonly [string, DateRange]> = [['Este mes', { preset: 'this_month' }], ['Este año', { preset: 'this_year' }], ['el año con sus fechas', YEAR], ['Todo', { preset: 'all' }]];
const flow = (t: { inMinor: Minor; outMinor: Minor; netMinor: Minor }) => [t.inMinor, t.outMinor, t.netMinor];
const active = (b: Book) => b.accounts.filter((a) => a.archivedAt === null);
const summaryReport = (b: Book, period: DateRange) => b.h.cuadra.reports.build(b.ws, b.h.cuadra.reports.preset('summary', period));

/** Cuántas cosas de esas clases hay en una lista de pendientes. */
const waiting = (items: readonly AttentionItem[], ...kinds: AttentionKind[]) => sum(items.filter((i) => kinds.includes(i.kind)).map((i) => i.count));

/** Todas las filas de un filtro, página a página. */
async function countRows(b: Book, filter: TxFilter): Promise<number> {
  let n = 0;
  let cursor: string | undefined;
  do {
    const page = await b.h.cuadra.queries.listTransactions(b.ws, { filter, limit: 200, ...(cursor === undefined ? {} : { cursor }) });
    n += page.items.length;
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return n;
}

/** «Te deben» o «Debes» por los demás sitios que lo dicen. */
async function owedBySide(b: Book, side: 'owed' | 'owe'): Promise<Record<string, Minor>> {
  const key = `${side}Minor` as const;
  const people = await b.h.cuadra.contacts.list(b.ws, { includeInactive: true });
  return {
    'total de Deudas': (await b.h.cuadra.debts.totals(b.ws))[key],
    Personas: people.totals[key],
    'cada persona': sum(people.items.map((c) => c[key])) + people.unnamed[key],
    'por antigüedad': (await b.h.cuadra.invoices.aging(b.ws, { side })).totals.totalMinor,
  };
}

/** Saldo de cada cuenta de los libros a una fecha, con el debe en positivo. */
async function bookBalances(b: Book, to: IsoDate): Promise<Map<Id, Minor>> {
  const { rows } = await b.h.cuadra.books.trialBalance(b.ws, { from: null, to });
  return new Map(rows.map((r) => [r.accountId, r.closingDebitMinor - r.closingCreditMinor]));
}
async function systemBalance(b: Book, key: string): Promise<Minor> {
  const account = (await b.h.cuadra.books.catalog(b.ws)).accounts.find((a) => a.systemKey === key)!;
  return (await bookBalances(b, TODAY)).get(account.id) ?? 0;
}

const FIGURES: Record<string, (b: Book) => Promise<Paths>> = {
  // ── Dinero de las cuentas ──
  'Saldo de cada cuenta': async (b) => {
    const { cuadra, driver } = b.h;
    const ids = b.accounts.map((a) => a.id);
    const one = await accountMoney(driver, ids, TODAY);
    const space = await spaceMoney(driver, b.ws, TODAY);
    const rows = await Promise.all(ids.map((id) => cuadra.queries.listTransactions(b.ws, { filter: { accountIds: [id], period: { to: TODAY } }, sort: { by: 'date', dir: 'desc' }, limit: 1 })));
    const report = await summaryReport(b, thisMonth);
    const closing = await cuadra.closings.preview(b.ws, TODAY);
    const mine = new Set(ids);
    const running = await Promise.all(RUNNING.map(async ([name, period]) => {
      const { byAccount } = await summaryReport(b, period);
      return [`informe, ${name}`, byId(ids.map((id) => [id, byAccount.find((l) => l.account.id === id)?.closingMinor ?? 0]))] as const;
    }));
    return {
      ...Object.fromEntries(running),
      cuenta: byId([...one].map(([id, m]) => [id, m.balanceMinor])),
      espacio: byId(space.accounts.filter((m) => mine.has(m.accountId)).map((m) => [m.accountId, m.balanceMinor])),
      Cuentas: byId(b.accounts.map((a) => [a.id, a.balanceMinor])),
      'una cuenta': byId((await Promise.all(ids.map((id) => cuadra.accounts.get(id)))).map((a) => [a.id, a.balanceMinor])),
      consulta: byId(Object.entries((await cuadra.queries.balances(b.ws)).byAccount).filter(([id]) => mine.has(id))),
      'saldo corrido de la última fila': byId(ids.map((id, i) => [id, rows[i]!.items[0]?.runningMinor ?? 0])),
      'informe hasta hoy': byId(ids.map((id) => [id, report.byAccount.find((l) => l.account.id === id)?.closingMinor ?? 0])),
      'cierre hasta hoy': byId(closing.accounts.filter((a) => mine.has(a.accountId)).map((a) => [a.accountId, a.balanceMinor])),
    };
  },
  'Saldo de las cuentas, en Inicio': async (b) => ({
    Cuentas: byId(active(b).map((a) => [a.id, a.balanceMinor])),
    panel: byId((await b.h.cuadra.queries.dashboard(b.ws)).accounts.map((a) => [a.id, a.balanceMinor])),
  }),
  'Lo que espera el arqueo': async (b) => {
    const boxes = active(b).filter((a) => a.type === 'cash');
    if (boxes.length === 0) return null;
    return { Cuentas: boxes.map((a) => a.balanceMinor), arqueo: (await Promise.all(boxes.map((a) => b.h.cuadra.cash.expected(a.id)))).map((e) => e.expectedMinor) };
  },
  'Cuentas en negativo': async (b) => {
    const items = (await b.h.cuadra.attention.list(b.ws)).filter((i) => i.kind === 'account_negative');
    if (items.length === 0) return null;
    return {
      'Pendientes': byId(items.map((i) => [i.ref!.id, i.amountMinor!])),
      Cuentas: byId(active(b).filter((a) => a.isNegative).map((a) => [a.id, a.balanceMinor])),
    };
  },
  'Con lo ya fechado': async (b) => {
    const { cuadra, driver } = b.h;
    const now = await cuadra.queries.balances(b.ws);
    const later = await cuadra.queries.balances(b.ws, { asOf: FAR });
    const money = await spaceMoney(driver, b.ws, TODAY);
    if (later.totalMinor === now.totalMinor) return null;
    return {
      espacio: money.scheduledMinor,
      Cuentas: sum(active(b).map((a) => a.scheduledMinor)),
      panel: (await cuadra.queries.dashboard(b.ws)).balance.scheduledMinor,
      'saldo a fin de los tiempos menos el de hoy': later.totalMinor - now.totalMinor,
    };
  },
  Total: async (b) => {
    const { cuadra, driver } = b.h;
    const panel = await cuadra.queries.dashboard(b.ws);
    const series = await cuadra.queries.balanceSeries(b.ws, { period: thisMonth, unit: 'day' });
    return {
      espacio: (await spaceMoney(driver, b.ws, TODAY)).totalMinor,
      'suma de Cuentas': sum(active(b).map((a) => a.balanceMinor)),
      consulta: (await cuadra.queries.balances(b.ws)).totalMinor,
      'Inicio en el móvil': (await cuadra.queries.home(b.ws)).totalBalanceMinor,
      panel: panel.balance.totalMinor,
      'panel, línea del año': panel.series.totalMinor.at(-1),
      'panel, línea del mes': panel.daily.find((d) => d.date === TODAY)?.balanceMinor,
      'serie diaria': series.at(-1)?.balanceMinor,
      'lista de espacios': (await cuadra.workspaces.list()).find((w) => w.id === b.ws)?.balanceMinor,
      'proyección, hoy': (await cuadra.forecast.get(b.ws, { days: 30 })).startMinor,
    };
  },
  'En cuentas archivadas': async (b) => {
    const archived = b.accounts.filter((a) => a.archivedAt !== null);
    if (archived.length === 0) return null;
    return {
      espacio: (await spaceMoney(b.h.driver, b.ws, TODAY)).archivedMinor,
      'suma de Cuentas': sum(archived.map((a) => a.balanceMinor)),
      consulta: (await b.h.cuadra.queries.balances(b.ws)).archivedMinor,
      panel: (await b.h.cuadra.queries.dashboard(b.ws)).balance.archivedMinor,
    };
  },
  Apartado: async (b) => {
    const goals = await b.h.cuadra.goals.list(b.ws);
    if (goals.length === 0) return null;
    return {
      Apartados: sum(goals.map((g) => g.savedMinor)),
      Cuentas: sum(active(b).map((a) => a.reservedMinor)),
      panel: (await b.h.cuadra.queries.dashboard(b.ws)).balance.reservedMinor,
      proyección: (await b.h.cuadra.forecast.get(b.ws, { days: 30 })).reservedMinor,
    };
  },
  Disponible: async (b) => {
    const { cuadra, driver } = b.h;
    const usable = active(b).filter((a) => a.type !== 'card');
    return {
      espacio: (await spaceMoney(driver, b.ws, TODAY)).availableMinor,
      'suma de Cuentas': sum(usable.map((a) => a.availableMinor ?? Number.NaN)),
      'saldo menos apartado': sum(usable.map((a) => a.balanceMinor - a.reservedMinor)),
      'Inicio en el móvil': (await cuadra.queries.home(b.ws)).availableMinor,
      panel: (await cuadra.queries.dashboard(b.ws)).balance.availableMinor,
      proyección: (await cuadra.forecast.get(b.ws, { days: 30 })).availableMinor,
    };
  },
  'Para gastar hasta que cobres': async (b) => ({
    cobro: (await b.h.cuadra.payday.get(b.ws)).availableMinor,
    'disponible de las cuentas de diario': sum(active(b).filter((a) => a.type !== 'card' && a.type !== 'savings').map((a) => a.availableMinor ?? Number.NaN)),
  }),
  'Lo que debes en cada tarjeta': async (b) => {
    const cards = active(b).filter((a) => a.type === 'card');
    if (cards.length === 0) return null;
    return { Tarjetas: byId((await b.h.cuadra.cards.list(b.ws)).map((c) => [c.accountId, c.owedMinor])), Cuentas: byId(cards.map((a) => [a.id, Math.max(0, -a.balanceMinor)])) };
  },

  // ── Lo que entró y salió ──
  'Entró, Salió y Quedó este mes': async (b) => {
    const { cuadra } = b.h;
    const month = monthRange(MONTH);
    const panel = await cuadra.queries.dashboard(b.ws, { period: month });
    const home = await cuadra.queries.home(b.ws);
    const total = async (by: 'account' | 'kind') => (await cuadra.queries.summarize(b.ws, { filter: { period: month, kinds: ['income', 'expense'] }, groupBy: { by } })).groups;
    const added = (rows: ReadonlyArray<{ inMinor: Minor; outMinor: Minor; netMinor: Minor }>) => [sum(rows.map((r) => r.inMinor)), sum(rows.map((r) => r.outMinor)), sum(rows.map((r) => r.netMinor))];
    const last = home.monthly.at(-1)!;
    return {
      totales: flow(await cuadra.queries.totals(b.ws, { period: month }, { untilToday: true })),
      Movimientos: flow((await cuadra.queries.listTransactions(b.ws, { filter: { period: month }, limit: 1 })).cash),
      'Inicio en el móvil': flow(home.month),
      'Inicio en el móvil, barras': [last.inMinor, last.outMinor, last.inMinor - last.outMinor],
      panel: flow(panel.period.totals),
      'panel, barras del año': flow(panel.flow.at(-1)!),
      'panel, días': added(panel.daily.filter((d) => d.date <= TODAY)),
      'Análisis por cuenta': added(await total('account')),
      'Análisis por tipo': added(await total('kind')),
      'informe hasta hoy': flow((await summaryReport(b, thisMonth)).totals),
      'informe, Este mes': flow((await summaryReport(b, { preset: 'this_month' })).totals),
    };
  },
  'Entró, Salió y Quedó este año': async (b) => {
    const { cuadra } = b.h;
    const filter: TxFilter = { period: { preset: 'this_year' }, kinds: ['income', 'expense'] };
    const report = await summaryReport(b, { preset: 'this_year' });
    const fields = report.byField.map(({ groups }) => [sum(groups.map((g) => g.inMinor)), sum(groups.map((g) => g.outMinor)), sum(groups.map((g) => g.netMinor))]);
    return {
      totales: flow(await cuadra.queries.totals(b.ws, { period: YEAR }, { untilToday: true })),
      Movimientos: flow((await cuadra.queries.listTransactions(b.ws, { filter: { period: YEAR }, limit: 1 })).cash),
      Resumen: flow((await cuadra.queries.summarize(b.ws, { filter, groupBy: { by: 'period', unit: 'month' } })).totals),
      informe: flow(report.totals),
      'informe, estado': [report.statement.inMinor, report.statement.outMinor, report.statement.inMinor - report.statement.outMinor],
      ...Object.fromEntries(fields.map((f, i) => [`informe, reparto ${i + 1}`, f])),
    };
  },
  'Lo ya fechado, aparte': async (b) => {
    const { cuadra } = b.h;
    const { scheduled } = await summaryReport(b, { preset: 'this_year' });
    if (scheduled === null) return null;
    return {
      informe: flow(scheduled),
      Movimientos: flow((await cuadra.queries.listTransactions(b.ws, { filter: { period: YEAR }, limit: 1 })).cash.scheduled!),
      'sus movimientos': flow(await cuadra.queries.totals(b.ws, { period: { from: addDays(TODAY, 1), to: YEAR.to } })),
    };
  },
  'Entró, Salió y Quedó el mes pasado': async (b) => {
    const { cuadra } = b.h;
    const period = monthRange(LAST_MONTH);
    const panel = await cuadra.queries.dashboard(b.ws, { period });
    const report = await summaryReport(b, period);
    return {
      totales: flow(await cuadra.queries.totals(b.ws, { period })),
      Movimientos: flow((await cuadra.queries.listTransactions(b.ws, { filter: { period }, limit: 1 })).cash),
      'Inicio en el móvil': flow((await cuadra.queries.home(b.ws)).previousMonth),
      panel: flow(panel.period.totals),
      'panel, barras del año': flow(panel.flow.find((m) => m.key === LAST_MONTH)!),
      informe: flow(report.totals),
      'informe, estado': [report.statement.inMinor, report.statement.outMinor, report.statement.inMinor - report.statement.outMinor],
    };
  },
  'Los mismos días del mes pasado, con los que se compara este': async (b) => {
    const { queries } = b.h.cuadra;
    const by = { by: 'account' } as const;
    const { previousPeriod, breakdown } = await queries.dashboard(b.ws, { period: monthRange(MONTH), breakdown: by });
    const { through } = previousPeriod!;
    const from = previousPeriod!.from!;
    const { compare } = await b.h.cuadra.books.incomeStatement(b.ws, { ...monthRange(MONTH), compare: 'previous' });
    expect(compare, 'Libros compara con los mismos días').toEqual({ with: 'previous', from, to: through });
    expect([from, through]).toEqual([`${LAST_MONTH}-01`, `${LAST_MONTH}-${TODAY.slice(8)}`]);
    const sum = (side: 'inMinor' | 'outMinor') => breakdown.groups.reduce((n, g) => n + g.previous![side], 0);
    const [inMinor, outMinor] = [sum('inMinor'), sum('outMinor')];
    return {
      totales: flow(await queries.totals(b.ws, { period: { from, to: through } })),
      panel: flow(previousPeriod!.totals),
      'panel, reparto': [inMinor, outMinor, inMinor - outMinor],
    };
  },
  'Cuántos movimientos hay este mes': async (b) => {
    const filter: TxFilter = { period: monthRange(MONTH) };
    return { totales: (await b.h.cuadra.queries.totals(b.ws, filter)).count, 'filas de Movimientos': await countRows(b, filter) };
  },
  'Posibles duplicados': async (b) => {
    const from = addDays(TODAY, 1 - DUPLICATE_WINDOW_DAYS);
    const items = (await b.h.cuadra.attention.list(b.ws)).filter((i) => i.kind === 'duplicate');
    if (items.length === 0) return null;
    return { 'Pendientes': items.map((i) => i.key).sort(), señales: (await b.h.cuadra.signals.list(b.ws, { from, to: TODAY })).filter((s) => s.rule === 'duplicate').map((s) => s.key).sort() };
  },
  'Usado del presupuesto': async (b) => {
    const month = await b.h.cuadra.budgets.month(b.ws, MONTH);
    if (month.field === null || month.out.rows.length === 0) return null;
    const { id: fieldId } = month.field;
    const spent = async (optionId: Id) => {
      const t = await b.h.cuadra.queries.totals(b.ws, { period: thisMonth, kinds: ['income', 'expense'], fields: [{ fieldId, op: 'any_of', optionIds: [optionId] }] });
      return t.outMinor - t.inMinor;
    };
    return { Presupuesto: month.out.rows.map((r) => r.usedMinor), 'sus movimientos': await Promise.all(month.out.rows.map((r) => spent(r.optionId))) };
  },

  // ── Lo que viene ──
  'Te deben': async (b) => {
    const debts = await b.h.cuadra.debts.list(b.ws, { side: 'owed' });
    if (debts.length === 0) return null;
    return { Deudas: sum(debts.map((d) => Math.max(0, d.balanceMinor))), ...(await owedBySide(b, 'owed')), 'el mes de un vistazo': (await b.h.cuadra.forecast.monthly(b.ws)).owedMinor };
  },
  Debes: async (b) => {
    const debts = await b.h.cuadra.debts.list(b.ws, { side: 'owe' });
    if (debts.length === 0) return null;
    return { Deudas: sum(debts.map((d) => Math.max(0, d.balanceMinor))), ...(await owedBySide(b, 'owe')), 'el mes de un vistazo': (await b.h.cuadra.forecast.monthly(b.ws)).oweMinor };
  },
  'Vencido de lo que te deben y de lo que debes': async (b) => {
    const debts = await b.h.cuadra.debts.list(b.ws);
    const { items, totals, unnamed } = await b.h.cuadra.contacts.list(b.ws, { includeInactive: true });
    if (totals.owedOverdueMinor + totals.oweOverdueMinor === 0) return null;
    const pair = (owed: Minor, owe: Minor) => ({ owed, owe });
    const late = (side: 'owed' | 'owe') => sum(debts.filter((d) => d.side === side).map((d) => d.overdueMinor));
    return {
      Personas: pair(totals.owedOverdueMinor, totals.oweOverdueMinor),
      'cada persona': pair(sum(items.map((c) => c.owedOverdueMinor)) + unnamed.owedOverdueMinor, sum(items.map((c) => c.oweOverdueMinor)) + unnamed.oweOverdueMinor),
      'cada deuda': pair(late('owed'), late('owe')),
    };
  },
  'Falta por cobrar de las facturas': async (b) => {
    const { items, totals } = await b.h.cuadra.invoices.list(b.ws, { kinds: ['invoice'] });
    if (totals.pendingMinor === 0) return null;
    const details = await Promise.all(items.filter((i) => i.status === 'issued').map((i) => b.h.cuadra.invoices.get(i.id)));
    return {
      Facturas: totals.pendingMinor,
      'cada factura': sum(details.map((d) => d.pendingMinor)),
      'total menos sus cobros': sum(details.map((d) => d.totalMinor - sum(d.payments.map((p) => p.amountMinor)))),
    };
  },
  'Facturas vencidas': async (b) => {
    const { items } = await b.h.cuadra.invoices.list(b.ws, { states: ['overdue'] });
    if (items.length === 0) return null;
    const asked = (await b.h.cuadra.attention.list(b.ws)).filter((i) => i.kind === 'invoice_overdue');
    const agenda = (await b.h.cuadra.schedules.agenda(b.ws, { from: TODAY, to: TODAY })).filter((i) => i.source === 'invoice' && i.date < TODAY);
    return {
      Facturas: byId(items.map((i) => [i.id, i.pendingMinor])),
      'Pendientes': byId(asked.map((i) => [i.ref!.id, i.amountMinor!])),
      agenda: byId(agenda.map((i) => [i.invoice!.id, i.amountMinor])),
    };
  },
  'Lo que queda de una deuda': async (b) => {
    const debts = await b.h.cuadra.debts.list(b.ws, { includeSettled: true });
    if (debts.length === 0) return null;
    const details = await Promise.all(debts.map((d) => b.h.cuadra.debts.get(d.id)));
    return { lista: byId(debts.map((d) => [d.id, d.balanceMinor])), detalle: byId(details.map((d) => [d.id, d.balanceMinor])), 'última línea': byId(details.map((d) => [d.id, d.entries.at(-1)?.balanceAfterMinor ?? 0])) };
  },
  'Por venir en 30 días': async (b) => {
    const to = addDays(TODAY, 30);
    const agenda = (await b.h.cuadra.schedules.agenda(b.ws, { from: TODAY, to })).filter((i) => i.reason !== 'paused');
    if (agenda.length === 0) return null;
    const { items, startMinor, endMinor } = await b.h.cuadra.forecast.get(b.ws, { days: 30 });
    const archived = new Set(b.accounts.filter((a) => a.archivedAt !== null).map((a) => a.id));
    // Lo ya anotado en una cuenta archivada se ve en la agenda y no está en el total que se proyecta.
    const mine = agenda.filter((i) => i.source !== 'transaction' || !archived.has(i.accountId ?? ''));
    const held = new Set((await spaceMoney(b.h.driver, b.ws, TODAY)).held);
    const effect = (i: (typeof agenda)[number]): Minor => {
      if (i.kind !== 'transfer') return i.kind === 'income' ? i.amountMinor : -i.amountMinor;
      return (held.has(i.toAccountId ?? '') ? -i.amountMinor : 0) + (held.has(i.accountId ?? '') ? i.amountMinor : 0);
    };
    return {
      agenda: { líneas: mine.map((i) => i.key), cambio: sum(mine.map(effect)) },
      proyección: { líneas: items.map((i) => i.key), cambio: endMinor - startMinor },
    };
  },
  'Vencido sin registrar': async (b) => {
    const { cuadra } = b.h;
    const agenda = await cuadra.schedules.agenda(b.ws, { from: TODAY, to: TODAY });
    const views = (await cuadra.schedules.list(b.ws)).filter((s) => s.overdueCount > 0);
    if (views.length === 0) return null;
    const late = agenda.filter((i) => i.source === 'schedule' && i.date < TODAY);
    const yesterday = addDays(TODAY, -1);
    return {
      agenda: late.length,
      Fijos: sum(views.map((s) => s.overdueCount)),
      'cierre hasta ayer': waiting((await cuadra.closings.preview(b.ws, yesterday)).attention, 'schedule_due', 'schedule_held'),
      'cerrar el mes, paso de fijos': (await cuadra.monthClose.review(b.ws, yesterday)).steps.find((s) => s.key === 'schedules')?.count,
    };
  },
  'Lo que espera que lo registres': async (b) => {
    const due = (await b.h.cuadra.schedules.agenda(b.ws, { from: TODAY, to: TODAY })).filter((i) => i.source === 'schedule' && i.reason !== null && i.reason !== 'paused');
    if (due.length === 0) return null;
    return { agenda: due.length, 'Pendientes': waiting(await b.h.cuadra.attention.list(b.ws), 'schedule_due', 'schedule_held') };
  },
  'Suscripciones al mes': async (b) => {
    const { active: running, monthlyMinor } = await b.h.cuadra.subscriptions.overview(b.ws);
    if (running.length === 0) return null;
    // Las que están a prueba aún no se cobran y Suscripciones no las suma.
    const ids = new Set(running.filter((s) => s.status === 'active').map((s) => s.scheduleId));
    return { Suscripciones: monthlyMinor, 'el mes de un vistazo': sum((await b.h.cuadra.forecast.monthly(b.ws)).items.filter((i) => ids.has(i.scheduleId)).map((i) => i.monthlyMinor)) };
  },
  'Lo que hay en un san': async (b) => {
    const totals = await b.h.cuadra.sans.totals(b.ws);
    const money = await spaceMoney(b.h.driver, b.ws, TODAY);
    if (money.held.size === 0) return null;
    return { Sanes: totals.owedMinor - totals.owingMinor, 'su cuenta': sum(money.accounts.filter((m) => money.held.has(m.accountId)).map((m) => m.balanceMinor)) };
  },

  // ── Libros ──
  'Dinero de las cuentas, en los libros': async (b) => {
    const links = (await b.h.cuadra.books.links(b.ws)).filter((l) => l.source === 'account');
    const target = new Map(links.map((l) => [l.sourceId, l.target.accountId]));
    const accounts = await b.h.cuadra.accounts.list(b.ws, { includeArchived: true });
    const grouped = new Map<Id, Minor>();
    for (const a of accounts) grouped.set(target.get(a.id)!, (grouped.get(target.get(a.id)!) ?? 0) + a.balanceMinor);
    const at = async (to: IsoDate) => {
      const books = await bookBalances(b, to);
      return byId([...grouped.keys()].map((id) => [id, books.get(id) ?? 0]));
    };
    return { Cuentas: byId(grouped), 'balanza de comprobación': await at(TODAY), 'balanza, Este mes': await at(monthRange(MONTH).to), 'balanza, Este año': await at(YEAR.to) };
  },
  'Efectivo al cierre, en los libros': async (b) => {
    const { books } = b.h.cuadra;
    const assets = new Set((await books.catalog(b.ws)).accounts.filter((a) => a.class === 'asset').map((a) => a.id));
    const cash = new Set((await books.links(b.ws)).filter((l) => l.source === 'account' && assets.has(l.target.accountId)).map((l) => l.sourceId));
    const closing = async (range: { from: IsoDate; to: IsoDate }) => (await books.cashFlow(b.ws, range)).closing.minor;
    return {
      Cuentas: sum((await b.h.cuadra.accounts.list(b.ws, { includeArchived: true })).filter((a) => cash.has(a.id) && a.heldFor === undefined).map((a) => a.balanceMinor)),
      'flujo hasta hoy': await closing(thisMonth),
      'flujo, Este mes': await closing(monthRange(MONTH)),
      'flujo, Este año': await closing(YEAR),
    };
  },
  'Resultado del año, en los libros': async (b) => {
    const { books } = b.h.cuadra;
    const income = await books.incomeStatement(b.ws, YEAR);
    const sheet = await books.balanceSheet(b.ws, { asOf: YEAR.to });
    const pack = await books.pack(b.ws, YEAR);
    expect([income.to, sheet.to, pack.trialBalance.to, sheet.balanced]).toEqual([TODAY, TODAY, TODAY, true]);
    return {
      'resultados, Este año': income.net.minor,
      'resultados hasta hoy': (await books.incomeStatement(b.ws, { from: YEAR.from, to: TODAY })).net.minor,
      balance: sheet.equity.lines.find((l) => l.key === 'year_result')?.minor ?? 0,
      'paquete del contador': pack.incomeStatement.net.minor,
      'el mayor que abre': (await books.ledger(b.ws, { accountIds: income.net.open.type === 'ledger' ? income.net.open.accountIds : [], ...YEAR })).netMinor,
    };
  },
  'Por cobrar y por pagar, en los libros': async (b) => {
    const debts = await b.h.cuadra.debts.list(b.ws);
    if (debts.length === 0) return null;
    const side = (s: 'owe' | 'owed') => sum(debts.filter((d) => d.side === s).map((d) => d.balanceMinor));
    return { Deudas: [side('owed'), side('owe')], 'balanza de comprobación': [await systemBalance(b, 'receivable'), 0 - (await systemBalance(b, 'payable'))] };
  },
  'ITBIS cobrado, adelantado y retenido del mes': async (b) => {
    const { chargedMinor, advancedMinor, withheldMinor, isrWithheldMinor, lines } = await b.h.cuadra.taxes.position(b.ws, MONTH);
    if (chargedMinor === 0 && advancedMinor === 0) return null;
    const of = (...figures: string[]) => sum(lines.filter((l) => figures.includes(l.figure)).map((l) => l.amountMinor));
    const accounts = new Map((await b.h.cuadra.books.catalog(b.ws)).accounts.map((a) => [a.systemKey, a.id]));
    const { rows } = await b.h.cuadra.books.trialBalance(b.ws, monthRange(MONTH));
    const moved = (key: string) => sum(rows.filter((r) => r.accountId === accounts.get(key)).map((r) => r.debitMinor - r.creditMinor));
    return {
      Impuestos: [chargedMinor, advancedMinor, withheldMinor + isrWithheldMinor],
      'sus líneas': [of('charged'), of('advanced'), of('withheld', 'isr_withheld')],
      'balanza de comprobación': [0 - moved('vat_payable'), moved('vat_advance'), moved('withholding_advance')],
    };
  },
  'Movimientos sin categoría': async (b) => {
    const filter: TxFilter = { incomplete: true, period: { to: TODAY } };
    const totals = await b.h.cuadra.queries.totals(b.ws, filter);
    if (totals.count === 0) return null;
    const issue = (await b.h.cuadra.books.check(b.ws, { asOf: TODAY })).issues.find((i) => i.code === 'unclassified_movements');
    return {
      'filtro de Movimientos': [totals.count, totals.inMinor + totals.outMinor],
      'filas de Movimientos': [await countRows(b, filter), totals.inMinor + totals.outMinor],
      'comprobador de los libros': [issue?.count ?? 0, issue?.minor ?? 0],
      'cierre hasta hoy': [waiting((await b.h.cuadra.closings.preview(b.ws, TODAY)).attention, 'movement_unclassified'), totals.inMinor + totals.outMinor],
    };
  },
};

/** Lo que un libro de ejemplo no trae: lo fechado, lo archivado con dinero, apartados, un san, préstamos con intereses… */
async function addEverything(b: Book): Promise<void> {
  const { cuadra } = b.h;
  const workspaceId = b.ws;
  // Algún libro de ejemplo trae un mes cerrado: para anotar con fecha vieja, antes se reabre.
  for (const c of await cuadra.closings.list(workspaceId)) if (c.reopenedAt === null) await cuadra.closings.reopen(c.id, 'Pruebas de convergencia');
  const account = async (name: string, type: 'bank' | 'cash' | 'card' | 'savings', amountMinor: Minor) =>
    (await cuadra.accounts.create({ workspaceId, name, type, ...(amountMinor === 0 ? {} : { opening: { amountMinor, direction: 'in' as const, date: '2026-01-02' } }) })).value.id;
  const bank = await account('Convergencia', 'bank', 50_000_00);
  const box = await account('Caja de prueba', 'cash', 1_000_00);
  const card = await account('Tarjeta de prueba', 'card', 0);
  const old = await account('Cuenta vieja', 'savings', 700_00);
  const move = async (accountId: Id, kind: 'income' | 'expense', amountMinor: Minor, date: IsoDate, description: string, optionId?: Id) =>
    (await cuadra.transactions.create({ accountId, kind, amountMinor, date, description, ...(optionId === undefined ? {} : { values: { [b.category!.id]: { type: 'list' as const, optionId } } }) })).value.id;

  await move(bank, 'expense', 1_500_00, addDays(TODAY, 2), 'Pago ya fechado');
  await move(box, 'income', 300_00, addDays(TODAY, 20), 'Cobro ya fechado');
  await move(old, 'income', 25_00, addDays(TODAY, 3), 'Intereses ya fechados');
  await move(box, 'expense', 1_250_00, TODAY, 'Sin categoría, y la caja en negativo');
  for (const back of [1, 2]) await move(box, 'expense', 77_00, addDays(TODAY, -back), 'Hielo');
  await move(card, 'expense', 830_00, addDays(TODAY, -3), 'Compra con tarjeta');
  await cuadra.transactions.void(await move(bank, 'income', 9_999_00, TODAY, 'Anotado por error'));
  await cuadra.transactions.createTransfer({ fromAccountId: bank, toAccountId: card, amountMinor: 200_00, date: TODAY, description: 'Abono a la tarjeta' });
  await cuadra.transactions.createTransfer({ fromAccountId: bank, toAccountId: box, amountMinor: 90_00, date: addDays(TODAY, 5), description: 'Fondo de caja' });
  await cuadra.accounts.archive(old);
  await cuadra.cards.setTerms(card, { closingDay: 20, dueDay: 10 });

  const goal = (await cuadra.goals.create({ workspaceId, accountId: bank, name: 'Imprevistos', initialMinor: 5_000_00 })).value.id;
  await cuadra.goals.take(goal, { amountMinor: 750_00 });

  const lent = (await cuadra.debts.create({ workspaceId, side: 'owed', name: 'Préstamo a un vecino', dueDate: addDays(TODAY, 12), initial: { accountId: bank, amountMinor: 4_000_00 } })).value.id;
  await cuadra.debts.addPayment(lent, { accountId: bank, amountMinor: 1_100_00, principalMinor: 1_000_00 });
  await cuadra.debts.create({ workspaceId, side: 'owe', name: 'Compra fiada', dueDate: addDays(TODAY, -4), initial: { amountMinor: 640_00 } });

  await cuadra.taxes.enable(workspaceId);
  const vat = (await cuadra.taxes.list(workspaceId)).find((t) => t.kind === 'vat' && t.rateBp === 1800)!.id;
  const client = (await cuadra.contacts.create({ workspaceId, name: 'Cliente de prueba' })).value.id;
  const bill = async (unitPriceMinor: Minor, dueDate: IsoDate) => {
    const draft = await cuadra.invoices.create({ workspaceId, contactId: client, issueDate: addDays(TODAY, -20), dueDate, lines: [{ description: 'Servicio', unitPriceMinor, taxId: vat }] });
    return (await cuadra.invoices.issue(draft.value.id)).value;
  };
  const late = await bill(2_000_00, addDays(TODAY, -6));
  await bill(900_00, addDays(TODAY, 15));
  // Un abono a la libreta sin decir a qué factura va, y algo fiado sin factura.
  await cuadra.debts.addPayment(late.debtId!, { accountId: bank, amountMinor: 500_00 });
  await cuadra.debts.addCharge(late.debtId!, { amountMinor: 120_00, date: TODAY });
  await cuadra.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 1_180_00, date: TODAY, description: 'Compra con ITBIS', taxes: [{ taxId: vat }] });

  await cuadra.schedules.create({ workspaceId, kind: 'expense', accountId: bank, amountMinor: 450_00, description: 'Limpieza', rule: { freq: 'week', startDate: addDays(TODAY, -15) } });
  await cuadra.schedules.create({ workspaceId, kind: 'income', accountId: bank, amountMinor: 8_000_00, description: 'Cobro fijo', rule: { freq: 'month', startDate: addDays(TODAY, 9) } });
  const paused = (await cuadra.schedules.create({ workspaceId, kind: 'expense', accountId: bank, amountMinor: 99_00, description: 'En pausa', rule: { freq: 'week', startDate: addDays(TODAY, 1) } })).value.id;
  await cuadra.schedules.pause(paused);

  await cuadra.subscriptions.create({ workspaceId, accountId: card, amountMinor: 590_00, description: 'Música', rule: { freq: 'month', startDate: addDays(TODAY, 6) } });

  const san = (await cuadra.sans.create({ workspaceId, name: 'San de prueba', accountId: bank, quotaMinor: 500_00, numbers: 6, mine: [4], freq: 'month', startDate: TODAY })).value.id;
  await cuadra.sans.put(san);
  // Otro que se cayó: lo que se da por perdido sí es un gasto.
  const lost = (await cuadra.sans.create({ workspaceId, name: 'San que se cayó', accountId: bank, quotaMinor: 350_00, numbers: 6, mine: [4], freq: 'month', startDate: TODAY })).value.id;
  await cuadra.sans.put(lost);
  await cuadra.sans.close(lost, { writeOff: true });

  const option = b.category?.options.find((o) => o.active && o.appliesTo !== 'in');
  if (option !== undefined) {
    await cuadra.budgets.set(workspaceId, { optionId: option.id, direction: 'out', amountMinor: 10_000_00 });
    await move(bank, 'expense', 2_400_00, TODAY, 'Con tope', option.id);
    if (option.appliesTo === 'both') await move(bank, 'income', 400_00, TODAY, 'Devolución', option.id);
    await move(bank, 'expense', 60_00, addDays(TODAY, 1), 'Con tope, mañana', option.id);
  }
}

const seen = new Set<string>();
const read = async (h: TestCuadra, ws: Id): Promise<Book> => ({
  h,
  ws,
  accounts: (await h.cuadra.accounts.list(ws, { includeArchived: true })).filter((a) => a.heldFor === undefined),
  category: (await h.cuadra.fields.list(ws)).find((f) => f.role === 'category' && f.active),
});

const PROFILES: readonly DemoProfileId[] = ['colmado', 'despacho', 'personal', 'iglesia'];
describe.each(PROFILES)('%s', (profile) => {
  let h: TestCuadra;
  let ws: Id;
  beforeAll(async () => {
    h = await createTestCuadra({ today: TODAY });
    ws = (await h.cuadra.demo.seed(profile)).value.workspace.id;
  }, 60_000);
  afterAll(() => h.driver.close());

  describe.each([['de ejemplo', false], ['con de todo', true]] as const)('%s', (_name, everything) => {
    let book: Book;
    beforeAll(async () => {
      book = await read(h, ws);
      if (everything) {
        await addEverything(book);
        book = await read(h, ws);
      }
    });
    it.each(Object.keys(FIGURES))('%s', async (figure) => {
      const paths = await FIGURES[figure]!(book);
      if (paths === null) return;
      const [first, ...rest] = Object.keys(paths);
      expect(rest.length, 'con un solo camino no hay nada que comparar').toBeGreaterThan(0);
      expect(paths).toEqual(Object.fromEntries([first!, ...rest].map((k) => [k, paths[first!]])));
      seen.add(figure);
    });
  });
});

it('ninguna cifra se quedó sin mirar', () => {
  expect(Object.keys(FIGURES).filter((f) => !seen.has(f))).toEqual([]);
});
