// El documento del informe: encabezado, estado por cuenta, reparto por campos, transferencias y movimientos.
// Se pinta igual en pantalla (hoja sobre fondo hundido) y al imprimir (`@media print` en reports.css).
import { useId, useMemo, type CSSProperties, type ReactNode } from 'react';
import type { Account, Currency, ReportDocument, StatementLine, SummaryGroup, TransactionRow } from '../../core';
import { toIsoDate } from '../../core';
import { periodText } from '../../app/data/period';
import { useT } from '../../i18n';
import { formatDate, formatDayMonth } from '../../i18n/format';
import { AmountText, MoneyNotes, Table, type TableColumn } from '../../ui';
import { amountRem, chunkByMonth, filterLines, hasSection, isBig, joinNames, longestAmount, lowerFirst, SHEET_REM, withRunningBalances } from './model';

export interface ReportPaperProps {
  doc: ReportDocument;
  /** Título del informe (nombre de la vista guardada o «Informe resumido»). */
  title: string;
  /** Línea bajo el título cuando éste es el nombre de una vista guardada. */
  kindLine?: string | undefined;
  /** Reducción a escala para que la hoja de Carta quepa en el escenario (tableta). */
  zoom?: number | null | undefined;
  /** El código con que se entrega, al pie. */
  code?: string;
  /** En una pantalla estrecha cada tabla es una lista: el nombre con su cifra y, debajo, de dónde sale. */
  narrow?: boolean;
}

// Las líneas por cuenta traen además su cuenta: solo se miran las cifras.
const isZeroLine = (l: StatementLine) => Object.values(l).every((v) => typeof v !== 'number' || v === 0);

/** ¿Hay algo que mostrar? Un informe sin cuentas con cifras no tiene estado que contar. */
export function isEmptyReport(doc: ReportDocument): boolean {
  return doc.byAccount.every((l) => isZeroLine(l)) && isZeroLine(doc.statement);
}

function issued(at: string): { date: string; time: string } {
  const d = new Date(at);
  return {
    date: formatDate(toIsoDate(d)),
    time: new Intl.DateTimeFormat('es-DO', { hour: 'numeric', minute: '2-digit' }).format(d),
  };
}

/**
 * Cómo se nombra el periodo. Unas fechas sueltas, como las de un periodo cortado en hoy, se dicen cortas
 * («1–23 dic 2026»). Un nombre («2026») lleva debajo sus fechas, salvo que ya sea ese mes completo («noviembre 2026»).
 */
function periodHeading(doc: ReportDocument): { name: string; range: string | null } {
  const { from, to, label } = doc.meta.period;
  if (from === null || to === null) return { name: label, range: null };
  if (label.includes(formatDate(from)) && label.includes(formatDate(to))) return { name: periodText(from, to), range: null };
  const fullMonth = from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && to === lastDayOf(to);
  if (from === to || (fullMonth && /\d{4}/.test(label))) return { name: label, range: null };
  return { name: label, range: `${formatDate(from)} – ${formatDate(to)}` };
}

function lastDayOf(iso: string): string {
  const [y = 0, m = 1] = iso.split('-').map(Number);
  return `${iso.slice(0, 8)}${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

function monthName(month: string): string {
  const [y = 0, m = 1] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('es-DO', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** Título del documento: «Informe resumido por Categoría y Centro». */
export function documentTitle(t: (k: string, p?: Record<string, string | number>) => string, doc: ReportDocument): string {
  const base = t(doc.meta.form === 'detailed' ? 'docTitle.detailed' : 'docTitle.summary');
  const names = doc.byField.map((b) => lowerFirst(b.field.label));
  return names.length === 0 ? base : t('docTitle.by', { title: base, fields: joinNames(names) });
}

export const PAPER_WIDTH_REM = 46;
/** Por debajo de este ancho útil (px) la hoja deja de reducirse y las tablas se apilan (teléfono). */
export const PAPER_MIN_FIT_PX = 540;

/** Zoom con el que cabe la hoja en el escenario: `null` = sin reducir (cabe, o es un teléfono y se apila). */
export function paperZoom(stageInnerPx: number, rootFontPx = 16): number | null {
  const paper = PAPER_WIDTH_REM * rootFontPx;
  if (stageInnerPx >= paper || stageInnerPx < PAPER_MIN_FIT_PX) return null;
  return stageInnerPx / paper;
}

/** Todas las cifras de la hoja: la más larga dice cuánto sitio piden las columnas. */
function* amountsOf(doc: ReportDocument): Generator<number> {
  for (const l of [doc.statement, ...doc.byAccount]) for (const v of Object.values(l)) if (typeof v === 'number') yield v;
  for (const b of doc.byField) for (const g of b.groups) yield* [g.inMinor, g.outMinor, g.netMinor];
}

export function ReportPaper({ doc, title, kindLine, zoom, code, narrow = false }: ReportPaperProps) {
  const t = useT('reports');
  const titleId = useId();
  const { currency } = doc.meta;
  const emitted = issued(doc.meta.generatedAt);
  const period = periodHeading(doc);
  const filters = filterLines(doc.meta.filterDescription);
  const accountName = new Map(doc.accounts.map((a) => [a.id, a.name]));
  const name = (id: string) => accountName.get(id) ?? '';
  const empty = isEmptyReport(doc);
  const showStatement = hasSection(doc.recipe, 'statement') || hasSection(doc.recipe, 'by_account');
  const big = isBig(longestAmount(amountsOf(doc), doc.meta.currency.minorDigits));

  return (
    <article className="rep-paper" aria-labelledby={titleId} data-big={big || undefined} {...(zoom == null ? {} : { 'data-fit': '', style: { '--rep-zoom': zoom } as CSSProperties })}>
      <div className="rep-paper__body">
        <header className="rep-head">
          <p className="rep-head__space">{doc.meta.workspaceName}</p>
          {doc.meta.ownerName.trim() === '' || doc.meta.ownerName.trim().toLowerCase() === doc.meta.workspaceName.trim().toLowerCase() ? null : <p className="rep-head__owner">{t('doc.owner', { name: doc.meta.ownerName })}</p>}
          <h1 id={titleId} className="rep-head__title">
            {title}
          </h1>
          {kindLine === undefined ? null : <p className="rep-head__kind">{kindLine}</p>}
          <p className="rep-head__period">
            <strong>{period.name}</strong>
            {period.range === null ? null : <span className="num"> · {period.range}</span>}
          </p>
          {filters.length === 0 ? null : <p className="rep-head__filters">{filters.join(' · ')}</p>}
          <p className="rep-head__issued">{t('doc.issued', emitted)}</p>
        </header>

        {empty ? (
          <>
            <BlankStatement t={t} />
            {/* Puede que lo único del periodo sea lo ya fechado. */}
            {doc.scheduled === null ? null : <MoneyNotes todayMinor={0} scheduledMinor={doc.scheduled.balanceMinor} currency={currency} notation="parens" />}
          </>
        ) : (
          <>
            {showStatement ? <StatementTable doc={doc} currency={currency} narrow={narrow} t={t} /> : null}
            {showStatement && doc.scheduled !== null ? (
              <MoneyNotes todayMinor={doc.statement.closingMinor} scheduledMinor={doc.scheduled.balanceMinor} currency={currency} notation="parens" />
            ) : null}
            {doc.byField.map(({ field, groups }) => (
              <GroupsTable key={field.id} label={field.label} groups={groups} currency={currency} narrow={narrow} t={t} />
            ))}
            {hasSection(doc.recipe, 'transfers') && doc.transfers.length > 0 ? (
              <TransfersTable doc={doc} name={name} narrow={narrow} t={t} />
            ) : null}
            {doc.movements === null ? null : <MovementsTable rows={doc.movements} doc={doc} accounts={doc.accounts} narrow={narrow} t={t} />}
            {doc.voided === null || doc.voided.length === 0 ? null : <VoidedTable rows={doc.voided} doc={doc} name={name} t={t} />}
          </>
        )}

        {doc.signature ? (
          <footer className="rep-sign">
            <span className="rep-sign__line" />
            <span className="rep-sign__label">{t('doc.signature')}</span>
          </footer>
        ) : null}
        {code === undefined ? null : <p className="rep-code num">{t('doc.code', { code })}</p>}
      </div>
    </article>
  );
}

type T = (k: string, p?: Record<string, string | number>) => string;

interface Line { id: string; name: ReactNode; amount: ReactNode; /** De dónde sale la cifra, o cuándo y dónde fue. */ from?: ReactNode[]; total?: boolean }

/** Una tabla en una pantalla estrecha: el nombre con su cifra y, debajo, lo que la explica. */
function Lines({ label, lines }: { label: string; lines: Line[] }) {
  return (
    <ul className="rep-rows" aria-label={label}>
      {lines.map((l) => (
        <li key={l.id} data-total={l.total || undefined}>
          <span>{l.name}</span>
          <span>{l.amount}</span>
          {l.from === undefined || l.from.length === 0 ? null : <small>{l.from.map((x, i) => <span key={i}>{x}</span>)}</small>}
        </li>
      ))}
    </ul>
  );
}

/** Un texto en una celda que no es la ancha: baja de renglón en vez de empujar las cifras. */
const Wraps = ({ children }: { children: ReactNode }) => <span className="rep-wraps">{children}</span>;

function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="rep-section">
      <h2 className="rep-section__title">{title}</h2>
      {children}
    </section>
  );
}

const Amount = ({ minor, currency, kind, rule, voided }: { minor: number; currency: Currency; kind?: 'income' | 'expense' | 'transfer'; rule?: 'single' | 'double'; voided?: boolean }) => {
  const amount = (
  <AmountText
    minor={minor}
    currency={currency}
    size="table"
    symbol={false}
    notation={kind === undefined ? 'parens' : 'columns'}
    {...(kind === undefined || kind === 'expense' || minor === 0 ? { neutral: true } : { kind })}
    {...(rule === undefined ? {} : { rule })}
    {...(voided === true ? { voided: true } : {})}
  />
  );
  // En papel no hay color: la transferencia sale entre corchetes para no confundirse con una entrada o salida.
  return kind === 'transfer' ? <span className="rep-xfer">{amount}</span> : amount;
};

/** La tabla del informe sin renglones: el papel es el mismo, sin escribir. */
function BlankStatement({ t }: { t: T }) {
  const columns = ['account', 'opening', 'in', 'out', 'closing'] as const;
  return (
    <Section title={t('doc.statement')}>
      <table className="rep-blank">
        <caption className="visually-hidden">{t('doc.statement')}</caption>
        <thead>
          <tr>
            {columns.map((c) => <th key={c} scope="col">{t(`doc.col.${c}`)}</th>)}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colSpan={columns.length}>{t('doc.empty')}</td>
          </tr>
          {[1, 2, 3].map((n) => (
            <tr key={n} aria-hidden="true">
              {columns.map((c) => <td key={c} />)}
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

// ── Estado por cuenta ───────────────────────────────────────────────────────────────────

type StatementRow = { id: string; name: string; line: StatementLine; total: boolean };

function StatementTable({ doc, currency, narrow, t }: { doc: ReportDocument; currency: Currency; narrow: boolean; t: T }) {
  const rows: StatementRow[] = doc.byAccount
    .filter((a) => !isZeroLine(a) || a.account.archivedAt === null)
    .map((a) => ({ id: a.account.id, name: a.account.name, line: a, total: false }));
  const s = doc.statement;
  const withTransfers = doc.byAccount.some((a) => a.transfersInMinor !== 0 || a.transfersOutMinor !== 0);
  // «Saldo inicial» junta lo anterior al periodo y los saldos iniciales fechados dentro (línea propia en el núcleo).
  const opening = (l: StatementLine) => l.periodOpeningMinor + l.openingsInPeriodMinor;
  const net = (l: StatementLine) => l.transfersInMinor - l.transfersOutMinor;
  // Cinco columnas de cifras enormes no caben en una hoja: entonces, cada cuenta en sus renglones.
  const chars = longestAmount([...rows, { line: s }].flatMap(({ line: l }) => [opening(l), l.inMinor, l.outMinor, net(l), l.closingMinor]), currency.minorDigits);
  if (narrow || (withTransfers ? 5 : 4) * amountRem(chars, isBig(chars)) + 8 > SHEET_REM) {
    const line = (id: string, label: string, l: StatementLine, total: boolean): Line => ({
      id,
      name: label,
      total,
      amount: <Amount minor={l.closingMinor} currency={currency} {...(total ? { rule: 'double' as const } : {})} />,
      from: ([['opening', opening(l)], ['in', l.inMinor], ['out', l.outMinor], ['transfers', net(l)]] as const)
        .filter(([, minor]) => minor !== 0)
        .map(([key, minor]) => <>{t(`doc.col.${key}`)} <Amount minor={minor} currency={currency} /></>),
    });
    return (
      <Section title={t('doc.statement')}>
        <Lines label={t('doc.statement')} lines={[...rows.map((r) => line(r.id, r.name, r.line, false)), line('total', t('doc.total'), s, true)]} />
      </Section>
    );
  }
  const col = (key: string, header: string, pick: (l: StatementLine) => number, kind?: 'income' | 'expense'): TableColumn<StatementRow> => ({
    key,
    header,
    align: 'end',
    numeric: true,
    render: (r) => <Amount minor={pick(r.line)} currency={currency} {...(kind === undefined ? {} : { kind })} />,
    footer: <Amount minor={pick(s)} currency={currency} rule="double" {...(kind === undefined ? {} : { kind })} />,
  });
  const columns: TableColumn<StatementRow>[] = [
    { key: 'account', header: t('doc.col.account'), grow: true, render: (r) => r.name, footer: t('doc.total') },
    col('opening', t('doc.col.opening'), opening),
    col('in', t('doc.col.in'), (l) => l.inMinor, 'income'),
    col('out', t('doc.col.out'), (l) => l.outMinor, 'expense'),
    ...(withTransfers ? [col('xfer', t('doc.col.transfers'), net)] : []),
    col('closing', t('doc.col.closing'), (l) => l.closingMinor),
  ];
  return (
    <Section title={t('doc.statement')}>
      <Table variant="summary" caption={t('doc.statement')} columns={columns} rows={rows} rowKey={(r) => r.id} footer className="rep-table" />
    </Section>
  );
}

// ── Reparto por campo ───────────────────────────────────────────────────────────────────

function GroupsTable({ label, groups, currency, narrow, t }: { label: string; groups: SummaryGroup[]; currency: Currency; narrow: boolean; t: T }) {
  const rows = groups.filter((g) => g.count > 0 || g.inMinor !== 0 || g.outMinor !== 0);
  if (rows.length === 0) return null;
  const sum = (pick: (g: SummaryGroup) => number) => rows.reduce((acc, g) => acc + pick(g), 0);
  const caption = t('doc.byField', { field: lowerFirst(label) });
  if (narrow) {
    const line = (id: string, name: ReactNode, g: Pick<SummaryGroup, 'inMinor' | 'outMinor' | 'netMinor'>, total: boolean): Line => ({
      id,
      name,
      total,
      amount: <Amount minor={g.netMinor} currency={currency} {...(total ? { rule: 'double' as const } : {})} />,
      // Si solo entró o solo salió, la cifra ya lo dice.
      from: g.inMinor === 0 || g.outMinor === 0 ? [] : [<>{t('doc.col.in')} <Amount minor={g.inMinor} currency={currency} /></>, <>{t('doc.col.out')} <Amount minor={g.outMinor} currency={currency} /></>],
    });
    return (
      <Section title={caption}>
        <Lines
          label={caption}
          lines={[...rows.map((g) => line(g.key ?? '∅', g.inactive ? `${g.label} ${t('doc.inactive')}` : g.label, g, false)), line('total', t('doc.total'), { inMinor: sum((g) => g.inMinor), outMinor: sum((g) => g.outMinor), netMinor: sum((g) => g.netMinor) }, true)]}
        />
      </Section>
    );
  }
  const columns: TableColumn<SummaryGroup>[] = [
    {
      key: 'group',
      header: label,
      grow: true,
      render: (g) => (
        <>
          {g.label}
          {g.inactive ? <span className="rep-inactive"> {t('doc.inactive')}</span> : null}
        </>
      ),
      footer: t('doc.total'),
    },
    {
      key: 'in',
      header: t('doc.col.in'),
      align: 'end',
      numeric: true,
      render: (g) => <Amount minor={g.inMinor} currency={currency} kind="income" />,
      footer: <Amount minor={sum((g) => g.inMinor)} currency={currency} kind="income" rule="double" />,
    },
    {
      key: 'out',
      header: t('doc.col.out'),
      align: 'end',
      numeric: true,
      render: (g) => <Amount minor={g.outMinor} currency={currency} kind="expense" />,
      footer: <Amount minor={sum((g) => g.outMinor)} currency={currency} kind="expense" rule="double" />,
    },
    {
      key: 'net',
      header: t('doc.col.net'),
      align: 'end',
      numeric: true,
      render: (g) => <Amount minor={g.netMinor} currency={currency} />,
      footer: <Amount minor={sum((g) => g.netMinor)} currency={currency} rule="double" />,
    },
    {
      key: 'count',
      header: t('doc.col.count'),
      align: 'end',
      numeric: true,
      hideStacked: true,
      render: (g) => g.count,
      footer: sum((g) => g.count),
    },
  ];
  return (
    <Section title={caption}>
      <Table variant="summary" caption={caption} columns={columns} rows={rows} rowKey={(g) => g.key ?? '∅'} footer className="rep-table" />
    </Section>
  );
}

// ── Transferencias ──────────────────────────────────────────────────────────────────────

function TransfersTable({ doc, name, narrow, t }: { doc: ReportDocument; name: (id: string) => string; narrow: boolean; t: T }) {
  // Dos transferencias iguales el mismo día son posibles: la clave es la posición (la lista no se reordena).
  const rows = doc.transfers.map((x, i) => ({ ...x, rowId: String(i) }));
  if (narrow) {
    return (
      <Section title={t('doc.transfers')}>
        <Lines
          label={t('doc.transfers')}
          lines={rows.map((x) => ({ id: x.rowId, name: x.description, amount: <Amount minor={x.amountMinor} currency={doc.meta.currency} />, from: [formatDate(x.date), t('doc.way', { from: name(x.fromAccountId), to: name(x.toAccountId) })] }))}
        />
      </Section>
    );
  }
  const columns: TableColumn<(typeof rows)[number]>[] = [
    { key: 'date', header: t('doc.col.date'), numeric: true, render: (x) => formatDate(x.date) },
    { key: 'from', header: t('doc.col.from'), render: (x) => <Wraps>{name(x.fromAccountId)}</Wraps> },
    { key: 'to', header: t('doc.col.to'), render: (x) => <Wraps>{name(x.toAccountId)}</Wraps> },
    { key: 'desc', header: t('doc.col.concept'), grow: true, render: (x) => x.description },
    { key: 'amt', header: t('doc.col.amount'), align: 'end', numeric: true, render: (x) => <Amount minor={x.amountMinor} currency={doc.meta.currency} kind="transfer" /> },
  ];
  return (
    <Section title={t('doc.transfers')}>
      <Table variant="summary" caption={t('doc.transfers')} columns={columns} rows={rows} rowKey={(x) => x.rowId} className="rep-table" />
    </Section>
  );
}

// ── Movimientos ─────────────────────────────────────────────────────────────────────────

function conceptOf(r: TransactionRow, accounts: Account[], t: T) {
  const other = r.counterpart === null ? '' : (accounts.find((a) => a.id === r.counterpart?.accountId)?.name ?? '');
  const tag =
    r.kind === 'transfer'
      ? t(r.direction === 'out' ? 'doc.xferTo' : 'doc.xferFrom', { name: other })
      : r.kind === 'opening'
        ? t('doc.opening')
        : null;
  return (
    <>
      {r.description}
      {tag === null ? null : <span className="rep-tag">{tag}</span>}
    </>
  );
}

/** Filas por encima de las cuales el detalle se parte por mes para que el navegador solo pinte lo visible. */
const CHUNK_MIN_ROWS = 120;

function MovementsTable({ rows: raw, doc, accounts, narrow, t }: { rows: TransactionRow[]; doc: ReportDocument; accounts: Account[]; narrow: boolean; t: T }) {
  const { currency } = doc.meta;
  const rows = useMemo(() => withRunningBalances(raw, doc.byAccount) ?? raw, [raw, doc.byAccount]);
  const hasBalance = rows.some((r) => r.runningMinor !== null);
  const multi = new Set(rows.map((r) => r.accountId)).size > 1;
  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? '';
  const chunks = rows.length >= CHUNK_MIN_ROWS ? chunkByMonth(rows) : null;
  const byMonth = chunks !== null && chunks.length > 1;
  // Las columnas de cifras miden lo que su cifra más larga, igual en todos los meses; el concepto se lleva lo demás.
  const widths = useMemo(() => {
    const of = (minors: number[]) => longestAmount(minors, currency.minorDigits);
    const chars = [of(rows.flatMap((r) => (r.direction === 'in' ? [r.amountMinor] : []))), of(rows.flatMap((r) => (r.direction === 'out' ? [r.amountMinor] : []))), of(rows.flatMap((r) => (r.runningMinor === null ? [] : [r.runningMinor])))] as const;
    const big = isBig(Math.max(...chars));
    return { in: amountRem(chars[0], big), out: amountRem(chars[1], big), balance: amountRem(chars[2], big) };
  }, [rows, currency]);
  // Lo que las demás columnas dejan al concepto; con menos, va todo en renglones.
  const left = SHEET_REM - (byMonth ? 4 : 6.5) - 3.25 - (multi ? 6 : 0) - widths.in - widths.out - (hasBalance ? widths.balance : 0);
  if (narrow || left < 8) {
    return (
      <Section title={t('doc.movements')}>
        {rows.length === 0 ? <p>{t('doc.noMovements')}</p> : null}
        {chunkByMonth(rows).map((c) => (
          <div key={c.month} className="rep-chunk" style={{ '--rows': c.rows.length * 2 } as CSSProperties}>
            <h3 className="rep-chunk__title">{monthName(c.month)}</h3>
            <Lines
              label={`${t('doc.movements')}, ${monthName(c.month)}`}
              lines={c.rows.map((r) => ({
                id: r.id,
                name: conceptOf(r, accounts, t),
                amount: r.direction === 'in' ? <Amount minor={r.amountMinor} currency={currency} kind={r.kind === 'transfer' ? 'transfer' : 'income'} /> : <Amount minor={-r.amountMinor} currency={currency} />,
                from: [formatDayMonth(r.date), ...(multi ? [name(r.accountId)] : []), ...(r.runningMinor === null ? [] : [<>{t('doc.col.balance')} <Amount minor={r.runningMinor} currency={currency} /></>])],
              }))}
            />
          </div>
        ))}
      </Section>
    );
  }
  const columns: TableColumn<TransactionRow>[] = [
    // Partido por meses, el mes y el año ya están en el título de cada tramo: la fecha va corta.
    { key: 'date', header: t('doc.col.date'), numeric: true, width: byMonth ? '4rem' : '6.5rem', render: (r) => (byMonth ? formatDayMonth(r.date) : formatDate(r.date)) },
    { key: 'seq', header: t('doc.col.seq'), numeric: true, hideStacked: true, width: '3.25rem', render: (r) => String(r.seq).padStart(4, '0') },
    ...(multi ? [{ key: 'account', header: t('doc.col.account'), hideStacked: false, width: '6rem', render: (r: TransactionRow) => <Wraps>{name(r.accountId)}</Wraps> }] : []),
    { key: 'desc', header: t('doc.col.concept'), grow: true, render: (r) => conceptOf(r, accounts, t) },
    {
      key: 'in',
      header: t('doc.col.in'),
      align: 'end',
      numeric: true,
      width: `${widths.in}rem`,
      render: (r) => (r.direction === 'in' ? <Amount minor={r.amountMinor} currency={currency} kind={r.kind === 'transfer' ? 'transfer' : 'income'} /> : null),
    },
    {
      key: 'out',
      header: t('doc.col.out'),
      align: 'end',
      numeric: true,
      width: `${widths.out}rem`,
      render: (r) => (r.direction === 'out' ? <Amount minor={r.amountMinor} currency={currency} kind={r.kind === 'transfer' ? 'transfer' : 'expense'} /> : null),
    },
    ...(hasBalance
      ? [{ key: 'balance', header: t('doc.col.balance'), align: 'end' as const, numeric: true, width: `${widths.balance}rem`, render: (r: TransactionRow) => (r.runningMinor === null ? null : <Amount minor={r.runningMinor} currency={currency} />) }]
      : []),
  ];
  return (
    <Section title={t('doc.movements')}>
      {chunks === null || !byMonth ? (
        <Table variant="ledger" caption={t('doc.movements')} columns={columns} rows={rows} rowKey={(r) => r.id} dense empty={t('doc.noMovements')} className="rep-table rep-table--movements" />
      ) : (
        chunks.map((c) => <MonthChunk key={c.month} month={c.month} rows={c.rows} columns={columns} caption={t('doc.movements')} />)
      )}
    </Section>
  );
}

/** Un mes del detalle: `content-visibility: auto` evita estilo, layout y pintura de los meses fuera de pantalla. */
function MonthChunk({ month, rows, columns, caption }: { month: string; rows: TransactionRow[]; columns: TableColumn<TransactionRow>[]; caption: string }) {
  const label = monthName(month);
  return (
    <div className="rep-chunk" style={{ '--rows': rows.length } as CSSProperties}>
      <h3 className="rep-chunk__title">{label}</h3>
      <Table variant="ledger" caption={`${caption}, ${label}`} columns={columns} rows={rows} rowKey={(r) => r.id} dense className="rep-table rep-table--movements" />
    </div>
  );
}

function VoidedTable({ rows, doc, name, t }: { rows: TransactionRow[]; doc: ReportDocument; name: (id: string) => string; t: T }) {
  const columns: TableColumn<TransactionRow>[] = [
    { key: 'date', header: t('doc.col.date'), numeric: true, render: (r) => formatDate(r.date) },
    { key: 'seq', header: t('doc.col.seq'), numeric: true, hideStacked: true, render: (r) => String(r.seq).padStart(4, '0') },
    { key: 'account', header: t('doc.col.account'), render: (r) => <Wraps>{name(r.accountId)}</Wraps> },
    { key: 'desc', header: t('doc.col.concept'), grow: true, render: (r) => r.description },
    { key: 'amt', header: t('doc.col.amount'), align: 'end', numeric: true, render: (r) => <Amount minor={r.amountMinor} currency={doc.meta.currency} kind={r.direction === 'in' ? 'income' : 'expense'} voided /> },
    { key: 'why', header: t('doc.col.reason'), render: (r) => <Wraps>{r.voidReason ?? ''}</Wraps> },
  ];
  return (
    <Section title={t('doc.voided')}>
      <Table variant="ledger" caption={t('doc.voided')} columns={columns} rows={rows} rowKey={(r) => r.id} isVoided={() => true} dense className="rep-table" />
    </Section>
  );
}

