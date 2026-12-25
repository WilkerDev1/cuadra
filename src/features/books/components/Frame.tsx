// El marco de todos los libros: con qué se cambia de uno a otro y, debajo, la hoja con su nombre, su sello y de cuándo es.
import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { FileDown, ReceiptText } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { ANALYSIS_PRESETS, useAnalysisPeriod } from '../../../app/data/period';
import { resolveTo } from '../../../app/registry/links';
import { Start } from '../../../app/registry/start';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { cashEnd, type Sheet, type TrialBalance } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, cx, InfoTip, PageHeader, PeriodPicker, Select, type PageCreate } from '../../../ui';
import { booksDefs, rangeText, useBook, type Range } from '../data';
import { balanceBlocks, cashBlocks, fixesOf, hasFigures, incomeBlocks, reviewsOf } from '../model';
import { COMPARES, groupOf, parseCompare, type BookId } from '../open';
import { BookNav } from './BookNav';
import { BookPapers, type BookPapersProps } from './Paper';
import { Seal } from './Verdict';
import '../books.css';

/** Lo que se compara con antes. */
const COMPARABLE: readonly BookId[] = ['income', 'balance', 'cash'];
/** Lo que no es de un periodo. */
const TIMELESS: readonly BookId[] = ['chart', 'links', 'review'];
const EXPLAINED: readonly BookId[] = ['income', 'balance', 'cash', 'trial', 'ledger', 'journal', 'adjustments', 'chart', 'links'];

/** Los que se leen sobre una hoja. Lo que se corrige y lo que se entrega son piezas sueltas. */
const PAPER: readonly BookId[] = ['income', 'balance', 'cash', 'trial', 'ledger', 'journal', 'chart'];

/**
 * Lo que el libro abierto pone en la cabecera. La cabecera y el cambio de libro son del marco y no se desmontan, ni al
 * pasar de un libro a otro ni al llegar los datos: nada salta y el foco se queda donde estaba.
 */
interface Chrome {
  /** Exportar, del libro abierto. */
  actions?: ReactNode;
  /** «Nuevo asiento», «Nueva cuenta». */
  create?: PageCreate | undefined;
  /** Sin cifras no hay qué comparar ni hoja que llenar. */
  blank?: boolean;
}

function createChrome() {
  let now: Chrome = {};
  const listeners = new Set<() => void>();
  return {
    put(patch: Chrome) {
      now = { ...now, ...patch };
      for (const l of [...listeners]) l();
    },
    get: () => now,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const ChromeContext = createContext<ReturnType<typeof createChrome> | null>(null);

function usePut(patch: Chrome, gone: Chrome) {
  const chrome = useContext(ChromeContext)!;
  useLayoutEffect(() => chrome.put(patch));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `gone` siempre es lo mismo: solo se retira al desmontarse
  useLayoutEffect(() => () => chrome.put(gone), [chrome]);
}

/** Exportar el libro, en la cabecera: con su nombre en ancho y en su icono en estrecho. */
export function BookExport({ source }: { source: ExportSource }) {
  const wide = atLeast(useBreakpoint(), 'expanded');
  usePut({ actions: <ExportButton source={source} bare={!wide} /> }, { actions: null });
  return null;
}

export function BookCreate({ create }: { create: PageCreate }) {
  usePut({ create }, { create: undefined });
  return null;
}

function BookBlank() {
  usePut({ blank: true }, { blank: false });
  return null;
}

function Actions({ chrome }: { chrome: ReturnType<typeof createChrome> }) {
  return useSyncExternalStore(chrome.subscribe, () => chrome.get().actions);
}

export function Frame({ book, children }: { book: BookId; children: ReactNode }) {
  const [chrome] = useState(createChrome);
  const blank = useSyncExternalStore(chrome.subscribe, () => chrome.get().blank === true);
  const create = useSyncExternalStore(chrome.subscribe, () => chrome.get().create);
  const t = useT();
  const ws = useWorkspaceId();
  const [search, setSearch] = useSearchParams();
  const today = useToday();
  const { period, from, to, setPeriod } = useAnalysisPeriod();
  const check = useBook(booksDefs.check(ws, { from, to })).data;
  const look = groupOf(book) === 'look';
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
  // De cuándo es: en ancho, junto a lo que se hace con el libro; en estrecho, escrito en la propia hoja.
  const wide = atLeast(useBreakpoint(), 'expanded');
  const when = TIMELESS.includes(book) ? null : (
    <div className="lb-when">
      <PeriodPicker value={period} onChange={setPeriod} today={today} presets={ANALYSIS_PRESETS} />
      {!blank && COMPARABLE.includes(book) && from !== null ? (
        <Select
          size="chip"
          aria-label={t('books.compare')}
          value={COMPARES[parseCompare(search.get('comparar')) ?? 'previous']}
          onChange={setCompare}
          options={(['previous', 'last_year', 'none'] as const).map((c) => ({ value: COMPARES[c], label: t(`books.compare.${c}`) }))}
        />
      ) : null}
    </div>
  );
  const name = t(`books.name.${book}`);
  return (
    <div className="lb">
      {/* Cada libro trae lo suyo: la clave evita que «exportando…» pase de uno a otro. */}
      <PageHeader title={t('books.title')} {...(wide ? { tools: when } : {})} {...(create === undefined ? {} : { create })} actions={<Actions key={book} chrome={chrome} />} />
      <BookNav current={book} review={review} />
      {check?.balanced === false ? <Banner tone="error" title={t('books.verdict.no')}>{t('books.verdict.noHelp')}</Banner> : null}
      <section className={cx('lb-doc', PAPER.includes(book) && !blank && 'lb-doc--paper')} aria-label={name}>
        <header className="lb-head">
          <h2>{name}{EXPLAINED.includes(book) ? <InfoTip label={t('books.what', { name })}>{t(`books.tip.${book}`)}</InfoTip> : null}</h2>
          {look && !blank && check?.balanced === true ? <Seal here={book === 'trial'} /> : null}
          {wide ? null : when}
        </header>
        <ChromeContext value={chrome}>{children}</ChromeContext>
      </section>
    </div>
  );
}

/** Los libros que llevan columnas. Los demás se abren por sus renglones. */
const COLUMNS: Partial<Record<BookId, readonly string[]>> = {
  trial: ['books.col.account', 'books.col.debit', 'books.col.credit', 'books.col.balance'],
  journal: ['books.col.date', 'books.col.account', 'books.col.debit', 'books.col.credit'],
  ledger: ['books.col.date', 'books.col.debit', 'books.col.credit', 'books.col.balance'],
};

const WORDS = ['books.col.date', 'books.col.account'];

/** La hoja del libro sin escribir: sus columnas, o los renglones por los que se abre. */
function BlankBook({ book, titles, note }: { book: BookId; titles: readonly string[]; note: boolean }) {
  const t = useT();
  const columns = COLUMNS[book];
  return (
    <div className="lb-empty">
      {note ? <p className="visually-hidden">{t('books.empty')}</p> : null}
      {columns === undefined ? null : (
        <div className="lb-empty__head" aria-hidden="true">
          {columns.map((key, i) => (
            // Las palabras a la izquierda y las cifras a la derecha, como en la hoja llena.
            <span key={key} className={WORDS.includes(key) && !WORDS.includes(columns[i + 1] ?? '') ? 'is-last-word' : undefined}>{t(key)}</span>
          ))}
        </div>
      )}
      <div aria-hidden="true">
        {note ? <i>{t('books.empty.none')}</i> : null}
        {titles.map((key) => <i key={key}>{t(key)}</i>)}
        {titles.length > 0 ? null : Array.from({ length: note ? 4 : 5 }, (_, n) => <i key={n} />)}
      </div>
    </div>
  );
}

/** ¿El mismo libro, con todas las fechas, trae algo? `null` mientras no se sabe. */
function useElsewhere(book: BookId, from: string | null): boolean | null {
  const ws = useWorkspaceId();
  const all: Range = { from: null, to: useToday(), open: true };
  const look = from !== null;
  const income = useBook(booksDefs.income(ws, all, 'none'), look && book === 'income').data;
  const balance = useBook(booksDefs.balance(ws, all, 'none', null), look && book === 'balance').data;
  const cash = useBook(booksDefs.cash(ws, all, 'none'), look && book === 'cash').data;
  const rest = book !== 'income' && book !== 'balance' && book !== 'cash';
  const trial = useBook(booksDefs.trial(ws, all), look && rest).data;
  if (!look) return false;
  if (book === 'income') return income === undefined ? null : hasFigures(incomeBlocks(income)) || income.scheduledMinor !== 0;
  if (book === 'balance') return balance === undefined ? null : hasFigures(balanceBlocks(balance));
  if (book === 'cash') return cash === undefined ? null : hasFigures(cashBlocks(cash)) || cash.scheduledMinor !== 0;
  return trial === undefined ? null : trial.rows.length > 0;
}

/**
 * Un libro sin nada en el periodo: su hoja en blanco. Si hay algo en otras fechas, se va a ellas; si no hay nada en
 * ninguna, el libro se llena solo y se dice por dónde.
 */
export function Nothing({ book, titles = [] }: { book: BookId; titles?: readonly string[] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const { from, setPeriod } = useAnalysisPeriod();
  const elsewhere = useElsewhere(book, from);
  return (
    <>
      <BookBlank />
      {elsewhere === false ? (
        <Start
          ask={t('insights.start')}
          said={t('books.empty.ever')}
          lead={<BlankBook book={book} titles={titles} note={false} />}
          items={[
            { id: 'write', label: t('insights.start.write'), icon: ReceiptText, tint: 1, to: resolveTo('workspace', 'movimientos', ws) },
            { id: 'import', label: t('insights.start.import'), icon: FileDown, tint: 7, to: resolveTo('workspace', 'importar', ws) },
          ]}
        />
      ) : (
        <>
          <BlankBook book={book} titles={titles} note />
          {elsewhere === null ? null : (
            <Button className="lb-all" onClick={() => setPeriod({ preset: 'all' })}>
              {t('books.empty.all')}
            </Button>
          )}
        </>
      )}
    </>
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
