// Análisis → Libros. Un libro cada vez (`?libro=`), en su hoja; arriba, para qué se abre y cuál.
import { Link, useSearchParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { useAnalysisPeriod } from '../../../app/data/period';
import { exportTranslate } from '../../../app/data/sheets';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { addDays, balanceSheetToSheet, cashFlowToSheet, incomeStatementToSheet, journalToSheet, trialBalanceToSheet, type Currency, type Figure, type FigureLine, type Sheet } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, formatShortDate } from '../../../i18n/format';
import { AmountText, MoneyNotes, Skeleton, TwoSides, type SidePart } from '../../../ui';
import { Adjustments } from '../components/Adjustments';
import { Chart } from '../components/Chart';
import { Deliver } from '../components/Deliver';
import { Failed, Frame, More, Nothing, useBookSource } from '../components/Frame';
import { JournalList, JournalTable } from '../components/Journal';
import { LedgerPane } from '../components/LedgerPane';
import { Links } from '../components/Links';
import type { BookPapersProps } from '../components/Paper';
import { Review } from '../components/Review';
import { StatementList, StatementTable } from '../components/Statement';
import { AccountList, TrialSides, TrialTable } from '../components/Trial';
import { asOfText, booksDefs, rangeText, useBook, useJournal, wholeJournal, type Range } from '../data';
import { balanceBlocks, cashBlocks, halvesOf, hasFigures, heroLabel, incomeBlocks, lineTitle, moverOf, showsBefore, TINT, type Half, type StatementBlock } from '../model';
import { openHref, parseBook, parseCompare, type Compare } from '../open';

export function Component() {
  const [search] = useSearchParams();
  const { period, from, to } = useAnalysisPeriod();
  const range: Range = { from, to, open: 'preset' in period && period.preset === 'all' };
  const book = parseBook(search.get('libro')) ?? 'income';
  const chosen = parseCompare(search.get('comparar'));
  switch (book) {
    case 'income':
      return <Income range={range} chosen={chosen} />;
    case 'balance':
      return <Balance range={range} chosen={chosen} />;
    case 'cash':
      return <Cash range={range} chosen={chosen} />;
    case 'trial':
      return <Trial range={range} />;
    case 'ledger':
      return <Ledger range={range} />;
    case 'journal':
      return <Journal range={range} />;
    case 'adjustments':
      return <Adjustments range={range} />;
    case 'chart':
      return <Chart />;
    case 'links':
      return <Links />;
    case 'review':
      return <Review range={range} />;
    case 'deliver':
      return <Deliver range={range} />;
  }
}

interface StatementOf {
  range: Range;
  chosen: Compare | null;
}
/** Sin principio no hay con qué comparar. */
const compareOf = ({ range, chosen }: StatementOf): Compare => (range.from === null ? 'none' : (chosen ?? 'previous'));

function Income({ range, chosen }: StatementOf) {
  const t = useT();
  const ws = useWorkspaceId();
  const query = useBook(booksDefs.income(ws, range, compareOf({ range, chosen })));
  const kind = useBook(booksDefs.catalog(ws)).data?.kind;
  const d = query.data;
  return (
    <Statement
      book="income"
      range={range}
      chosen={chosen}
      query={query}
      doc={d === undefined || kind === undefined ? null : {
        blocks: incomeBlocks(d), currency: d.currency, now: rangeText(d.from, d.to), before: d.compare === null ? null : rangeText(d.compare.from, d.compare.to),
        hero: d.net, label: heroLabel(kind, d.net.minor),
        counted: { from: d.from, to: d.to, before: d.compare?.to ?? null }, later: d.scheduledMinor, sheet: incomeStatementToSheet(d, { t: exportTranslate(t) }), paper: { incomeStatement: d },
      }}
    />
  );
}

function Balance({ range, chosen }: StatementOf) {
  const t = useT();
  const ws = useWorkspaceId();
  const query = useBook(booksDefs.balance(ws, range, compareOf({ range, chosen }), range.from === null ? null : addDays(range.from, -1)));
  const d = query.data;
  return (
    <Statement
      book="balance"
      range={range}
      chosen={chosen}
      query={query}
      doc={d === undefined ? null : {
        blocks: balanceBlocks(d, range.from), currency: d.currency, now: asOfText(d.to), before: d.compareTo === null ? null : asOfText(d.compareTo),
        hero: d.equity.total, label: 'books.class.equity', counted: { from: null, to: d.to, before: d.compareTo }, later: 0, sheet: balanceSheetToSheet(d, { t: exportTranslate(t) }), paper: { balanceSheet: d },
      }}
    />
  );
}

function Cash({ range, chosen }: StatementOf) {
  const t = useT();
  const ws = useWorkspaceId();
  const query = useBook(booksDefs.cash(ws, range, compareOf({ range, chosen })));
  const d = query.data;
  return (
    <Statement
      book="cash"
      range={range}
      chosen={chosen}
      query={query}
      doc={d === undefined ? null : {
        blocks: cashBlocks(d), currency: d.currency, now: rangeText(d.from, d.to), before: d.compare === null ? null : rangeText(d.compare.from, d.compare.to),
        hero: d.net, label: `books.hero.cash.${d.net.minor < 0 ? 'down' : 'up'}`, counted: { from: d.from, to: d.to, before: d.compare?.to ?? null }, later: d.scheduledMinor, sheet: cashFlowToSheet(d, { t: exportTranslate(t) }), paper: { cashFlow: d },
      }}
    />
  );
}

interface Doc {
  blocks: StatementBlock[];
  currency: Currency;
  now: string;
  before: string | null;
  /** La cifra por la que se abre, y la clave de cómo se llama. */
  hero: Figure;
  label: string;
  /** Las fechas que entraron en la cifra: si el periodo incluye hoy, llegan hasta hoy. `before`, hasta dónde llega lo de antes. */
  counted: { from: string | null; to: string; before: string | null };
  /** Cuánto cambiaría la cifra con lo fechado después, dentro del periodo pedido. */
  later: number;
  sheet: Sheet;
  paper: Omit<BookPapersProps, 'stamp'>;
}

function Statement({ book, range, chosen, query, doc }: StatementOf & { book: 'income' | 'balance' | 'cash'; query: { isError: boolean; refetch: () => unknown }; doc: Doc | null }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const compact = useBreakpoint() === 'compact';
  const name = t(`books.name.${book}`);
  const source = useBookSource(name, range);
  if (query.isError) return <Frame book={book}><Failed retry={() => void query.refetch()} /></Frame>;
  if (doc === null) return <Frame book={book}><Skeleton rows={8} /></Frame>;
  const { blocks, currency, now, hero } = doc;
  if (!hasFigures(blocks) && doc.later === 0) return <Nothing book={book} titles={blocks.map((b) => b.title)} />;
  const before = doc.before !== null && showsBefore(blocks, chosen) ? doc.before : null;
  // El resultado va arriba, grande: repetirlo al pie de la tabla sería la misma cifra dos veces. En el papel sí la cierra.
  const shown = blocks.filter((b) => b.key !== 'net');
  const part = (h: Half): SidePart => {
    const href = openHref(ws, h.open);
    return { id: h.key, name: h.key === 'net' ? t(doc.label) : t(h.title), value: h.minor, tint: TINT[h.key] ?? '', strong: h.strong, amount: <AmountText minor={h.minor} currency={currency} size="table" symbol={false} neutral />, ...(href === null ? {} : { href: hrefOf(href) }) };
  };
  const [left, right] = halvesOf(blocks);
  return (
    <Frame book={book} source={source(async () => [doc.sheet], async () => doc.paper)}>
      <Result label={t(doc.label)} figure={hero} before={before} counted={doc.counted} asked={range.to} later={doc.later} currency={currency} mover={before === null ? null : moverOf(hero.changeMinor, blocks)} />
      <TwoSides label={name} sides={[left.map(part), right.map(part)]} onOpen={(href) => go(href.replace(/^#/, ''))} />
      {compact ? <StatementList caption={name} blocks={shown} currency={currency} before={before} /> : <StatementTable caption={name} blocks={shown} currency={currency} now={now} before={before} />}
    </Frame>
  );
}

/** Cuánto y, si se compara, cuánto cambió y por qué cuenta. Cortado en hoy, dice hasta qué día. */
function Result({ label, figure, before, counted, asked, later, currency, mover }: { label: string; figure: Figure; before: string | null; counted: Doc['counted']; asked: string; later: number; currency: Currency; mover: FigureLine | null }) {
  const t = useT();
  const ws = useWorkspaceId();
  const money = useMoneyFormat();
  const today = useToday();
  const { changeMinor } = figure;
  const cut = counted.to < asked;
  const sense = changeMinor === null || changeMinor === 0 ? 'same' : changeMinor > 0 ? 'more' : 'less';
  const amount = <strong className="num">{money(Math.abs(changeMinor ?? 0))}</strong>;
  const why = mover === null ? null : openHref(ws, mover.open);
  return (
    <div className="lb-result">
      <p className="lb-result__label">{label}<span>{counted.from === null ? asOfText(counted.to) : rangeText(counted.from, counted.to, today)}</span></p>
      <AmountText minor={figure.minor} currency={currency} size="hero" animate neutral />
      {before === null || changeMinor === null ? null : (
        <p className="lb-result__change">
          {sense === 'same' ? null : <>{amount} </>}
          {cut || counted.from === null ? t(`books.hero.until.${sense}`, { date: formatShortDate(counted.before!, today) }) : t(`books.hero.${sense}`, { before })}
          {mover === null || why === null ? null : <>{t('books.hero.mover')} <Link className="lb-result__why" to={why} viewTransition>{lineTitle(mover, t)}</Link></>}
        </p>
      )}
      {later === 0 ? null : <MoneyNotes todayMinor={figure.minor} scheduledMinor={later} currency={currency} />}
    </div>
  );
}

function Trial({ range }: { range: Range }) {
  const t = useT();
  const ws = useWorkspaceId();
  const compact = useBreakpoint() === 'compact';
  const query = useBook(booksDefs.trial(ws, range));
  const source = useBookSource(t('books.name.trial'), range);
  if (query.isError) return <Frame book="trial"><Failed retry={() => void query.refetch()} /></Frame>;
  const book = query.data;
  if (book === undefined) return <Frame book="trial"><Skeleton rows={8} /></Frame>;
  if (book.rows.length === 0) return <Nothing book="trial" />;
  return (
    <Frame book="trial" source={source(async () => [trialBalanceToSheet(book, { t: exportTranslate(t) })], async () => ({ trialBalance: book }), book)}>
      <TrialSides book={book} />
      {compact ? <AccountList book={book} /> : <TrialTable book={book} />}
    </Frame>
  );
}

function Journal({ range }: { range: Range }) {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const compact = useBreakpoint() === 'compact';
  const query = useJournal(range);
  const source = useBookSource(t('books.name.journal'), range);
  if (query.isError) return <Frame book="journal"><Failed retry={() => void query.refetch()} /></Frame>;
  const pages = query.data?.pages ?? [];
  const first = pages[0];
  if (first === undefined) return <Frame book="journal"><Skeleton rows={8} /></Frame>;
  const entries = pages.flatMap((p) => p.entries);
  if (entries.length === 0) return <Nothing book="journal" />;
  const whole = () => wholeJournal(cuadra, ws, range);
  return (
    <Frame book="journal" source={source(async () => [journalToSheet(await whole(), { t: exportTranslate(t), date: formatDate })], async () => ({ journal: await whole() }))}>
      {compact ? <JournalList entries={entries} currency={first.currency} /> : <JournalTable entries={entries} currency={first.currency} range={range} />}
      <More query={query} />
    </Frame>
  );
}

/** En estrecho se elige la cuenta de la lista; en ancho se ve ya la primera y se cambia arriba. */
function Ledger({ range }: { range: Range }) {
  const ws = useWorkspaceId();
  const compact = useBreakpoint() === 'compact';
  const query = useBook(booksDefs.trial(ws, range));
  if (query.isError) return <Frame book="ledger"><Failed retry={() => void query.refetch()} /></Frame>;
  const book = query.data;
  if (book === undefined) return <Frame book="ledger"><Skeleton rows={8} /></Frame>;
  const account = book.rows[0]?.accountId;
  if (account === undefined) return <Nothing book="ledger" />;
  if (compact) return <Frame book="ledger"><AccountList book={book} /></Frame>;
  return <LedgerPane view={{ ...range, accountIds: [account], cashOnly: false, loans: false }} />;
}
