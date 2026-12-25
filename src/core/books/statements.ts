// De los saldos a los documentos: balanza, resultados, balance general y flujo de efectivo. Puro.
import type { Id, IsoDate, Minor } from '../types';
import { balanceGroupOf, CONTRA_KEYS, isDebitClass, isOtherIncomeCode, isResultClass, type BalanceGroup } from './catalog';
import { isHeld, type BookAccount, type Chart } from './chart';
import type { FlowCells } from './facts';
import { postMovement, postTaxes, type Posting, type Ref } from './rules';
import { accountOf, netOf, type Slots, type Sums } from './sums';
import type {
  AccountRef,
  BalanceSheet,
  BookHeader,
  BookOpen,
  CashFlow,
  CashFlowSection,
  ComparePeriod,
  Figure,
  IncomeStatement,
  FigureLine,
  FigureSection,
  TrialBalance,
  TrialRow,
  TrialSums,
} from './types';

export const refOf = (a: BookAccount): AccountRef => ({ accountId: a.id, code: a.code, name: a.name });
/** ¿Su saldo normal está en el debe? */
export const isDebitNature = (a: Pick<BookAccount, 'class' | 'systemKey'>): boolean => isDebitClass(a.class) !== CONTRA_KEYS.has(a.systemKey ?? '');

export function figure(minor: Minor, compareMinor: Minor | null, open: BookOpen): Figure {
  return {
    minor: minor === 0 ? 0 : minor, // sin -0
    compareMinor,
    changeMinor: compareMinor === null ? null : minor - compareMinor,
    changeShare: compareMinor === null || compareMinor === 0 || Math.sign(minor) === -Math.sign(compareMinor) ? null : (minor - compareMinor) / Math.abs(compareMinor),
    open,
  };
}
const sumOf = (list: readonly Minor[]): Minor => list.reduce((a, b) => a + b, 0);
const sumNullable = (list: ReadonlyArray<Minor | null>, comparing: boolean): Minor | null => (comparing ? sumOf(list.map((v) => v ?? 0)) : null);

function section<K extends string>(key: K, lines: FigureLine[], comparing: boolean, open: BookOpen): FigureSection<K> {
  return { key, lines, total: figure(sumOf(lines.map((l) => l.minor)), sumNullable(lines.map((l) => l.compareMinor), comparing), open) };
}

type Header = Omit<BookHeader, 'basis' | 'from' | 'to'>;

// ── Balanza de comprobación ──────────────────────────────────────────────────────────

const column = (net: Minor): readonly [Minor, Minor] => (net > 0 ? [net, 0] : [0, net === 0 ? 0 : -net]);

export function trialBalance(chart: Chart, header: Header, range: { from: IsoDate | null; to: IsoDate }, before: Sums, during: Sums): TrialBalance {
  const rows: TrialRow[] = [];
  for (const a of chart.accounts) {
    const opening = netOf(before.get(a.id));
    const moved = during.get(a.id) ?? { debitMinor: 0, creditMinor: 0 };
    if (opening === 0 && moved.debitMinor === 0 && moved.creditMinor === 0) continue;
    const [openingDebitMinor, openingCreditMinor] = column(opening);
    const [closingDebitMinor, closingCreditMinor] = column(opening + netOf(moved));
    rows.push({
      ...refOf(a), class: a.class, openingDebitMinor, openingCreditMinor, ...moved, closingDebitMinor, closingCreditMinor,
      open: { type: 'ledger', accountIds: [a.id], from: range.from, to: range.to },
    });
  }
  const add = (list: readonly TrialRow[]): TrialSums => {
    const total = (k: keyof TrialSums) => sumOf(list.map((r) => r[k]));
    return {
      openingDebitMinor: total('openingDebitMinor'), openingCreditMinor: total('openingCreditMinor'), debitMinor: total('debitMinor'),
      creditMinor: total('creditMinor'), closingDebitMinor: total('closingDebitMinor'), closingCreditMinor: total('closingCreditMinor'),
    };
  };
  const totals = add(rows);
  const classes = [...new Set(rows.map((r) => r.class))].map((cls) => ({ class: cls, ...add(rows.filter((r) => r.class === cls)) }));
  return {
    ...header, basis: 'accrual', from: range.from, to: range.to, rows, classes, totals,
    balanced: totals.openingDebitMinor === totals.openingCreditMinor && totals.debitMinor === totals.creditMinor && totals.closingDebitMinor === totals.closingCreditMinor,
  };
}

// ── Estado de resultados ─────────────────────────────────────────────────────────────

/** Resultado de unas sumas: lo ganado menos lo gastado. */
export function resultOf(chart: Chart, sums: Sums): Minor {
  let minor = 0;
  for (const [id, s] of sums) if (isResultClass(chart.byId.get(id)!.class)) minor -= netOf(s);
  return minor === 0 ? 0 : minor;
}

export function incomeStatement(
  chart: Chart, header: Header, range: { from: IsoDate | null; to: IsoDate }, now: Sums, compare: (ComparePeriod & { sums: Sums }) | null,
): Omit<IncomeStatement, 'scheduledMinor'> {
  const comparing = compare !== null;
  const linesFor = (accept: (a: BookAccount) => boolean): FigureLine[] =>
    chart.accounts.filter(accept).flatMap((a) => {
      const sign = isDebitClass(a.class) ? 1 : -1;
      const minor = sign * netOf(now.get(a.id));
      const before = compare === null ? null : sign * netOf(compare.sums.get(a.id));
      if (minor === 0 && (before ?? 0) === 0) return [];
      return [{ key: a.id, account: refOf(a), ...figure(minor, before === 0 ? 0 : before, { type: 'ledger', accountIds: [a.id], from: range.from, to: range.to }) }];
    });
  const openAll = (...groups: FigureLine[][]): BookOpen => ({ type: 'ledger', accountIds: groups.flat().map((l) => l.account!.accountId), from: range.from, to: range.to });
  const make = <K extends string>(key: K, accept: (a: BookAccount) => boolean): FigureSection<K> => {
    const lines = linesFor(accept);
    return section(key, lines, comparing, openAll(lines));
  };
  const income = make('income', (a) => a.class === 'income' && !isOtherIncomeCode(a.code));
  const cost = make('cost', (a) => a.class === 'cost');
  const otherIncome = make('other_income', (a) => a.class === 'income' && isOtherIncomeCode(a.code));
  const expense = make('expense', (a) => a.class === 'expense');
  const mix = (f: (pick: (s: { total: Figure }) => Minor) => Minor, open: BookOpen): Figure =>
    figure(f((s) => s.total.minor), comparing ? f((s) => s.total.compareMinor ?? 0) : null, open);
  return {
    ...header, basis: 'accrual', from: range.from, to: range.to,
    compare: compare === null ? null : { with: compare.with, from: compare.from, to: compare.to },
    income, cost, otherIncome, expense,
    gross: mix((v) => v(income) - v(cost), openAll(income.lines, cost.lines)),
    net: mix((v) => v(income) - v(cost) + v(otherIncome) - v(expense), openAll(income.lines, cost.lines, otherIncome.lines, expense.lines)),
  };
}

// ── Balance general ──────────────────────────────────────────────────────────────────

export interface BalancePoint {
  date: IsoDate;
  fiscalYear: { from: IsoDate; to: IsoDate; label: string };
  /** Hasta el día antes del ejercicio, y desde ahí hasta la fecha. */
  before: Sums;
  year: Sums;
}

export function balanceSheet(chart: Chart, header: Header, now: BalancePoint, compare: BalancePoint | null, previousDay: (d: IsoDate) => IsoDate): BalanceSheet {
  const comparing = compare !== null;
  const net = (p: BalancePoint, id: Id) => netOf(p.before.get(id)) + netOf(p.year.get(id));
  const linesFor = (accept: (a: BookAccount) => boolean): FigureLine[] =>
    chart.accounts.filter(accept).flatMap((a) => {
      const sign = isDebitClass(a.class) ? 1 : -1;
      const minor = sign * net(now, a.id);
      const before = compare === null ? null : sign * net(compare, a.id);
      if (minor === 0 && (before ?? 0) === 0) return [];
      return [{ key: a.id, account: refOf(a), ...figure(minor, before === 0 ? 0 : before, { type: 'ledger', accountIds: [a.id], from: null, to: now.date }) }];
    });
  const openOf = (lines: readonly FigureLine[]): BookOpen => ({ type: 'ledger', accountIds: lines.flatMap((l) => (l.account === null ? [] : [l.account.accountId])), from: null, to: now.date });
  const make = <K extends string>(key: K, accept: (a: BookAccount) => boolean): FigureSection<K> => {
    const lines = linesFor(accept);
    return section(key, lines, comparing, openOf(lines));
  };
  const side = (cls: 'asset' | 'liability') => {
    const pick = (group: BalanceGroup) => (a: BookAccount) => a.class === cls && balanceGroupOf(a.code) === group;
    const current = make('current', pick('current'));
    const nonCurrent = make('non_current', pick('non_current'));
    return {
      current, nonCurrent,
      total: figure(current.total.minor + nonCurrent.total.minor, comparing ? current.total.compareMinor! + nonCurrent.total.compareMinor! : null, openOf([...current.lines, ...nonCurrent.lines])),
    };
  };
  const assets = side('asset');
  const liabilities = side('liability');
  const equityLines = linesFor((a) => a.class === 'equity');
  // Los años anteriores no necesitan asiento de cierre: se suman aquí.
  const computed = (key: string, of: (p: BalancePoint) => Minor, open: BookOpen) => {
    const minor = of(now);
    const before = compare === null ? null : of(compare);
    if (minor !== 0 || (before ?? 0) !== 0) equityLines.push({ key, account: null, ...figure(minor, before, open) });
  };
  computed('accumulated', (p) => resultOf(chart, p.before), { type: 'income_statement', from: null, to: previousDay(now.fiscalYear.from) });
  computed('year_result', (p) => resultOf(chart, p.year), { type: 'income_statement', from: now.fiscalYear.from, to: now.date });
  const equity = section('equity', equityLines, comparing, openOf(equityLines));
  const liabilitiesAndEquity = figure(
    liabilities.total.minor + equity.total.minor, comparing ? liabilities.total.compareMinor! + equity.total.compareMinor! : null,
    openOf([...liabilities.current.lines, ...liabilities.nonCurrent.lines, ...equityLines]),
  );
  return {
    ...header, basis: 'accrual', from: null, to: now.date, compareTo: compare?.date ?? null, fiscalYear: now.fiscalYear,
    assets, liabilities, equity, liabilitiesAndEquity,
    balanced: assets.total.minor === liabilitiesAndEquity.minor && assets.total.compareMinor === liabilitiesAndEquity.compareMinor,
  };
}

// ── Flujo de efectivo, método directo ────────────────────────────────────────────────

/** Cuentas de dinero que son efectivo: todas menos las que en los libros son deuda (tarjetas) y las que guardan un san. */
export const cashAccountIds = (chart: Chart, date: IsoDate): Id[] =>
  [...chart.money.values()].filter((m) => m.heldFor === undefined && chart.resolve({ to: 'money', id: m.id }, date).class === 'asset').map((m) => m.id);

interface FlowLine {
  section: CashFlowSection;
  account: BookAccount;
  /** Solo en por cobrar y por pagar: si era un préstamo o un fiado. */
  loan: boolean | null;
  minor: Minor[];
}

export const isControl = (ref: Ref): boolean => ref.to === 'system' && (ref.key === 'receivable' || ref.key === 'payable');
/**
 * En por cobrar y por pagar, si el dinero era de un préstamo o no; en las demás, null. Manda la cuenta donde cae, no de
 * dónde viene: también se puede enlazar una categoría a ellas.
 */
export const loanOf = (account: BookAccount, ref: Ref, loan: boolean): boolean | null =>
  account.systemKey === 'receivable' || account.systemKey === 'payable' ? loan && ref.to !== 'tax' : null;

function flowSection(chart: Chart, a: BookAccount, loan: boolean | null): CashFlowSection {
  if (isHeld(chart, a)) return 'financing'; // un san es prestarse entre varios
  if (loan === true) return a.systemKey === 'receivable' ? 'investing' : 'financing';
  if (a.class === 'equity' || (a.class === 'liability' && balanceGroupOf(a.code) === 'non_current')) return 'financing';
  if (a.class === 'asset' && balanceGroupOf(a.code) === 'non_current') return 'investing';
  return 'operating';
}

export interface CashPeriod {
  /** Saldo de las cuentas de dinero que son activo, al empezar. */
  openingMinor: Minor;
  cells: FlowCells;
  slots: Slots;
}

/** Contrapartidas de lo que pasó por el efectivo. Cambiadas de signo, son el flujo. */
export function* cashPostings(
  chart: Chart, p: Pick<CashPeriod, 'cells' | 'slots'>, cash: ReadonlySet<Id>, documentDate: IsoDate,
): Generator<{ account: BookAccount; minor: Minor; loan: boolean | null }> {
  const place = (posting: Posting, slot: number, loan: boolean) => {
    const account = accountOf(chart, posting, p.slots.at[slot]!.date, documentDate);
    return { account, minor: posting.minor, loan: loanOf(account, posting.ref, loan) };
  };
  for (const c of p.cells.movements) {
    if (!cash.has(c.accountId) || c.kind === 'opening') continue;
    if (c.kind === 'transfer') {
      // Entre cuentas de efectivo no hay flujo. Lo que va a una tarjeta sí: es pagarla.
      if (c.otherAccountId !== null && !cash.has(c.otherAccountId)) {
        yield place({ ref: { to: 'money', id: c.otherAccountId }, minor: c.direction === 'in' ? -c.amountMinor : c.amountMinor }, c.slot, false);
      }
    } else for (const posting of postMovement(c)) if (posting.ref.to !== 'money') yield place(posting, c.slot, c.loan);
  }
  for (const c of p.cells.taxes) if (cash.has(c.accountId)) for (const posting of postTaxes(c, [c.tax])) yield place(posting, c.slot, false);
  for (const v of p.cells.shifts) if (cash.has(v.accountId)) for (const posting of v.postings) yield place(posting, v.slot, false);
}

export function cashFlow(chart: Chart, header: Header, range: { from: IsoDate; to: IsoDate }, now: CashPeriod, compare: (ComparePeriod & { period: CashPeriod }) | null): Omit<CashFlow, 'scheduledMinor'> {
  const comparing = compare !== null;
  const lines = new Map<string, FlowLine>();
  const openings: Minor[] = [0, 0];
  [now, ...(compare === null ? [] : [compare.period])].forEach((p, i) => {
    const documentDate = i === 0 ? range.to : compare!.to;
    const cash = new Set(cashAccountIds(chart, documentDate));
    for (const c of p.cells.movements) if (c.kind === 'opening' && cash.has(c.accountId)) openings[i] = openings[i]! + (c.direction === 'in' ? c.amountMinor : -c.amountMinor);
    for (const { account, minor, loan } of cashPostings(chart, p, cash, documentDate)) {
      const key = `${account.id}:${loan ?? ''}`;
      const line = lines.get(key) ?? { section: flowSection(chart, account, loan), account, loan, minor: [0, 0] };
      line.minor[i] = line.minor[i]! - minor;
      lines.set(key, line);
    }
  });

  // Como se cuenta: primero lo vendido y lo gastado; después lo que movió cuentas por cobrar, tarjetas e impuestos.
  const order = new Map([...chart.accounts.filter((a) => isResultClass(a.class)), ...chart.accounts.filter((a) => !isResultClass(a.class))].map((a, n) => [a.id, n]));
  const cash = cashAccountIds(chart, range.to);
  const make = <K extends CashFlowSection>(key: K): FigureSection<K> => {
    // En cada sección, por cobrar y por pagar son o todo fiado (operación) o todo préstamo.
    const open = (accountIds: Id[]): BookOpen => ({ type: 'ledger', accountIds, from: range.from, to: range.to, cashOnly: true, loans: key !== 'operating' });
    const found = [...lines.entries()]
      .filter(([, l]) => l.section === key && (l.minor[0] !== 0 || (comparing && l.minor[1] !== 0)))
      .sort(([, a], [, b]) => order.get(a.account.id)! - order.get(b.account.id)! || Number(a.loan) - Number(b.loan))
      .map(([k, l]): FigureLine => ({
        key: k,
        account: refOf(l.account),
        ...figure(l.minor[0]!, comparing ? l.minor[1]! : null, open([l.account.id])),
      }));
    return section(key, found, comparing, open([...new Set(found.map((l) => l.account!.accountId))]));
  };
  const operating = make('operating');
  const investing = make('investing');
  const financing = make('financing');
  const total = (pick: 'minor' | 'compareMinor') => operating.total[pick]! + investing.total[pick]! + financing.total[pick]!;
  const cashLedger = (from: IsoDate | null, to: IsoDate): BookOpen => ({ type: 'ledger', accountIds: [...new Set(cash.map((id) => chart.resolve({ to: 'money', id }, range.to).id))], from, to });
  const openingBalances = figure(openings[0]!, comparing ? openings[1]! : null, { type: 'movements', filter: { kinds: ['opening'], accountIds: cash, period: { from: range.from, to: range.to } } });
  const net = figure(total('minor'), comparing ? total('compareMinor') : null, cashLedger(range.from, range.to));
  const opening = figure(now.openingMinor, compare?.period.openingMinor ?? null, { type: 'money_accounts', ids: cash });
  return {
    ...header, basis: 'cash', from: range.from, to: range.to,
    compare: compare === null ? null : { with: compare.with, from: compare.from, to: compare.to },
    opening, operating, investing, financing, openingBalances, net,
    closing: figure(
      opening.minor + net.minor + openingBalances.minor, comparing ? opening.compareMinor! + net.compareMinor! + openingBalances.compareMinor! : null,
      cashLedger(null, range.to),
    ),
  };
}
