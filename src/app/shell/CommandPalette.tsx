import { ArrowLeft, ChevronRight, PenLine, Search, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { useParams } from 'react-router';
import type { Currency, Id } from '../../core';
import { useT } from '../../i18n';
import { formatCount } from '../../i18n/format';
import { Banner, Button, Chip, cx, IconButton, List, ListItem, LoadingIndicator, tintVars } from '../../ui';
import { htmlAttrs, lightDismissFallback } from '../../ui/lib';
import { dueNow, usePost } from '../data/answers';
import { useAuth } from '../data/auth';
import { useCuadra } from '../data/CuadraProvider';
import { useWorkspaces } from '../data/hooks';
import { useSearch, useSearchStart, type FoundHit, type FoundKind } from '../data/search';
import { allFeatures, useModules, useNav, useQuickActions, useSetModule } from '../registry/hooks';
import { entityPath } from '../registry/entities';
import { useGo } from '../registry/navigation';
import { buildSettingsIndex } from '../settings/index-model';
import { atLeast, useBreakpoint, type Breakpoint } from '../state/breakpoint';
import { useToday } from '../state/day';
import { useUiStore } from '../state/uiStore';
import { buildPaletteItems, findInApp, type PaletteItem, type PaletteRun } from './palette';
import { backCloses } from './searchBack';
import { Drawing } from './SearchDrawing';
import { AppCard, AppRow, AppTile, HitActions, HitAmount, HitCard, HitFace, HitFacts, HitRelated, HitRow, HitTile, hitTint, KindCard, SearchIcon, shortName } from './SearchPieces';
import { placeSearch } from './searchPlace';
import { entriesOf, hitId, startOf, viewOf, type Block, type Entry, type View } from './searchView';
import './search.css';

/** Buscar (Ctrl/⌘+K, «/» o su botón): cualquier cosa del libro y, detrás, lo de la app. Montado siempre; cerrado, sin trabajo. */
export function CommandPalette() {
  const open = useUiStore((s) => s.overlay === 'palette');
  const closeOverlay = useUiStore((s) => s.closeOverlay);
  const close = useCallback(() => closeOverlay('palette'), [closeOverlay]);
  const t = useT();
  const breakpoint = useBreakpoint();
  const compact = breakpoint === 'compact';
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);

  // Lo de dentro existe mientras está abierto y mientras se va: cada vez que se abre empieza de cero.
  const [turn, setTurn] = useState(0);
  const [live, setLive] = useState(open);
  const [was, setWas] = useState(open);
  if (open !== was) {
    setWas(open);
    if (open) {
      setLive(true);
      setTurn(turn + 1);
    }
  }

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    if (open && !el.open) {
      delete el.dataset['gone'];
      setPlace(el, breakpoint);
      el.showModal();
      input.current?.focus();
    } else if (!open && el.open) el.close();
    // Solo al abrir y cerrar; el cambio de tamaño lo atiende el efecto de abajo.
  }, [open]);

  useEffect(() => {
    if (open || !live) return;
    let still = true;
    void Promise.allSettled((ref.current?.getAnimations() ?? []).map((a) => a.finished)).then(() => {
      if (still) setLive(false);
    });
    return () => {
      still = false;
    };
  }, [open, live]);

  useEffect(() => {
    const el = ref.current;
    if (!open || el === null) return;
    const place = () => setPlace(el, breakpoint);
    place();
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    return () => {
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
    };
  }, [open, breakpoint]);

  useEffect(() => {
    const el = ref.current;
    return el === null ? undefined : lightDismissFallback(el, close);
  }, [close]);

  const release = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    if (!open || !compact) return;
    const leave = backCloses(close);
    release.current = leave;
    return () => {
      void leave();
      release.current = null;
    };
  }, [open, compact, close]);

  /** Cierra y, cuando la entrada de Atrás ya no está, hace lo suyo. Al irse a otra página no se anima: ya se anima ella. */
  const leaveTo = useCallback(
    (then: () => void) => {
      deafToRepeat();
      if (ref.current !== null) ref.current.dataset['gone'] = '';
      const left = release.current?.();
      close();
      if (left === undefined) then();
      else void left.then(then);
    },
    [close],
  );

  // El diálogo guarda el sitio de la hoja más alta: tocar debajo de la hoja también es tocar fuera.
  const pressed = useRef(false);
  return (
    <dialog
      ref={ref}
      className="search"
      data-full={compact || undefined}
      aria-label={t('common.nav.search')}
      onClose={close}
      onPointerDown={(e) => (pressed.current = e.target === e.currentTarget)}
      onClick={(e) => {
        if (pressed.current && e.target === e.currentTarget) close();
      }}
      {...htmlAttrs({ closedby: 'any' })}
    >
      {live ? <SearchBody key={turn} input={input} breakpoint={breakpoint} open={open} close={close} leaveTo={leaveTo} /> : null}
    </dialog>
  );
}

/** Lo que puede tardar en llegar el segundo clic de un doble clic. */
const REPEAT_MS = 500;

/** El botón ya no está: el segundo clic de un doble clic caería en la página de detrás. Ese no cuenta. */
function deafToRepeat(): void {
  const swallow = (e: MouseEvent) => {
    if (e.detail < 2) return;
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('click', swallow, true);
  window.setTimeout(() => window.removeEventListener('click', swallow, true), REPEAT_MS);
}

/** Pone el panel donde está su botón. En el teléfono, en lo que el teclado deja a la vista. */
function setPlace(el: HTMLDialogElement, breakpoint: Breakpoint): void {
  const button = [...document.querySelectorAll<HTMLElement>('[data-search]')].find((b) => b.getClientRects().length > 0);
  const lens = button?.querySelector('svg');
  const full = breakpoint === 'compact';
  const seen = window.visualViewport;
  const place = placeSearch({
    button: button === undefined || lens == null ? null : { box: button.getBoundingClientRect(), lens: lens.getBoundingClientRect() },
    view: full && seen !== null ? { width: window.innerWidth, height: seen.height } : { width: document.documentElement.clientWidth, height: window.innerHeight },
    rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
    width: full ? 'full' : atLeast(breakpoint, 'expanded') ? 60 : 40,
  });
  const top = full && seen !== null ? seen.offsetTop : place.y;
  const vars = { '--x': `${place.x}px`, '--y': `${top}px`, '--w': `${place.width}px`, '--h': `${place.height}px`, '--from': place.from };
  for (const [name, value] of Object.entries(vars)) {
    if (value === null) el.style.removeProperty(name);
    else el.style.setProperty(name, value);
  }
}

/** Todo lo de la app que se puede encontrar aquí. */
function useAppItems(wsId: string | undefined): PaletteItem[] {
  const t = useT();
  const auth = useAuth();
  const quickActions = useQuickActions();
  const nav = useNav();
  const workspaces = useWorkspaces();
  const modules = useModules();
  const theme = useUiStore((s) => s.theme);
  const on = useMemo(() => modules.filter((m) => m.on).map((m) => m.id), [modules]);
  const settings = useMemo(() => buildSettingsIndex({ t, features: allFeatures(), on, hasSpace: wsId !== undefined }), [t, on, wsId]);
  return useMemo(
    () => buildPaletteItems({ t, wsId, quickActions, nav, settings, on, workspaces: workspaces.data ?? [], authEnabled: auth.enabled, theme }),
    [t, wsId, quickActions, nav, settings, on, workspaces.data, auth.enabled, theme],
  );
}

function useRun(leaveTo: (then: () => void) => void, close: () => void): (action: PaletteRun) => void {
  const go = useGo();
  const auth = useAuth();
  const setModule = useSetModule();
  const setTheme = useUiStore((s) => s.setTheme);
  const openOverlay = useUiStore((s) => s.openOverlay);
  return (action) => {
    if (action.type === 'navigate') leaveTo(() => go(action.to, action.setting === undefined ? undefined : { state: { setting: action.setting } }));
    else if (action.type === 'help') leaveTo(() => openOverlay('help'));
    else {
      close();
      if (action.type === 'theme') setTheme(action.value);
      else if (action.type === 'module') void setModule(action.id, action.on);
      else void auth.lock();
    }
  };
}

/** Hay teclado de verdad: se enseñan las teclas y hay una fila marcada para Enter. */
const hasKeyboard = () => window.matchMedia('(any-pointer: fine)').matches;
/** Lo que el libro tarda en llegar sin que se note. */
const PATIENCE_MS = 300;
/** Pasar por encima de camino a otro sitio no marca. */
const HOVER_MS = 90;

interface BodyProps {
  input: RefObject<HTMLInputElement | null>;
  breakpoint: Breakpoint;
  open: boolean;
  close: () => void;
  leaveTo: (then: () => void) => void;
}

function SearchBody({ input, breakpoint, open, close, leaveTo }: BodyProps) {
  const t = useT();
  const { wsId } = useParams();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [only, setOnly] = useState<FoundKind | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [fine] = useState(hasKeyboard);
  const compact = breakpoint === 'compact';
  const keys = fine && !compact;
  const wide = atLeast(breakpoint, 'expanded');

  const items = useAppItems(wsId);
  const book = useSearch(query, only ?? undefined);
  const { retry } = book;
  const start = useSearchStart();
  const space = useWorkspaces().data?.find((w) => w.id === wsId);
  const late = useLate(true, 2 * PATIENCE_MS);
  const go = useGo();
  const run = useRun(leaveTo, close);

  // Mientras llega lo nuevo se queda lo anterior, entero: lo del libro y lo de la app cambian a la vez.
  const text = query.trim();
  const settled = !book.pending;
  const fresh = useMemo(
    () => (text === '' || !settled ? null : viewOf({ query: text, found: book.failed ? undefined : book.found, app: findInApp(items, text), only })),
    [text, settled, book.failed, book.found, items, only],
  );
  const last = useRef<View | null>(null);
  const view = settled ? fresh : last.current;
  useEffect(() => {
    if (settled) last.current = fresh;
  }, [settled, fresh]);
  const slow = useLate(!settled, PATIENCE_MS);

  const quiet = space?.lastMovementDate === null || late;
  // Sin nada que enseñar, lo de siempre sigue a mano.
  const blocks = useMemo(
    () => (view !== null && !view.nothing ? view.blocks : [...(view?.blocks ?? []), ...startOf({ start, items, hasSpace: wsId !== undefined, quiet })]),
    [view, start, items, wsId, quiet],
  );
  const best = view?.best ?? null;
  const entries = useMemo(() => entriesOf(best, blocks), [best, blocks]);
  // Con teclado, lo primero que se encuentra queda listo para Enter. Sin escribir, o con el dedo, no hay nada elegido.
  const first = view !== null && (view.best !== null || view.blocks.length > 0) ? entries[0] : undefined;
  const marked = entries.find((e) => e.id === cursor) ?? (keys ? first : undefined);

  const write = (next: string) => {
    setQuery(next);
    setCursor(null);
    waiting.current = null;
    if (next.trim() === '') setOnly(null);
  };
  const choose = (kind: FoundKind | null) => {
    setOnly(kind);
    setCursor(null);
    input.current?.focus();
  };

  const goTo = (to: string) => leaveTo(() => go(to));
  /** «Registrar» un fijo: si ya toca y se sabe cuánto es, de un toque y con su «Deshacer»; si no, en su ficha. */
  const post = usePost();
  const cuadra = useCuadra();
  const today = useToday();
  // Dos toques son un solo registro: el segundo llegaría a pedir la misma fecha.
  const registering = useRef(false);
  const register = (scheduleId: Id) => {
    if (wsId === undefined || registering.current) return;
    registering.current = true;
    const open = entityPath(wsId, 'schedule', scheduleId);
    void dueNow(cuadra, wsId, scheduleId, today)
      .catch(() => null)
      .then((ref) => {
        if (ref !== null) leaveTo(() => post.mutate(ref));
        else if (open !== null) goTo(open);
      });
  };
  const act = (entry: Entry) => {
    if (entry.type === 'hit') goTo(entry.hit.to);
    else if (entry.type === 'capture') goTo(entry.to);
    else if (entry.type === 'app') run(entry.app.item.run);
    else if (entry.type === 'everywhere') choose(null);
    else if (entry.type === 'more') {
      if (entry.to === null) choose(entry.kind);
      else goTo(entry.to);
    } else {
      write(entry.query);
      input.current?.focus();
    }
  };

  // Enter antes de que lleguen los resultados: se abre el primero de esa búsqueda, no lo que estaba debajo.
  const waiting = useRef<string | null>(null);
  useEffect(() => {
    if (!settled || waiting.current === null) return;
    const said = waiting.current === text;
    waiting.current = null;
    if (said && first !== undefined) act(first);
  });

  const optionId = (id: string) => `${listId}-${id}`;
  const move = (step: 1 | -1) => {
    if (entries.length === 0) return;
    const at = marked === undefined ? (step === 1 ? -1 : 0) : entries.indexOf(marked);
    const next = entries[(at + step + entries.length) % entries.length]!;
    setCursor(next.id);
    document.getElementById(optionId(next.id))?.scrollIntoView({ block: 'nearest' });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // Con un acento o una palabra a medio componer, Enter y las flechas son del teclado.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (!settled && keys) waiting.current = text;
      else if (marked !== undefined) act(marked);
      // Con el dedo, la tecla «Buscar» quita el teclado y deja ver la lista entera.
      else if (!keys) input.current?.blur();
    }
  };

  const hover = useRef(0);
  useEffect(() => () => window.clearTimeout(hover.current), []);
  // Marca donde el puntero se queda: cruzar filas de camino a un botón no cambia lo marcado.
  const aim = (id: string) => (e: PointerEvent) => {
    window.clearTimeout(hover.current);
    if (keys && e.pointerType === 'mouse') hover.current = window.setTimeout(() => setCursor(id), HOVER_MS);
  };
  const option = (entry: Entry, className: string, children: ReactNode) => (
    <div
      key={entry.id}
      id={optionId(entry.id)}
      role="option"
      aria-selected={entry.id === marked?.id}
      className={cx('search__opt', className)}
      onClick={() => act(entry)}
      onPointerEnter={aim(entry.id)}
      onPointerMove={aim(entry.id)}
      onPointerLeave={() => window.clearTimeout(hover.current)}
    >
      {children}
    </div>
  );

  const tiles = start.recent.length === 0 || wide;
  const label = (b: Block): string | undefined =>
    b.title === null ? undefined : b.title === 'fresh' ? t('common.fab.label') : typeof b.title === 'string' ? t(`common.search.${b.title}`) : t(`common.search.kind.${b.title.kind}`);
  const block = (b: Block) => {
    const name = label(b);
    const pieces = b.id === 'fresh' || (b.id === 'frequent' && tiles);
    const faces = b.id === 'frequent' && !tiles;
    const heading = name === undefined ? null : <h2 aria-hidden="true">{name}</h2>;
    return (
      <div key={b.id} id={`${listId}:${b.id}`} role="group" aria-label={name ?? t('common.palette.results', { n: b.entries.length })} className="search__block" data-block={b.id}>
        {heading}
        {pieces || faces ? (
          <div className={pieces ? 'search__tiles' : 'search__faces'} role="presentation">
            {b.entries.map((e) => option(e, pieces ? 'search__opt--tile' : 'search__opt--face', e.type === 'hit' ? pieces ? <HitTile hit={e.hit} /> : <HitFace hit={e.hit} /> : e.type === 'app' ? <AppTile app={e.app} /> : null))}
          </div>
        ) : (
          <div className="ui-list" role="presentation">
            {b.entries.map((e) => option(e, 'search__opt--row', <EntryRow entry={e} compact={compact} keys={keys} />))}
          </div>
        )}
      </div>
    );
  };

  const card = best !== null && !wide;
  const beside = wide && view !== null && !view.nothing ? marked : undefined;
  const [scroller, edges] = useEdges(`${view?.query ?? ''} ${only ?? ''}`);
  const owns = [...(card ? [optionId(hitId(best))] : []), ...blocks.map((b) => `${listId}:${b.id}`)];

  // Lo que se entendió, al lado de donde se escribió; en el teléfono no cabe ahí y va al pie, junto al pulgar.
  const pieces =
    view === null || view.pieces.length === 0 ? null : (
      <div className="search__pieces" role="group" aria-label={t('common.search.pieces')}>
        {view.pieces.map((p) => (
          <Chip key={`${p.type}:${p.raw}`} variant="filter" onRemove={() => { write(p.without); input.current?.focus(); }}>
            {p.label}
          </Chip>
        ))}
      </div>
    );

  const sheet = useCalmHeight(`${text} ${only ?? ''}`, settled, !compact);

  return (
    <div ref={sheet} className="search__in">
      <div className="search__bar">
        {keys ? <Search aria-hidden className="search__lens" /> : <IconButton label={t('common.close')} icon={ArrowLeft} tooltip={false} onClick={close} />}
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-expanded={entries.length > 0}
          aria-controls={listId}
          aria-activedescendant={marked === undefined ? undefined : optionId(marked.id)}
          aria-autocomplete="list"
          aria-label={t('common.nav.search')}
          className="search__input"
          placeholder={exampleOf(start.frequent, t)}
          value={query}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(e) => write(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {compact ? null : pieces}
        {slow ? <LoadingIndicator label={t('ui.loading')} size="1.5rem" /> : null}
        {query === '' ? null : (
          <IconButton
            label={t('common.search.clear')}
            icon={X}
            tooltip={false}
            onClick={() => {
              write('');
              input.current?.focus();
            }}
          />
        )}
        {keys ? (
          <button type="button" className="search__esc ui-state" aria-label={t('common.close')} onClick={close}>
            <kbd aria-hidden="true">Esc</kbd>
          </button>
        ) : null}
      </div>
      <div className={cx('search__body', beside !== undefined && 'search__body--two', (view === null || view.nothing) && wide && blocks.some((b) => b.id === 'recent') && blocks.some((b) => b.id === 'frequent') && 'search__body--start')}>
        <div ref={scroller} className="search__list" {...edges}>
          {book.failed ? (
            <Banner tone="error" title={t('common.search.failed')} action={<Button onClick={retry}>{t('common.search.retry')}</Button>} />
          ) : null}
          {view?.nothing === true && !book.failed ? (
            <p className="search__nothing">
              {view.only === null ? t('common.search.nothing', { query: clip(view.query) }) : t('common.search.nothingIn', { kind: t(`common.search.kind.${view.only}`), query: clip(view.query) })}
            </p>
          ) : null}
          {card ? (
            <div className="search__best" style={tintVars(hitTint(best))}>
              {option({ type: 'hit', id: hitId(best), hit: best }, 'search__best-open', <><HitFacts hit={best} /><HitAmount hit={best} size="l" /></>)}
              {wsId === undefined ? null : <HitActions hit={best} wsId={wsId} onGo={goTo} onPost={register} />}
              {wsId === undefined || space === undefined || view?.blocks.length !== 0 ? null : <Alone hit={best} wsId={wsId} currency={space.currency} open={open} />}
            </div>
          ) : null}
          <div id={listId} role="listbox" aria-label={t('common.nav.search')} aria-owns={owns.join(' ')}>
            {best !== null && !card ? (
              <div id={`${listId}:best`} role="group" aria-label={best.title} className="search__block">
                <List role="group">{option({ type: 'hit', id: hitId(best), hit: best }, 'search__opt--row', <HitRow hit={best} wrap={false} />)}</List>
              </div>
            ) : null}
            {blocks.map(block)}
          </div>
        </div>
        {beside === undefined ? null : <Beside entry={beside} keys={keys} wsId={wsId} currency={space?.currency} listed={new Set(entries.map((e) => e.id))} open={open} onGo={goTo} onPost={register} />}
      </div>
      {view === null || view.kinds.length === 0 ? (
        compact ? pieces : null
      ) : (
        <div className="search__kinds" role="group" aria-label={t('common.search.kinds')}>
          {compact ? pieces : null}
          {view.only === null
            ? view.kinds.map((k) => (
                <Chip key={k.kind} value={<span className="num">{formatCount(k.total)}</span>} onClick={() => choose(k.kind)}>
                  {t(`common.search.kind.${k.kind}`)}
                </Chip>
              ))
            : (
                <Chip variant="filter" value={<span className="num">{formatCount(view.kinds[0]?.total ?? 0)}</span>} onRemove={() => choose(null)}>
                  {t(`common.search.kind.${view.only}`)}
                </Chip>
              )}
        </div>
      )}
      <p className="visually-hidden" role="status">
        {view === null ? '' : t('common.palette.results', { n: view.total })}
      </p>
    </div>
  );
}

function EntryRow({ entry, compact, keys }: { entry: Entry; compact: boolean; keys: boolean }) {
  const t = useT();
  const masculine = (kind: FoundKind) => MASCULINE.includes(kind);
  if (entry.type === 'hit') return <HitRow hit={entry.hit} wrap={compact} />;
  if (entry.type === 'app') return <AppRow app={entry.app} keys={keys} wrap={compact} />;
  if (entry.type === 'capture') return <ListItem lead={<SearchIcon icon={PenLine} />} title={t('common.search.capture', { text: clip(entry.text) })} wrap />;
  if (entry.type === 'everywhere') return <ListItem lead={<SearchIcon icon={Search} />} title={t('common.search.everywhere')} wrap />;
  if (entry.type === 'without')
    return (
      <ListItem
        lead={<SearchIcon icon={Search} />}
        title={t(`common.search.without.${entry.dropped.type}`, { query: clip(entry.query), dropped: clip(entry.dropped.raw) })}
        meta={t('common.palette.results', { n: entry.total })}
        wrap
      />
    );
  const gender = masculine(entry.kind) ? 'm' : 'f';
  return (
    <span className="search__more">
      {entry.to === null ? t(`common.search.these.${gender}`, { n: entry.total }) : t(`common.search.all.${gender}`, { n: entry.total, name: t(`common.search.kind.${entry.kind}`) })}
      <ChevronRight aria-hidden="true" />
    </span>
  );
}
const MASCULINE: readonly FoundKind[] = ['transaction', 'schedule', 'goal', 'san', 'report'];

/** Un mensaje pegado entero no se repite en la letra de un título. */
const QUOTE_MAX = 60;
const clip = (text: string): string => (text.length <= QUOTE_MAX ? text : `${text.slice(0, QUOTE_MAX - 1).trimEnd()}…`);

/** En el teléfono, el dibujo de lo que se llama justo así cuando es lo único que hay. */
function Alone({ hit, wsId, currency, open }: { hit: FoundHit; wsId: Id; currency: Currency; open: boolean }) {
  const rested = useLate(open, 2 * HOVER_MS, hit.id);
  return <Drawing {...{ hit, wsId, currency, rested }} none={null} />;
}

/** Al lado de la lista, en ancho: la ficha de lo marcado, con lo que se hace con ello y lo que tiene alrededor. */
function Beside({ entry, keys, wsId, currency, listed, open, onGo, onPost }: { entry: Entry; keys: boolean; wsId: string | undefined; currency: Currency | undefined; listed: ReadonlySet<string>; open: boolean; onGo: (to: string) => void; onPost: (scheduleId: Id) => void }) {
  // Al bajar deprisa por la lista no se pregunta por cada fila.
  const rested = useLate(open, 2 * HOVER_MS, entry.id);
  if (entry.type === 'hit') {
    const { hit } = entry;
    return (
      <aside key={entry.id} className="search__side" aria-label={hit.title}>
        <HitCard hit={hit} actions={wsId === undefined ? null : <HitActions hit={hit} wsId={wsId} onGo={onGo} onPost={onPost} />}>
          {wsId === undefined || currency === undefined ? null : <Drawing {...{ hit, wsId, currency, rested }} none={<HitRelated hit={hit} wsId={wsId} currency={currency} listed={listed} onGo={onGo} />} />}
        </HitCard>
      </aside>
    );
  }
  // Lo demás no tiene nada que no diga ya su fila: es solo para ver.
  return (
    <div key={entry.id} className="search__side" aria-hidden="true">
      {entry.type === 'app' ? <AppCard app={entry.app} keys={keys} /> : entry.type === 'more' ? <KindCard kind={entry.kind} total={entry.total} /> : null}
    </div>
  );
}

/** El ejemplo del campo empieza por alguien de este libro: escribirlo encuentra algo. Con el libro vacío no hay ejemplo. */
function exampleOf(frequent: readonly FoundHit[], t: ReturnType<typeof useT>): string {
  const names = frequent.filter((h) => h.kind === 'contact').map((h) => shortName(h.title));
  const name = names.find((n) => n.length <= NAME_MAX) ?? names.map((n) => n.split(' ')[0]!).find((n) => n.length > 3 && n.length <= NAME_MAX);
  return name === undefined ? t('common.nav.search') : t('common.search.example', { name });
}
const NAME_MAX = 12;

/** `true` cuando `on` lleva así `ms`. Vuelve a empezar si cambia `about`. */
function useLate(on: boolean, ms: number, about?: string): boolean {
  const [late, setLate] = useState<string | null>(null);
  const key = about ?? '-';
  useEffect(() => {
    if (!on) return;
    const id = window.setTimeout(() => setLate(key), ms);
    return () => {
      window.clearTimeout(id);
      setLate(null);
    };
  }, [on, ms, key]);
  return on && late === key;
}

/** Con esto sin escribir, ya se puede encoger. */
const CALM_MS = 600;

/**
 * El alto de la hoja: crece en cuanto hace falta y encoge solo al parar de escribir, una vez por búsqueda. Mientras se
 * escribe, y al ir de una fila a otra, guarda el que tenía: nada salta en cada letra.
 */
function useCalmHeight(about: string, ready: boolean, on: boolean): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el === null || !on) return;
    const sizes = new ResizeObserver(() => el.style.setProperty('--held', `${el.offsetHeight}px`));
    sizes.observe(el);
    return () => {
      sizes.disconnect();
      el.style.removeProperty('--held');
    };
  }, [on]);
  useEffect(() => {
    if (!on || !ready) return;
    const id = window.setTimeout(() => {
      const el = ref.current;
      if (el === null) return;
      const was = el.offsetHeight;
      el.style.setProperty('--held', '0rem');
      const now = el.offsetHeight;
      el.style.setProperty('--held', `${now}px`);
      if (was - now < 2) return;
      const css = getComputedStyle(el);
      el.animate([{ translate: `0 ${was - now}px` }, { translate: '0 0' }], {
        pseudoElement: '::before',
        duration: Number.parseFloat(css.getPropertyValue('--dur-spatial')) || 0,
        easing: css.getPropertyValue('--ease-spatial').trim() || 'ease-out',
      });
    }, CALM_MS);
    return () => window.clearTimeout(id);
  }, [about, ready, on]);
  return ref;
}

/** Si queda lista por arriba o por abajo, su borde se desvanece: ninguna fila parece cortada. Otra búsqueda empieza arriba. */
function useEdges(about: string): [ref: (el: HTMLElement | null) => void, attrs: Record<string, string | undefined>] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [edges, setEdges] = useState({ above: false, below: false });
  useLayoutEffect(() => {
    if (el !== null) el.scrollTop = 0;
  }, [el, about]);
  useEffect(() => {
    if (el === null) return;
    const look = () => {
      const above = el.scrollTop > 2;
      const below = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
      setEdges((was) => (was.above === above && was.below === below ? was : { above, below }));
    };
    look();
    el.addEventListener('scroll', look, { passive: true });
    const sizes = new ResizeObserver(look);
    sizes.observe(el);
    for (const child of el.children) sizes.observe(child);
    return () => {
      el.removeEventListener('scroll', look);
      sizes.disconnect();
    };
  }, [el]);
  return [setEl, { 'data-above': edges.above ? '' : undefined, 'data-below': edges.below ? '' : undefined }];
}
