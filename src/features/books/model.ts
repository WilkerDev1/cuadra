// Lo que las pantallas de Libros deciden, sin React. No suma dinero: cada cifra llega hecha de `cuadra.books`.
import type {
  AdjustmentInput, BalanceSheet, BookAccount, BookOpen, BooksCheck, CashFlow, Catalog, CatalogAccount, CheckIssue, CheckItem, Figure, FigureLine, Id, IncomeStatement, IsoDate, LedgerClass, LinkView, Minor,
} from '../../core';
import type { Compare } from './open';

// ── Estados: el mismo esqueleto en la tabla, en la lista del teléfono y en el papel ──

export interface StatementGroup {
  type: 'group';
  key: string;
  /** Clave del título: «Gastos». */
  title: string;
  /** Clave del renglón que la cierra: «Total de gastos». */
  close: string;
  total: Figure;
  lines: FigureLine[];
  groups: StatementGroup[];
}
export interface StatementFigure {
  type: 'figure';
  key: string;
  title: string;
  figure: Figure;
  /** `double`: la última línea del documento. */
  rule: 'none' | 'single' | 'double';
}
export type StatementBlock = StatementGroup | StatementFigure;

const group = (key: string, title: string, close: string, section: { lines: FigureLine[]; total: Figure }): StatementGroup => ({ type: 'group', key, title, close, total: section.total, lines: section.lines, groups: [] });
const single = (key: string, title: string, value: Figure, rule: StatementFigure['rule'] = 'single'): StatementFigure => ({ type: 'figure', key, title, figure: value, rule });
const nothing = (f: Figure) => f.minor === 0 && (f.compareMinor ?? 0) === 0;

/** Sin costo no hay ganancia bruta: sería repetir los ingresos. */
export function incomeBlocks(s: IncomeStatement): StatementBlock[] {
  return [
    group('income', 'books.income.income', 'books.total.income', s.income),
    ...(s.cost.lines.length === 0 ? [] : [group('cost', 'books.income.cost', 'books.total.cost', s.cost), single('gross', 'books.income.gross', s.gross)]),
    ...(s.otherIncome.lines.length === 0 ? [] : [group('other_income', 'books.income.other_income', 'books.total.other_income', s.otherIncome)]),
    group('expense', 'books.income.expense', 'books.total.expense', s.expense),
    single('net', 'books.income.net', s.net, 'double'),
  ];
}

/**
 * `from`: el periodo que se está mirando. El saldo de una cuenta se abre con lo que traía y lo de ese periodo, que da la
 * misma cifra que abrirla desde siempre y no cambia de periodo a quien mira.
 */
export function balanceBlocks(s: BalanceSheet, from: IsoDate | null = null): StatementBlock[] {
  const here = <F extends Figure>(f: F): F => (f.open.type === 'ledger' && from !== null ? { ...f, open: { ...f.open, from } } : f);
  const kept = <S extends { lines: FigureLine[]; total: Figure }>(x: S): S => ({ ...x, lines: x.lines.map(here), total: here(x.total) });
  const side = (key: 'assets' | 'liabilities', title: string): StatementGroup => {
    const sections = [s[key].current, s[key].nonCurrent].filter((x) => x.lines.length > 0).map(kept);
    return {
      type: 'group', key, title, close: `books.balance.${key}`, total: here(s[key].total),
      // Con una sola clase de plazo, partirla solo añade un renglón con la misma cifra.
      lines: sections.length === 1 ? sections[0]!.lines : [],
      groups: sections.length < 2 ? [] : sections.map((x) => group(`${key}.${x.key}`, `books.part.${key}.${x.key}`, `books.total.${key}.${x.key}`, x)),
    };
  };
  return [
    { ...side('assets', 'books.class.asset') },
    side('liabilities', 'books.class.liability'),
    group('equity', 'books.class.equity', 'books.balance.equity', kept(s.equity)),
    single('both', 'books.balance.liabilitiesAndEquity', here(s.liabilitiesAndEquity), 'double'),
  ];
}

export function cashBlocks(s: CashFlow): StatementBlock[] {
  return [
    single('opening', 'books.cash.opening', s.opening, 'none'),
    ...[s.operating, s.investing, s.financing].filter((x) => x.lines.length > 0).map((x) => group(x.key, `books.cash.${x.key}`, `books.total.${x.key}`, x)),
    ...(nothing(s.openingBalances) ? [] : [single('openingBalances', 'books.cash.openingBalances', s.openingBalances, 'none')]),
    single('net', 'books.cash.net', s.net),
    single('closing', 'books.cash.closing', s.closing, 'double'),
  ];
}

const figuresOf = (b: StatementBlock): Figure[] => (b.type === 'figure' ? [b.figure] : [b.total, ...b.lines, ...b.groups.flatMap(figuresOf)]);
/** ¿Hay algo en el periodo, o con qué compararlo? */
export const hasFigures = (blocks: readonly StatementBlock[]): boolean => blocks.flatMap(figuresOf).some((f) => !nothing(f));
export const hasBefore = (blocks: readonly StatementBlock[]): boolean => blocks.flatMap(figuresOf).some((f) => (f.compareMinor ?? 0) !== 0);

/** Las columnas de antes: las que se piden siempre; las de costumbre, solo si hubo algo. */
export const showsBefore = (blocks: readonly StatementBlock[], chosen: Compare | null): boolean => chosen !== 'none' && (chosen !== null || hasBefore(blocks));

/** Nombre de una línea: el de su cuenta o el de lo que se calcula (resultado del ejercicio). */
export const lineTitle = (line: FigureLine, t: (key: string) => string): string => line.account?.name ?? t(`books.balance.${line.key}`);

/** «12 %», «−4.5 %». Sin decimales a partir de 10. */
export function shareText(share: number, locale: string): string {
  const percent = Math.abs(share) * 100;
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: percent < 10 ? 1 : 0, signDisplay: 'exceptZero' }).format(share).replace('-', '−');
}

/** Clave de cómo se llama el resultado: ganancia o pérdida en un negocio; lo que quedó o faltó, en una casa. */
export const heroLabel = (kind: Catalog['kind'] | undefined, minor: Minor): string => `books.hero.${kind === 'business' || kind === 'professional' ? 'firm' : 'people'}.${minor < 0 ? 'down' : 'up'}`;

// ── Las dos mitades ──────────────────────────────────────────────────────────────────

/** El color de cada cosa: el mismo en el dibujo, en la hoja y en la balanza. */
export const TINT: Record<string, string> = {
  asset: 'var(--tint-2)', liability: 'var(--tint-5)', equity: 'var(--c-highlight)', income: 'var(--c-in)', cost: 'var(--tint-3)', expense: 'var(--tint-4)',
  assets: 'var(--tint-2)', liabilities: 'var(--tint-5)', other_income: 'var(--tint-1)',
  // Solo se pinta si faltó: si quedó algo, va en lima.
  net: 'var(--c-warn)', closing: 'var(--c-warn)',
  opening: 'var(--tint-2)', operating: 'var(--c-in)', investing: 'var(--tint-3)', financing: 'var(--tint-4)', openingBalances: 'var(--tint-8)',
};

/** El color de un trozo de las dos mitades. El patrimonio en contra es lo que falta, como en el resultado: el lima es para lo que hay. */
export const sideTint = (h: { key: string; strong: boolean }): string => (h.key === 'equity' && !h.strong ? 'var(--c-warn)' : (TINT[h.key] ?? ''));

export interface Half {
  key: string;
  title: string;
  /** Lo que mide, siempre positivo. */
  minor: Minor;
  /** La cifra con su signo, que es la que se escribe: cambiar de lado no la vuelve a favor. */
  figure: Minor;
  open: BookOpen;
  /** Lo que se vino a mirar, si es a favor. */
  strong: boolean;
}
export type Halves = [Half[], Half[]];

/** De qué lado va cada bloque, y si es lo que se vino a mirar. Lo que no está (sumas de paso) no se dibuja. */
const SIDE: Record<string, 0 | 1> = { income: 0, other_income: 0, cost: 1, expense: 1, net: 1, assets: 0, liabilities: 1, equity: 1, opening: 0, openingBalances: 0, operating: 0, investing: 0, financing: 0, closing: 1 };
const ASKED: readonly string[] = ['net', 'equity', 'closing'];
const totalOf = (b: StatementBlock): Figure => (b.type === 'group' ? b.total : b.figure);

/** Todo estado es una igualdad. Lo que sale en negativo pasa al otro lado, y las dos mitades siguen sumando lo mismo. */
export function halvesOf(blocks: readonly StatementBlock[]): Halves {
  const out: Halves = [[], []];
  // En el flujo, el aumento ya está en lo que queda al final.
  const flow = blocks.some((b) => b.key === 'closing');
  for (const b of blocks) {
    const side = SIDE[b.key];
    const { minor, open } = totalOf(b);
    if (side === undefined || minor === 0 || (flow && b.key === 'net')) continue;
    out[minor > 0 ? side : side === 0 ? 1 : 0].push({ key: b.key, title: b.title, minor: Math.abs(minor), figure: minor, open, strong: ASKED.includes(b.key) && minor > 0 });
  }
  return out;
}

/** Hacia dónde mueve la cifra de arriba lo que crece en cada bloque. */
const LIFTS: Record<string, 1 | -1> = { income: 1, other_income: 1, cost: -1, expense: -1, assets: 1, liabilities: -1, operating: 1, investing: 1, financing: 1 };
const linesOf = (g: StatementGroup): FigureLine[] => [...g.lines, ...g.groups.flatMap(linesOf)];

/** La línea que más explica un cambio, si explica al menos la tercera parte. */
export function moverOf(changeMinor: Minor | null, blocks: readonly StatementBlock[]): FigureLine | null {
  if (changeMinor === null || changeMinor === 0) return null;
  const way = Math.sign(changeMinor);
  const [first] = blocks
    .flatMap((b) => (b.type === 'group' ? linesOf(b).map((line) => ({ line, by: (line.changeMinor ?? 0) * (LIFTS[b.key] ?? 0) * way })) : []))
    .sort((x, y) => y.by - x.by);
  return first === undefined || first.by * 3 < Math.abs(changeMinor) ? null : first.line;
}

// ── Lo que falta por arreglar ────────────────────────────────────────────────────────

export interface Fix {
  key: string;
  code: CheckIssue['code'];
  item: CheckItem;
}
/** Una fila por cosa que arreglar, las que más dinero mueven primero. */
export function fixesOf(check: BooksCheck): Fix[] {
  return check.issues
    .filter((i) => i.level === 'fix' && i.code !== 'tax_without_category') // ya está en los movimientos sin categoría
    .flatMap((i) => i.items.map((item) => ({ key: `${i.code}:${item.id}`, code: i.code, item })))
    .sort((a, b) => b.item.minor - a.item.minor || a.key.localeCompare(b.key));
}
export const reviewsOf = (check: BooksCheck): CheckIssue[] => check.issues.filter((i) => i.level === 'review');

// ── Cuentas ──────────────────────────────────────────────────────────────────────────

export const CLASSES: readonly LedgerClass[] = ['asset', 'liability', 'equity', 'income', 'cost', 'expense'];
export const codeName = (a: Pick<BookAccount, 'code' | 'name'>): string => `${a.code} ${a.name}`;

/** Lo más probable primero: una salida suele ser gasto o costo; una entrada, ingreso. */
const LIKELY: Record<LinkView['source'], readonly LedgerClass[]> = {
  option_out: ['expense', 'cost', 'asset', 'liability', 'equity', 'income'],
  option_in: ['income', 'liability', 'equity', 'asset', 'expense', 'cost'],
  account: ['asset', 'liability', 'equity', 'income', 'cost', 'expense'],
  tax_in: ['liability', 'asset', 'expense', 'cost', 'income', 'equity'],
  tax_out: ['asset', 'expense', 'cost', 'liability', 'income', 'equity'],
};
/** Cuentas a las que puede ir algo. Las de «sin clasificar» no se ofrecen: es de donde se quiere salir. */
export function accountsFor(catalog: Catalog, source: LinkView['source'], opts: { card?: boolean; current?: Id } = {}): CatalogAccount[] {
  const order = LIKELY[source];
  const fits = (a: CatalogAccount) =>
    a.id === opts.current ||
    (a.archivedAt === null && a.systemKey !== 'unclassified_in' && a.systemKey !== 'unclassified_out' && (source === 'account' ? a.class === (opts.card === true ? 'liability' : 'asset') : a.postable));
  return catalog.accounts.filter(fits).sort((a, b) => order.indexOf(a.class) - order.indexOf(b.class) || catalog.accounts.indexOf(a) - catalog.accounts.indexOf(b));
}

export interface ChartRow {
  account: CatalogAccount;
  /** Lo que entra en ella, por su nombre. */
  sources: LinkView[];
}
/** El catálogo por clases. Sin `all`, solo lo que se usa: con saldo, con algo que entra o creado a mano. */
export function chartGroups(catalog: Catalog, links: readonly LinkView[], used: ReadonlySet<Id>, all: boolean): Array<{ class: LedgerClass; rows: ChartRow[]; hidden: number }> {
  const into = new Map<Id, LinkView[]>();
  for (const l of links) if (l.active) into.set(l.target.accountId, [...(into.get(l.target.accountId) ?? []), l]);
  return CLASSES.map((cls) => {
    const rows = catalog.accounts.filter((a) => a.class === cls).map((account) => ({ account, sources: into.get(account.id) ?? [] }));
    const shown = all ? rows : rows.filter((r) => r.account.archivedAt === null && (used.has(r.account.id) || r.sources.length > 0 || (r.account.systemKey === null && r.account.stored)));
    return { class: cls, rows: shown, hidden: rows.length - shown.length };
  });
}

export type LinkSection = 'out' | 'in' | 'money' | 'tax';
export function linkSections(links: readonly LinkView[], only: ReadonlySet<Id> | null): Array<{ key: LinkSection; rows: LinkView[] }> {
  const of: Record<LinkView['source'], LinkSection> = { option_out: 'out', option_in: 'in', account: 'money', tax_in: 'tax', tax_out: 'tax' };
  const rank = (l: LinkView) => (l.how === 'none' ? 0 : 1);
  return (['out', 'in', 'money', 'tax'] as const)
    .map((key) => ({ key, rows: links.filter((l) => of[l.source] === key && (only === null ? l.active : only.has(l.sourceId))).sort((a, b) => rank(a) - rank(b)) }))
    .filter((s) => s.rows.length > 0);
}

// ── Asiento de ajuste ────────────────────────────────────────────────────────────────

export interface DraftLine {
  key: number;
  accountId: Id | null;
  debit: string;
  credit: string;
  note: string;
}
export interface Draft {
  date: IsoDate;
  memo: string;
  lines: DraftLine[];
}
export const emptyLine = (key: number): DraftLine => ({ key, accountId: null, debit: '', credit: '', note: '' });
export const isBlank = (l: DraftLine): boolean => l.accountId === null && l.debit.trim() === '' && l.credit.trim() === '';

export type DraftProblem = { at: 'memo' | 'date' | 'account' | 'amount' | 'lines' | 'balance'; line?: number };
export interface DraftCheck {
  debitMinor: Minor;
  creditMinor: Minor;
  /** Lo que falta y en qué lado. `null`: cuadra. */
  missing: { side: 'debit' | 'credit'; minor: Minor } | null;
  /** El primero es a donde va el foco. */
  problems: DraftProblem[];
}

/** `parse` da el monto en unidad menor, o `null` si no se entiende. Vacío es cero. */
export function checkDraft(draft: Draft, parse: (text: string) => Minor | null): DraftCheck & { lines: AdjustmentInput['lines'] } {
  const problems: DraftProblem[] = [];
  if (draft.memo.trim() === '') problems.push({ at: 'memo' });
  if (draft.date === '') problems.push({ at: 'date' });
  const lines: AdjustmentInput['lines'] = [];
  let [debitMinor, creditMinor] = [0, 0];
  for (const l of draft.lines) {
    if (isBlank(l)) continue;
    const [debit, credit] = [l.debit, l.credit].map((text) => (text.trim() === '' ? 0 : parse(text)));
    if (l.accountId === null) problems.push({ at: 'account', line: l.key });
    if (debit === null || credit === null || debit === undefined || credit === undefined || debit < 0 || credit < 0 || debit > 0 === credit > 0) {
      problems.push({ at: 'amount', line: l.key });
      continue;
    }
    debitMinor += debit;
    creditMinor += credit;
    if (l.accountId !== null) lines.push({ ledgerAccountId: l.accountId, ...(debit > 0 ? { debitMinor: debit } : { creditMinor: credit }), ...(l.note.trim() === '' ? {} : { note: l.note.trim() }) });
  }
  const gap = debitMinor - creditMinor;
  const missing = gap === 0 ? null : gap > 0 ? { side: 'credit' as const, minor: gap } : { side: 'debit' as const, minor: -gap };
  if (problems.every((p) => p.line === undefined)) {
    if (lines.length < 2) problems.push({ at: 'lines' });
    else if (missing !== null) problems.push({ at: 'balance' });
  }
  return { debitMinor, creditMinor, missing, problems, lines };
}

/** Pone lo que falta donde menos se note: en una línea con cuenta y sin monto; si no hay, en una nueva. */
export function fillMissing(lines: readonly DraftLine[], missing: NonNullable<DraftCheck['missing']>, write: (minor: Minor) => string, nextKey: number): DraftLine[] {
  const text = write(missing.minor);
  const put = (l: DraftLine): DraftLine => ({ ...l, debit: missing.side === 'debit' ? text : '', credit: missing.side === 'credit' ? text : '' });
  const at = lines.findIndex((l) => l.debit.trim() === '' && l.credit.trim() === '');
  return at >= 0 ? lines.map((l, i) => (i === at ? put(l) : l)) : [...lines, put(emptyLine(nextKey))];
}

// ── Asientos que se repiten en todo libro ──

export type AdjustTemplateId = 'depreciacion' | 'nomina' | 'itbis';
/** Las dos cuentas de serie de cada uno: la del debe y la del haber. */
const TEMPLATE_KEYS: Record<AdjustTemplateId, readonly [debit: string, credit: string]> = {
  depreciacion: ['depreciation', 'accumulated_depreciation'],
  nomina: ['payroll', 'payable'],
  itbis: ['vat_payable', 'vat_advance'],
};
export const isTemplate = (id: string | null): id is AdjustTemplateId => id !== null && Object.hasOwn(TEMPLATE_KEYS, id);
const templateAccounts = (accounts: readonly CatalogAccount[], id: AdjustTemplateId) =>
  TEMPLATE_KEYS[id].map((key) => accounts.find((a) => a.postable && a.systemKey === key)?.id ?? null);

/** Los que este catálogo puede empezar: con sus dos cuentas. */
export const templatesFor = (accounts: readonly CatalogAccount[]): AdjustTemplateId[] =>
  (Object.keys(TEMPLATE_KEYS) as AdjustTemplateId[]).filter((id) => !templateAccounts(accounts, id).includes(null));

export const templateDraft = (id: AdjustTemplateId, accounts: readonly CatalogAccount[], date: IsoDate, memo: string): Draft => ({
  date,
  memo,
  lines: templateAccounts(accounts, id).map((accountId, i) => ({ ...emptyLine(i + 1), accountId })),
});
