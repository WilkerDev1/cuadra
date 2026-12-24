// Análisis → Libros. Un libro cada vez (`?libro=`): en ancho, el índice a la izquierda; en estrecho, el título es el menú.
import { useSearchParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { useAnalysisPeriod } from '../../../app/data/period';
import { exportTranslate } from '../../../app/data/sheets';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { addDays, balanceSheetToSheet, cashFlowToSheet, incomeStatementToSheet, journalToSheet, trialBalanceToSheet, type Currency, type Figure, type Sheet } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, formatShortDate } from '../../../i18n/format';
import { HeroAmount, MoneyNotes, Skeleton } from '../../../ui';
import { Adjustments } from '../components/Adjustments';
import { Chart } from '../components/Chart';
import { Deliver } from '../components/Deliver';
import { Fixes } from '../components/Fixes';
import { Failed, Frame, More, Nothing, useBookSource } from '../components/Frame';
import { JournalList, JournalTable } from '../components/Journal';
import { LedgerPane } from '../components/LedgerPane';
import { Links } from '../components/Links';
import type { BookPapersProps } from '../components/Paper';
import { Review } from '../components/Review';
import { StatementList, StatementTable } from '../components/Statement';
import { AccountList, TrialTable } from '../components/Trial';
import { Verdict } from '../components/Verdict';
import { asOfText, booksDefs, rangeText, useBook, useJournal, wholeJournal, type Range } from '../data';
import { balanceBlocks, cashBlocks, hasFigures, incomeBlocks, showsBefore, type StatementBlock } from '../model';
import { parseBook, parseCompare, type Compare } from '../open';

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
  const check = useBook(booksDefs.check(ws, range)).data;
  const kind = useBook(booksDefs.catalog(ws)).data?.kind;
  const d = query.data;
  return (
    <Statement
      book="income"
      range={range}
      chosen={chosen}
      query={query}
      top={check === undefined ? null : <Fixes check={check} />}
      doc={d === undefined || kind === undefined ? null : {
        blocks: incomeBlocks(d), currency: d.currency, now: rangeText(d.from, d.to), before: d.compare === null ? null : rangeText(d.compare.from, d.compare.to),
        net: d.net, label: `books.hero.${kind === 'business' || kind === 'professional' ? 'firm' : 'people'}.${d.net.minor < 0 ? 'down' : 'up'}`,
        counted: d, later: d.scheduledMinor, sheet: incomeStatementToSheet(d, { t: exportTranslate(t) }), paper: { incomeStatement: d },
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
        net: null, label: '', counted: null, later: 0, balanced: d.balanced, sheet: balanceSheetToSheet(d, { t: exportTranslate(t) }), paper: { balanceSheet: d },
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
        net: d.net, label: `books.hero.cash.${d.net.minor < 0 ? 'down' : 'up'}`, counted: d, later: d.scheduledMinor, sheet: cashFlowToSheet(d, { t: exportTranslate(t) }), paper: { cashFlow: d },
      }}
    />
  );
}

interface Doc {
  blocks: StatementBlock[];
  currency: Currency;
  now: string;
  before: string | null;
  /** La cifra por la que se abre. `null`: lo que se pregunta es si cuadra. */
  net: Figure | null;
  /** Clave de cómo se llama esa cifra. */
  label: string;
  /** Las fechas que entraron en la cifra: si el periodo incluye hoy, llegan hasta hoy. */
  counted: { from: string | null; to: string; compare: { to: string } | null } | null;
  /** Cuánto cambiaría la cifra con lo fechado después, dentro del periodo pedido. */
  later: number;
  balanced?: boolean;
  sheet: Sheet;
  paper: Omit<BookPapersProps, 'stamp'>;
}

function Statement({ book, range, chosen, query, top = null, doc }: StatementOf & { book: 'income' | 'balance' | 'cash'; query: { isError: boolean; refetch: () => unknown }; top?: React.ReactNode; doc: Doc | null }) {
  const t = useT();
  const compact = useBreakpoint() === 'compact';
  const name = t(`books.name.${book}`);
  const source = useBookSource(name, range);
  if (query.isError) return <Frame book={book}><Failed retry={() => void query.refetch()} /></Frame>;
  if (doc === null) return <Frame book={book}><Skeleton rows={8} /></Frame>;
  const { blocks, currency, now, net } = doc;
  if (!hasFigures(blocks) && doc.later === 0) return <Nothing book={book} titles={blocks.map((b) => b.title)} />;
  const before = doc.before !== null && showsBefore(blocks, chosen) ? doc.before : null;
  // El resultado va arriba, grande: repetirlo al pie de la tabla sería la misma cifra dos veces. En el papel sí la cierra.
  const shown = net === null ? blocks : blocks.filter((b) => b.key !== 'net');
  return (
    <Frame book={book} source={source(async () => [doc.sheet], async () => doc.paper)}>
      {net === null ? (
        <Verdict ok={doc.balanced ?? true}>{t('books.verdict.balance')}</Verdict>
      ) : (
        <div className="lb-top">
          {top}
          <Result label={t(doc.label)} figure={net} before={before} counted={doc.counted!} asked={range.to} later={doc.later} currency={currency} />
        </div>
      )}
      {compact ? (
        <StatementList caption={name} blocks={shown} currency={currency} before={before} />
      ) : (
        <div className="lb-sheet">
          <StatementTable caption={name} blocks={shown} currency={currency} now={now} before={before} />
        </div>
      )}
    </Frame>
  );
}

/** Cuánto y, si se compara, cuánto más o menos que antes. Cortado en hoy, dice hasta qué día. */
function Result({ label, figure, before, counted, asked, later, currency }: { label: string; figure: Figure; before: string | null; counted: NonNullable<Doc['counted']>; asked: string; later: number; currency: Currency }) {
  const t = useT();
  const money = useMoneyFormat();
  const today = useToday();
  const { changeMinor } = figure;
  const cut = counted.to < asked;
  const sense = changeMinor === null || changeMinor === 0 ? 'same' : changeMinor > 0 ? 'more' : 'less';
  const amount = money(Math.abs(changeMinor ?? 0));
  const change =
    before === null || changeMinor === null
      ? null
      : cut && counted.compare !== null
        ? t(`books.hero.until.${sense}`, { amount, date: formatShortDate(counted.compare.to, today) })
        : t(`books.hero.${sense}`, { amount, before });
  return (
    <HeroAmount
      label={cut ? t('books.hero.period', { label, period: rangeText(counted.from, counted.to, today) }) : label}
      minor={figure.minor}
      currency={currency}
      meta={
        change === null && later === 0 ? undefined : (
          <>
            {change}
            <MoneyNotes todayMinor={figure.minor} scheduledMinor={later} currency={currency} onForest />
          </>
        )
      }
    />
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
      <Verdict ok={book.balanced}>{t('books.verdict.trial')}</Verdict>
      {compact ? <AccountList book={book} /> : <div className="lb-sheet"><TrialTable book={book} /></div>}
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
      {compact ? <JournalList entries={entries} currency={first.currency} /> : <div className="lb-sheet"><JournalTable entries={entries} currency={first.currency} range={range} /></div>}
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
