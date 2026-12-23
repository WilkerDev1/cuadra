// El marco de todos los libros: el índice, el nombre del libro, su periodo y, arriba, lo que se hace con él.
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { ANALYSIS_PRESETS, useAnalysisPeriod } from '../../../app/data/period';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { cashEnd, type Sheet, type TrialBalance } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, EmptyState, PageHeader, PeriodPicker, Select } from '../../../ui';
import { booksDefs, rangeText, useBook, type Range } from '../data';
import { fixesOf, reviewsOf } from '../model';
import { COMPARES, parseCompare, type BookId } from '../open';
import { BookIndex, BookTitle } from './BookNav';
import { BookPapers, type BookPapersProps } from './Paper';
import '../books.css';

/** Lo que se compara con antes. */
const COMPARABLE: readonly BookId[] = ['income', 'balance', 'cash'];
/** Lo que no es de un periodo. */
const TIMELESS: readonly BookId[] = ['chart', 'links', 'review'];
const EXPLAINED: readonly BookId[] = ['income', 'balance', 'cash', 'trial', 'ledger', 'journal', 'adjustments', 'chart', 'links'];

export interface FrameProps {
  book: BookId;
  /** Lo que se exporta. `null`: todavía no hay nada. */
  source?: ExportSource | null;
  /** En lugar de exportar: «Nuevo asiento», «Nueva cuenta». */
  action?: ReactNode;
  children: ReactNode;
}

export function Frame({ book, source = null, action, children }: FrameProps) {
  const t = useT();
  const ws = useWorkspaceId();
  const [search, setSearch] = useSearchParams();
  const today = useToday();
  const { period, from, to, setPeriod } = useAnalysisPeriod();
  const check = useBook(booksDefs.check(ws, to)).data;
  const review = check === undefined ? 0 : fixesOf(check).length + reviewsOf(check).length;
  const setCompare = (value: string) =>
    setSearch(
      (now) => {
        const out = new URLSearchParams(now);
        out.set('comparar', value);
        return out;
      },
      { replace: true },
    );
  // En ancho, arriba, junto a las pestañas. En estrecho, en la línea del título: una fila de botones menos antes del libro.
  const size = useBreakpoint();
  const wide = atLeast(size, 'expanded');
  const compact = size === 'compact';
  const actions = action ?? (source === null ? null : <ExportButton source={source} bare={!wide} />);
  return (
    <>
      {/* En ancho siempre lleva su hueco, aunque no haya nada que hacer: así el libro no salta de sitio al cambiar. */}
      <PageHeader title={t('books.title')} {...(wide ? { actions } : {})} />
      <div className="lb-frame">
        <div className="lb">
          <BookIndex current={book} review={review} />
          <div className="lb-doc">
            <header className="lb-bar">
              <BookTitle book={book} review={review} {...(EXPLAINED.includes(book) ? { tip: t(`books.tip.${book}`) } : {})} />
              {compact && action === undefined ? actions : null}
              {TIMELESS.includes(book) ? null : (
                <div className="lb-when">
                  <PeriodPicker value={period} onChange={setPeriod} today={today} presets={ANALYSIS_PRESETS} />
                  {COMPARABLE.includes(book) && from !== null ? (
                    <Select
                      className="lb-compare"
                      aria-label={t('books.compare')}
                      value={COMPARES[parseCompare(search.get('comparar')) ?? 'previous']}
                      onChange={setCompare}
                      options={(['previous', 'last_year', 'none'] as const).map((c) => ({ value: COMPARES[c], label: t(`books.compare.${c}`) }))}
                    />
                  ) : null}
                  {wide ? null : action}
                </div>
              )}
              {!compact && !wide && action === undefined ? actions : null}
              {TIMELESS.includes(book) && !wide ? action : null}
            </header>
            {children}
          </div>
        </div>
      </div>
    </>
  );
}

/** Un libro sin nada en el periodo: el camino corto es mirar todas las fechas. */
export function Nothing({ book }: { book: BookId }) {
  const t = useT();
  const { from, setPeriod } = useAnalysisPeriod();
  return (
    <Frame book={book}>
      {from === null ? (
        <EmptyState message={t('books.empty.ever')} />
      ) : (
        <EmptyState variant="no-results" message={t('books.empty')} action={<Button onClick={() => setPeriod({ preset: 'all' })}>{t('books.empty.all')}</Button>} />
      )}
    </Frame>
  );
}

export function Failed({ retry }: { retry: () => void }) {
  const t = useT();
  return (
    <Banner tone="error" action={<Button onClick={retry}>{t('books.retry')}</Button>}>
      {t('books.error')}
    </Banner>
  );
}

/** Lo siguiente de un libro largo. */
export function More({ query }: { query: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown } }) {
  const t = useT();
  if (!query.hasNextPage) return null;
  return (
    <Button className="lb-more" loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
      {t('books.more')}
    </Button>
  );
}

/**
 * Lo que hace falta para exportar un libro: nombre, hojas y papel. El papel sale con un código que recuerda la balanza de
 * esas fechas: si después alguien cambia algo, comprobarlo dice qué cuentas ya no dan lo mismo.
 */
export function useBookSource(name: string, range: Range): (sheets: () => Promise<Sheet[]>, paper: () => Promise<Omit<BookPapersProps, 'stamp'>>, trial?: TrialBalance) => ExportSource {
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const today = useToday();
  const space = useWorkspace().data?.name ?? '';
  const full = `${name} ${space} ${rangeText(range.from, cashEnd(range, today)!)}`;
  return (sheets, paper, trial) => ({
    name: full,
    sheets,
    printable: async () => {
      const documents = await paper();
      const { display } = await cuadra.books.issueCode(ws, { trialBalance: trial ?? (await cuadra.books.trialBalance(ws, range)) }, full);
      return <BookPapers {...documents} stamp={{ space, code: display, issued: today }} />;
    },
  });
}
