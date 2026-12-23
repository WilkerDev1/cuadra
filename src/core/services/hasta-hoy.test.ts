// Hoy es 23 de diciembre y hay un gasto ya anotado con fecha del 30. Con «Este mes», «Este año» y «Todo», Cuentas,
// Inicio, Resumen, Informes, Libros y Movimientos dan la misma cifra, lo del 30 va aparte en todos, y un código emitido
// hoy sigue valiendo cuando llega el 30. Un periodo pasado o uno que aún no empieza se cuentan enteros.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { booksKit, expense, income, type BooksKit } from '../../test/booksKit';
import type { DateRange } from '../types';

const TODAY = '2026-12-23';
/** Las fechas enteras de cada periodo, como las pide la pantalla de Libros. */
const PERIODS: ReadonlyArray<readonly [string, DateRange, { from: string; to: string }]> = [
  ['Este mes', { preset: 'this_month' }, { from: '2026-12-01', to: '2026-12-31' }],
  ['Este año', { preset: 'this_year' }, { from: '2026-01-01', to: '2026-12-31' }],
  // «Todo» no tiene fin: Libros lo pide con uno que no llega nunca.
  ['Todo', { preset: 'all' }, { from: '1900-01-01', to: '9999-12-31' }],
];
// En el año: 300 000 de ventas y 40 000 de alquiler. En diciembre, 100 000 y 40 000. El día 30 salen 10 000 más.
const EXPECTED = {
  'Este mes': { inMinor: 100_000, outMinor: 40_000 },
  'Este año': { inMinor: 300_000, outMinor: 40_000 },
  Todo: { inMinor: 300_000, outMinor: 40_000 },
} as const;
const BALANCE = 260_000;
const LATER = 10_000;

let k: BooksKit;
beforeAll(async () => {
  k = await booksKit({ today: TODAY });
  await income(k, 200_000, 'ventas', { date: '2026-03-10', account: 'banco' });
  await income(k, 100_000, 'ventas', { date: '2026-12-05', account: 'banco' });
  await expense(k, 40_000, 'alquiler', { date: '2026-12-10', account: 'banco' });
  await expense(k, LATER, 'alquiler', { date: '2026-12-30', account: 'banco' });
});
afterAll(() => k.driver.close());

describe('hoy 23 dic, un gasto fechado el 30', () => {
  it('Cuentas enseña lo de hoy y lo del 30 aparte', async () => {
    const bank = (await k.cuadra.accounts.list(k.ws)).find((a) => a.id === k.acc['banco'])!;
    expect([bank.balanceMinor, bank.scheduledMinor]).toEqual([BALANCE, -LATER]);
  });

  it.each(PERIODS)('con «%s», todas las pantallas dan la misma cifra', async (name, preset, dates) => {
    const { queries, books, reports } = k.cuadra;
    const { inMinor, outMinor } = EXPECTED[name as keyof typeof EXPECTED];
    const flows = [inMinor, outMinor];
    const later = { inMinor: 0, outMinor: LATER, netMinor: -LATER };

    const home = await queries.dashboard(k.ws, { period: preset });
    expect([home.balance.totalMinor, home.balance.scheduledMinor], 'Inicio, saldo').toEqual([BALANCE, -LATER]);
    expect([home.period.totals.inMinor, home.period.totals.outMinor], 'Inicio').toEqual(flows);

    const summary = await queries.summarize(k.ws, { filter: { period: preset, kinds: ['income', 'expense'] }, groupBy: { by: 'period', unit: 'month' } });
    expect([summary.totals.inMinor, summary.totals.outMinor], 'Resumen').toEqual(flows);
    expect(summary.scheduled, 'Resumen, lo ya fechado').toEqual(later);

    const movements = await queries.listTransactions(k.ws, { filter: { period: preset }, limit: 10 });
    expect([movements.cash.inMinor, movements.cash.outMinor], 'Movimientos').toEqual(flows);
    expect(movements.cash.scheduled, 'Movimientos, lo ya fechado').toEqual(later);

    const report = await reports.build(k.ws, reports.preset('summary', preset));
    expect([report.totals.inMinor, report.totals.outMinor], 'Informes').toEqual(flows);
    expect([report.statement.inMinor, report.statement.outMinor, report.statement.closingMinor], 'Informes, estado').toEqual([...flows, BALANCE]);
    expect(report.byAccount.find((l) => l.account.id === k.acc['banco'])!.closingMinor, 'Informes, banco').toBe(BALANCE);
    expect(report.scheduled, 'Informes, lo ya fechado').toEqual({ ...later, balanceMinor: -LATER });
    expect(report.meta.period, 'Informes, hasta dónde llega').toMatchObject({ from: name === 'Todo' ? null : dates.from, to: TODAY });

    const result = await books.incomeStatement(k.ws, dates);
    expect([result.to, result.net.minor, result.scheduledMinor], 'Libros, resultados').toEqual([TODAY, inMinor - outMinor, -LATER]);
    const flow = await books.cashFlow(k.ws, dates);
    expect([flow.to, flow.closing.minor, flow.net.minor, flow.scheduledMinor], 'Libros, flujo').toEqual([TODAY, BALANCE, inMinor - outMinor, -LATER]);
    const sheet = await books.balanceSheet(k.ws, { asOf: dates.to });
    expect([sheet.to, sheet.assets.total.minor], 'Libros, balance').toEqual([TODAY, BALANCE]);
    expect((await books.trialBalance(k.ws, dates)).to, 'Libros, balanza').toBe(TODAY);
  });

  it.each([
    ['un mes pasado', { from: '2026-03-01', to: '2026-03-31' }, 200_000, 0],
    ['unos días que aún no llegan', { from: '2026-12-24', to: '2026-12-31' }, 0, LATER],
  ])('%s se cuenta entero, sin nada aparte', async (_name, dates, inMinor, outMinor) => {
    const { queries, books, reports } = k.cuadra;
    const summary = await queries.summarize(k.ws, { filter: { period: dates, kinds: ['income', 'expense'] }, groupBy: { by: 'account' } });
    const movements = await queries.listTransactions(k.ws, { filter: { period: dates }, limit: 10 });
    const report = await reports.build(k.ws, reports.preset('summary', dates));
    for (const figures of [summary.totals, movements.cash, report.totals, report.statement]) expect([figures.inMinor, figures.outMinor]).toEqual([inMinor, outMinor]);
    expect([summary.scheduled, movements.cash.scheduled, report.scheduled]).toEqual([null, null, null]);
    const result = await books.incomeStatement(k.ws, dates);
    expect([result.to, result.net.minor, result.scheduledMinor]).toEqual([dates.to, inMinor - outMinor, 0]);
    const flow = await books.cashFlow(k.ws, dates);
    expect([flow.to, flow.net.minor, flow.scheduledMinor]).toEqual([dates.to, inMinor - outMinor, 0]);
    // El balance acaba donde acaban los demás libros, suelto y dentro del paquete.
    const sheet = await books.balanceSheet(k.ws, { from: dates.from, asOf: dates.to, compareTo: 'last_year' });
    expect([sheet.to, sheet.assets.total.minor]).toEqual([dates.to, flow.closing.minor]);
    expect((await books.pack(k.ws, { ...dates, compare: 'last_year' })).balanceSheet).toEqual(sheet);
  });

  it('un código de informe y uno de libros emitidos hoy siguen valiendo cuando llega el 30', async () => {
    const { reports, books, integrity } = k.cuadra;
    const codes = await Promise.all(
      PERIODS.flatMap(([name, preset, dates]) => [
        reports.build(k.ws, reports.preset('summary', preset)).then((doc) => reports.issueCode(k.ws, doc, name)),
        books.pack(k.ws, dates).then((pack) => books.issueCode(k.ws, pack, `Libros, ${name}`)),
      ]),
    );
    try {
      for (const day of ['2026-12-30', '2027-01-02']) {
        k.clock.setToday(day);
        for (const { code } of codes) expect(await integrity.verifyCode(code), day).toMatchObject({ status: 'match' });
      }
    } finally {
      k.clock.setToday(TODAY);
    }
  });
});
