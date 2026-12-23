// Los libros como tablas neutras (ARCHITECTURE.md 3.11): cada documento → Sheet, con sus totales ya puestos. Lo que sale
// de aquí va tal cual al CSV o al XLSX. Los textos son los mismos de la pantalla (claves 'books.*').
import type {
  BalanceSheet, BookHeader, CashFlow, Figure, FigureSection, IncomeStatement, JournalBook, LedgerBook, LineSource, TrialBalance,
} from '../books/types';
import type { BooksPack } from '../services/books';
import type { IsoDate } from '../types';
import { label, sheetName, type Cell, type Sheet, type SheetColumn, type Translate } from './tabular';

export interface BookSheetOptions {
  t?: Translate;
  /** Cómo se escribe una fecha dentro de un texto. Por defecto, 15/06/2026. */
  date?: (iso: IsoDate) => string;
}

const dmy = (iso: IsoDate): string => iso.split('-').reverse().join('/');
const col = (o: BookSheetOptions, key: string, type: SheetColumn['type'], width?: number): SheetColumn => ({ key, header: label(o.t, `export.col.${key}`), type, ...(width === undefined ? {} : { width }) });
/** Un cero en una columna de debe o haber estorba más que un hueco. */
const blank = (minor: number): Cell => (minor === 0 ? null : minor);

function periodText(o: BookSheetOptions, from: IsoDate | null, to: IsoDate): string {
  const show = o.date ?? dmy;
  return from === null ? label(o.t, 'export.books.until', { to: show(to) }) : label(o.t, 'export.books.range', { from: show(from), to: show(to) });
}

// ── Estados: una fila por línea, con títulos y totales ───────────────────────────────

/** Columnas de un estado: código, concepto, la cifra de ahora y, si se compara, la de antes y el cambio. */
function statement(name: string, header: BookHeader, o: BookSheetOptions, now: string, before: string | null, fill: (add: Rows) => void): Sheet {
  const rows: Cell[][] = [];
  const figure = (f: Figure): Cell[] => [f.minor, ...(before === null ? [] : [f.compareMinor, f.changeMinor])];
  const empty = figure({ minor: 0, compareMinor: 0, changeMinor: 0, changeShare: null, open: { type: 'debts', ids: [] } }).map(() => null);
  const add: Rows = {
    title: (key) => rows.push([null, label(o.t, key), ...empty]),
    lines: (section) => {
      for (const l of section.lines) rows.push([l.account?.code ?? null, l.account?.name ?? label(o.t, `books.balance.${l.key}`), ...figure(l)]);
    },
    total: (key, f) => rows.push([null, label(o.t, key), ...figure(f)]),
    scheduled: (key, f, laterMinor) => {
      if (laterMinor !== 0) rows.push([null, label(o.t, key), f.minor + laterMinor, ...empty.slice(1)]);
    },
  };
  fill(add);
  return {
    name,
    columns: [
      col(o, 'code', 'text', 12), col(o, 'concept', 'text', 40), { key: 'amount', header: now, type: 'money', width: 24 },
      ...(before === null ? [] : [{ key: 'before', header: before, type: 'money', width: 24 } as const, col(o, 'change', 'money')]),
    ],
    rows,
    currency: header.currency,
  };
}
interface Rows {
  title(key: string): void;
  lines(section: FigureSection<string>): void;
  total(key: string, f: Figure): void;
  /** La cifra que cierra contando lo ya fechado, si hay algo posterior. */
  scheduled(key: string, f: Figure, laterMinor: number): void;
}

export function incomeStatementToSheet(s: IncomeStatement, o: BookSheetOptions = {}): Sheet {
  const before = s.compare === null ? null : periodText(o, s.compare.from, s.compare.to);
  return statement(label(o.t, 'export.sheet.income'), s, o, periodText(o, s.from, s.to), before, (add) => {
    for (const [section, total] of [[s.income, 'totalIncome'], [s.cost, 'totalCost']] as const) {
      add.title(`books.income.${section.key}`);
      add.lines(section);
      add.total(`export.books.${total}`, section.total);
    }
    add.total('books.income.gross', s.gross);
    for (const [section, total] of [[s.otherIncome, 'totalOtherIncome'], [s.expense, 'totalExpense']] as const) {
      add.title(`books.income.${section.key}`);
      add.lines(section);
      add.total(`export.books.${total}`, section.total);
    }
    add.total('books.income.net', s.net);
    add.scheduled('books.income.net.scheduled', s.net, s.scheduledMinor);
  });
}

export function balanceSheetToSheet(s: BalanceSheet, o: BookSheetOptions = {}): Sheet {
  return statement(label(o.t, 'export.sheet.balance'), s, o, periodText(o, null, s.to), s.compareTo === null ? null : periodText(o, null, s.compareTo), (add) => {
    for (const [cls, side, total] of [['asset', s.assets, 'assets'], ['liability', s.liabilities, 'liabilities']] as const) {
      add.title(`books.class.${cls}`);
      for (const section of [side.current, side.nonCurrent]) {
        if (section.lines.length === 0) continue;
        add.title(`books.balance.${section.key}`);
        add.lines(section);
      }
      add.total(`books.balance.${total}`, side.total);
    }
    add.title('books.class.equity');
    add.lines(s.equity);
    add.total('books.balance.equity', s.equity.total);
    add.total('books.balance.liabilitiesAndEquity', s.liabilitiesAndEquity);
  });
}

export function cashFlowToSheet(s: CashFlow, o: BookSheetOptions = {}): Sheet {
  const before = s.compare === null ? null : periodText(o, s.compare.from, s.compare.to);
  return statement(label(o.t, 'export.sheet.cash'), s, o, periodText(o, s.from, s.to), before, (add) => {
    add.total('books.cash.opening', s.opening);
    for (const section of [s.operating, s.investing, s.financing]) {
      add.title(`books.cash.${section.key}`);
      add.lines(section);
      add.total(`export.books.total_${section.key}`, section.total);
    }
    if (s.openingBalances.minor !== 0 || (s.openingBalances.compareMinor ?? 0) !== 0) add.total('books.cash.openingBalances', s.openingBalances);
    add.total('books.cash.net', s.net);
    add.total('books.cash.closing', s.closing);
    add.scheduled('books.cash.net.scheduled', s.net, s.scheduledMinor);
  });
}

// ── Balanza, diario y mayor: una tabla por fila ──────────────────────────────────────

export function trialBalanceToSheet(s: TrialBalance, o: BookSheetOptions = {}): Sheet {
  const keys = ['openingDebit', 'openingCredit', 'debit', 'credit', 'closingDebit', 'closingCredit'] as const;
  return {
    name: label(o.t, 'export.sheet.trial'),
    columns: [col(o, 'code', 'text', 12), col(o, 'account', 'text', 34), col(o, 'class', 'text', 12), ...keys.map((k) => col(o, k, 'money'))],
    rows: [
      ...s.rows.map((r): Cell[] => [r.code, r.name, label(o.t, `books.class.${r.class}`), ...keys.map((k) => blank(r[`${k}Minor`]))]),
      [null, label(o.t, 'export.total'), null, ...keys.map((k) => s.totals[`${k}Minor`])],
    ],
    currency: s.currency,
  };
}

function sourceText(o: BookSheetOptions, s: LineSource): string {
  const params: Record<string, string | number> = 'seq' in s ? { seq: s.seq } : 'number' in s ? { number: s.number } : {};
  return label(o.t, `books.source.${s.type}`, params);
}

/** Una fila por apunte. El número de asiento es su lugar en el periodo. */
export function journalToSheet(s: JournalBook, o: BookSheetOptions = {}): Sheet {
  const rows = s.entries.flatMap((e) =>
    e.lines.map((l): Cell[] => [e.position, e.date, l.note === '' ? e.memo : `${e.memo}: ${l.note}`, l.code, l.name, blank(l.debitMinor), blank(l.creditMinor), sourceText(o, l.source)]));
  const total = s.entries.reduce((sum, e) => sum + e.totalMinor, 0);
  return {
    name: label(o.t, 'export.sheet.journal'),
    columns: [
      col(o, 'entry', 'integer', 9), col(o, 'date', 'date'), col(o, 'memo', 'text', 36), col(o, 'code', 'text', 12), col(o, 'account', 'text', 30), col(o, 'debit', 'money'), col(o, 'credit', 'money'),
      col(o, 'source', 'text', 20),
    ],
    rows: [...rows, [null, null, label(o.t, 'export.total'), null, null, total, total, null]],
    currency: s.currency,
  };
}

/** Todas las cuentas seguidas: saldo inicial, líneas con saldo corrido y total de cada una. */
export function ledgersToSheet(books: readonly LedgerBook[], header: Pick<BookHeader, 'currency'>, o: BookSheetOptions = {}): Sheet {
  const rows = books.flatMap((b): Cell[][] => {
    const code = b.accounts.map((a) => a.code).join(', ');
    const name = b.accounts.map((a) => a.name).join(', ');
    return [
      [code, name, b.from, label(o.t, 'export.books.opening'), null, null, null, b.openingMinor, null],
      ...b.lines.map((l): Cell[] => [l.account.code, l.account.name, l.date, l.memo, l.against.map((a) => a.name).join(', ') || null, blank(l.debitMinor), blank(l.creditMinor), l.balanceMinor, sourceText(o, l.source)]),
      [code, name, b.to, label(o.t, 'export.total'), null, b.debitMinor, b.creditMinor, b.closingMinor, null],
    ];
  });
  return {
    name: label(o.t, 'export.sheet.ledger'),
    columns: [
      col(o, 'code', 'text', 12), col(o, 'account', 'text', 30), col(o, 'date', 'date'), col(o, 'memo', 'text', 36), col(o, 'against', 'text', 30), col(o, 'debit', 'money'), col(o, 'credit', 'money'),
      col(o, 'running', 'money'), col(o, 'source', 'text', 20),
    ],
    rows,
    currency: header.currency,
  };
}

/** El libro completo: portada con el periodo y la base de cada documento, y una hoja por documento. */
export function booksToSheets(pack: BooksPack, o: BookSheetOptions = {}): Sheet[] {
  const taken = new Set<string>();
  const head = pack.trialBalance;
  const documents: Array<[Sheet, BookHeader]> = [
    [incomeStatementToSheet(pack.incomeStatement, o), pack.incomeStatement],
    [balanceSheetToSheet(pack.balanceSheet, o), pack.balanceSheet],
    [cashFlowToSheet(pack.cashFlow, o), pack.cashFlow],
    [trialBalanceToSheet(head, o), head],
    [journalToSheet(pack.journal, o), pack.journal],
    [ledgersToSheet(pack.ledgers, head, o), head],
  ];
  const cover: Sheet = {
    name: label(o.t, 'export.sheet.books'),
    columns: [col(o, 'document', 'text', 26), col(o, 'period', 'text', 28), col(o, 'basis', 'text', 70)],
    rows: [[head.workspaceName, periodText(o, head.from, head.to), null], ...documents.map(([sheet, doc]): Cell[] => [sheet.name, periodText(o, doc.from, doc.to), label(o.t, `books.basis.${doc.basis}`)])],
  };
  return [cover, ...documents.map(([sheet]) => sheet)].map((sheet) => ({ ...sheet, name: sheetName(sheet.name, taken) }));
}
