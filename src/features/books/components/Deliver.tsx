import { useCuadra } from '../../../app/data/CuadraProvider';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { exportTranslate } from '../../../app/data/sheets';
import { useToday } from '../../../app/state/day';
import { Link, useSearchParams } from 'react-router';
import { booksToSheets, cashEnd, toIsoDate, type BooksPack, type Sheet } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Skeleton, Stamp } from '../../../ui';
import { booksDefs, rangeText, useBook, type Range } from '../data';
import { fixesOf, heroLabel } from '../model';
import { bookHref, GROUPS } from '../open';
import { Failed, Frame, Nothing } from './Frame';
import { BookPapers } from './Paper';

/** Lo que lleva el paquete, en su orden: los libros que se miran. */
const PACK = GROUPS.look;

/** El paquete para el contador: la portada con lo que lleva, cómo sale y lo que ya se entregó. */
export function Deliver({ range }: { range: Range }) {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const today = useToday();
  const [search] = useSearchParams();
  const space = useWorkspace().data?.name ?? '';
  const check = useBook(booksDefs.check(ws, range));
  const trial = useBook(booksDefs.trial(ws, range)).data;
  const income = useBook(booksDefs.income(ws, range, 'none')).data;
  const balance = useBook(booksDefs.balance(ws, range, 'none', null)).data;
  const cash = useBook(booksDefs.cash(ws, range, 'none')).data;
  const kind = useBook(booksDefs.catalog(ws)).data?.kind;
  const issued = useBook(booksDefs.issued(ws)).data;
  if (check.isError) return <Frame book="deliver"><Failed retry={() => void check.refetch()} /></Frame>;
  if (check.data === undefined || trial === undefined) return <Frame book="deliver"><Skeleton rows={4} /></Frame>;
  if (trial.rows.length === 0) return <Nothing book="deliver" titles={PACK.map((b) => `books.name.${b}`)} />;

  // El paquete cuenta hasta hoy: se nombra por lo que trae.
  const period = rangeText(range.from, cashEnd(range, today)!);
  const suffix = ` ${t('books.deliver.file')}`;
  const name = `${space} ${period}${suffix}`;
  const make = async (): Promise<{ pack: BooksPack; display: string }> => {
    const pack = await booksDefs.pack(ws, range)(cuadra);
    const { display } = await cuadra.books.issueCode(ws, pack, name);
    return { pack, display };
  };
  const cover = (display: string): Sheet => ({
    name: t('books.deliver.cover'),
    columns: [{ key: 'what', header: t('books.name.deliver'), type: 'text', width: 28 }, { key: 'value', header: space, type: 'text', width: 40 }],
    rows: [
      [t('books.deliver.period'), period],
      [t('books.deliver.currency'), trial.currency.code],
      [t('books.deliver.issued'), formatDate(today)],
      [t('books.deliver.code'), display],
    ],
  });
  const loose = fixesOf(check.data).length;
  const packs = (issued ?? []).filter((p) => p.books && p.title.endsWith(suffix));
  const last = packs.find((p) => p.title === name);
  const older = packs.filter((p) => p !== last).slice(0, 5);
  /** Lo que dice cada libro, en una cifra. */
  const says: Record<(typeof PACK)[number], { what: string; minor?: number | undefined }> = {
    income: { what: t(heroLabel(kind, income?.net.minor ?? 0)), minor: income?.net.minor },
    balance: { what: t('books.class.equity'), minor: balance?.equity.total.minor },
    cash: { what: t('books.cash.closing'), minor: cash?.closing.minor },
    trial: { what: t('books.deliver.sides'), minor: trial.totals.closingDebitMinor },
    ledger: { what: t('books.deliver.accounts', { n: trial.rows.length }) },
    journal: { what: t('books.trial.moved'), minor: trial.totals.debitMinor },
  };
  const source: ExportSource = {
    name,
    sheets: async () => {
      const { pack, display } = await make();
      return [cover(display), ...booksToSheets(pack, { t: exportTranslate(t), date: formatDate })];
    },
    printable: async () => {
      const { pack, display } = await make();
      const { journal, ledgers: _, ...statements } = pack;
      return <BookPapers {...statements} adjustments={{ ...journal, entries: journal.entries.filter((e) => e.kind === 'adjustment') }} stamp={{ space, code: display, issued: today }} />;
    },
  };
  return (
    <Frame book="deliver">
      <article className="lb-cover">
        <div className="lb-cover__title">
          <h3><small>{space}</small>{period}</h3>
          {trial.balanced ? <Stamp size="4rem" /> : null}
          {last === undefined ? null : <p role="status">{t('books.deliver.done', { date: formatDate(toIsoDate(new Date(last.issuedAt))) })} <strong className="num">{last.display}</strong></p>}
          {loose === 0 ? null : <Link className="lb-loose ui-state" to={bookHref(ws, 'review', search)} viewTransition><b className="lb-count num">{loose}</b>{t('books.deliver.loose', { n: loose })}</Link>}
          <ExportButton variant="filled" size="lg" source={source} />
        </div>
        <ol>
          {PACK.map((b) => (
            <li key={b}>
              <Link className="ui-state" to={bookHref(ws, b, search)} viewTransition>
                <span>{t(`books.name.${b}`)}<small>{says[b].what}</small></span>
                {says[b].minor === undefined ? null : <AmountText minor={says[b].minor} currency={trial.currency} symbol={false} size="table" neutral />}
              </Link>
            </li>
          ))}
        </ol>
      </article>
      {older.length === 0 ? null : (
        <section className="lb-given">
          <h3>{t('books.deliver.before')}</h3>
          <ul>
            {older.map((p) => (
              <li key={p.id}>
                <span>{p.title.slice(0, -suffix.length).replace(`${space} `, '')}<small className="num">{p.display}</small></span>
                <time dateTime={p.issuedAt}>{formatDate(toIsoDate(new Date(p.issuedAt)))}</time>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Frame>
  );
}
