// Las tres direcciones del marco del teléfono, sobre las pantallas y los datos de verdad. Muestra: solo en desarrollo.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronsUpDown, HandCoins, LayoutGrid, Plus, ReceiptText, Search, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router';
import { useT } from '../../../i18n';
import { IconButton, List, ListItem, setNavDirection, Sheet, SpaceMark, useScrollingDown } from '../../../ui';
import { attentionBadges } from '../../data/attention';
import { useAttention, useSpaceProfile, useWorkspace, useWorkspaces } from '../../data/hooks';
import { queryDefs } from '../../data/queryDefs';
import { useCuadraQuery } from '../../data/useCuadraQuery';
import { useBottomBar, useQuickActions } from '../../registry/hooks';
import { hrefOf, resolveTo } from '../../registry/links';
import { useGo } from '../../registry/navigation';
import type { Destination } from '../../registry/select';
import type { DestinationId, NavEntry } from '../../registry/types';
import { useUiStore } from '../../state/uiStore';
import { pickDefaultAction } from '../anotar';
import { buildMoreGroups } from '../more';
import { NavBar } from '../NavBar';
import { NavBadge, NavItem } from '../NavItem';
import { WorkspaceSwitcher } from '../WorkspaceSwitcher';
import type { Marco } from './marco';
import './marco.css';

export interface MarcoProps {
  marco: Marco;
  wsId: string;
  active: DestinationId | 'more' | null;
  destination: Destination | undefined;
  tabs: readonly NavEntry[];
  section: NavEntry | null;
  current: NavEntry | null;
  canRecord: boolean;
  actions: (slot: HTMLElement | null) => void;
}

/** Lo que se crea en cada pantalla: una cosa, con su nombre corto. En la entrega saldrá de `PageHeader create`. */
function useOwn(section: NavEntry | null): { label: string; icon: LucideIcon; to: string } | null {
  const home = useSpaceProfile().templateId === 'personal';
  switch (section?.id) {
    case 'people':
    case 'debts':
      return home ? { label: 'Prestar', icon: HandCoins, to: 'deudas/nueva?lado=owed' } : { label: 'Fiar', icon: HandCoins, to: 'personas/fiar' };
    case 'invoices':
      return { label: 'Factura', icon: ReceiptText, to: 'facturas/nueva' };
    case 'sans':
      return { label: 'San', icon: section.icon, to: 'personas/sanes/nuevo' };
    case 'agenda':
    case 'fixed':
      return { label: 'Fijo', icon: section.id === 'fixed' ? section.icon : Plus, to: 'por-venir/fijos/nuevo' };
    case 'goals':
      return { label: 'Apartado', icon: section.icon, to: 'por-venir/apartados/nuevo' };
    case 'accounts':
      return { label: 'Cuenta', icon: section.icon, to: 'cuentas/nueva' };
    default:
      return null;
  }
}

function useAnotar(wsId: string): (() => void) | null {
  const go = useGo();
  const actions = useQuickActions(wsId);
  const { data } = useCuadraQuery(queryDefs.captureDefaults(wsId));
  const main = pickDefaultAction(actions, data?.kind);
  return main === undefined ? null : () => go(resolveTo('workspace', main.to, wsId));
}

/** `data-down` en el marco: bajando se recoge, subiendo vuelve. */
function useFold() {
  const down = useScrollingDown(true);
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    at.current?.closest('.shell')?.toggleAttribute('data-down', down);
  }, [down]);
  return at;
}

function Seek() {
  const t = useT();
  const open = useUiStore((s) => s.openOverlay);
  return <IconButton label={t('common.nav.search')} icon={Search} onClick={() => open('palette')} />;
}

/** El resto del libro: lo que hoy vive en «Más». */
function Rest({ wsId, done }: { wsId: string; done: () => void }) {
  const t = useT();
  const go = useGo();
  const { overflow } = useBottomBar(wsId);
  const { data: badges } = useAttention(attentionBadges, wsId);
  return buildMoreGroups(overflow).map(({ id, labelKey, items }) => (
    <section key={id} className="more__group">
      {labelKey === null ? null : <h2 className="t-title-sm">{t(labelKey)}</h2>}
      <List>
        {items.map((item) => {
          const to = resolveTo(item.scope, item.to, wsId);
          return <ListItem key={item.id} icon={item.icon} title={t(item.labelKey)} trailing={labelKey === null ? <NavBadge n={(badges as Record<string, number> | undefined)?.[item.id] ?? 0} /> : undefined} chevron href={hrefOf(to)} onOpen={() => { done(); go(to); }} />;
        })}
      </List>
    </section>
  ));
}

function Own({ section, wsId, className, plus = false }: { section: NavEntry | null; wsId: string; className: string; plus?: boolean }) {
  const go = useGo();
  const own = useOwn(section);
  if (own === null) return null;
  const { icon, label, to } = own;
  // Un nombre lleva un más («+ Factura»); un verbo, su icono («Fiar»).
  const Icon = plus && icon !== HandCoins ? Plus : icon;
  return (
    <button type="button" className={`${className} ui-state`} data-own onClick={() => go(resolveTo('workspace', to, wsId))}>
      <Icon aria-hidden />
      <span>{label}</span>
    </button>
  );
}

function TabLinks({ destination, tabs, current, wsId }: Pick<MarcoProps, 'tabs' | 'current' | 'wsId'> & { destination: Destination }) {
  const t = useT();
  const at = tabs.findIndex((s) => s === current);
  return tabs.map((s, i) => (
    <li key={s.id}>
      <Link to={resolveTo('workspace', s.to, wsId)} aria-current={s === current ? 'page' : undefined} viewTransition onClick={() => setNavDirection(i < at ? 'back' : 'forward', 'x')} data-destination={destination.id}>
        {t(s.tabKey ?? s.labelKey)}
      </Link>
    </li>
  ));
}

// ── Arriba ──────────────────────────────────────────────────────────────────────────────

/**
 * La fila de la lista de cada pantalla: donde ya hay una (buscar), esa; donde no, una nueva sobre la primera lista. En la
 * entrega la pone el marco; aquí se busca en la página para enseñarla sin tocar las pantallas.
 */
function useListBar(key: string, make: boolean): HTMLElement | null {
  const [bar, setBar] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let mine: HTMLElement | null = null;
    const look = () => {
      const main = document.querySelector('.shell-main');
      const seek = main?.querySelector<HTMLInputElement>('.ppl-bar--find .ppl-search input, .ppl-bar--find input[type="search"]');
      if (seek != null && seek.placeholder !== 'Buscar') seek.placeholder = 'Buscar';
      if (!make || main == null) return;
      const own = main.querySelector<HTMLElement>('.ppl-bar--find');
      if (own !== null) return setBar(own);
      if (mine?.isConnected === true) return;
      const list = main.querySelector('.ui-list, .ui-pieces');
      if (list === null || main.querySelector('.ui-empty--start') !== null) return;
      const head = list.closest('section') ?? list;
      mine = document.createElement('div');
      mine.className = 'mm-listbar';
      head.before(mine);
      setBar(mine);
    };
    look();
    const seen = new MutationObserver(look);
    seen.observe(document.querySelector('.shell-main') ?? document.body, { childList: true, subtree: true });
    return () => {
      seen.disconnect();
      mine?.remove();
      setBar(null);
    };
  }, [key, make]);
  return bar;
}

export function MarcoTop(p: MarcoProps) {
  const at = useFold();
  const bar = useListBar(`${p.wsId}/${p.section?.id ?? ''}`, p.marco === 'b' && p.section?.id !== 'agenda');
  const Top = p.marco === 'a' ? TopA : p.marco === 'b' ? TopB : TopC;
  return (
    <>
      <span ref={at} hidden />
      <div className="mm-cap" aria-hidden />
      <Top {...p} />
      {bar === null ? null : createPortal(<Own section={p.section} wsId={p.wsId} className="mm-own mm-own--row" plus />, bar)}
    </>
  );
}

/** A. El libro en un renglón fino y, debajo, el título en grande. Tocarlo abre sus pantallas hermanas y el resto. */
function TopA({ wsId, destination, tabs, section, current, actions }: MarcoProps) {
  const t = useT();
  const go = useGo();
  const [open, setOpen] = useState(false);
  const name = section === null ? null : t(current?.labelKey ?? section.labelKey);
  const book = useWorkspace(wsId).data;
  // En Inicio el título es el propio libro: una sola fila.
  const home = section?.id === 'home';
  return (
    <header className="topbar mm-top mm-top--a" data-home={home ? '' : undefined}>
      <div className="mm-book">
        {home ? (
          <button type="button" className="mm-door ui-state" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            <SpaceMark id={wsId} name={book?.name ?? ''} color={book?.color ?? null} size="2.25rem" />
            <span className="mm-door__name">{book?.name}</span>
            <ChevronDown aria-hidden />
          </button>
        ) : (
          <WorkspaceSwitcher presentation="sheet" wsId={wsId} />
        )}
        <div ref={actions} className="topbar__actions" />
        <Seek />
      </div>
      {name === null || home ? null : (
        <div className="mm-title">
          <button type="button" className="mm-title__name ui-state" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            <span>{name}</span>
            <ChevronDown aria-hidden />
          </button>
          <Own section={section} wsId={wsId} className="mm-own" plus />
        </div>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title={home ? (book?.name ?? '') : destination === undefined ? '' : t(destination.labelKey)} variant="bottom" height="tall">
        <div className="more mm-map">
          {tabs.length === 0 ? null : (
            <List>
              {tabs.map((s) => (
                <ListItem key={s.id} icon={s.icon} title={t(s.labelKey)} selected={s === current} href={hrefOf(resolveTo('workspace', s.to, wsId))} onOpen={() => { setOpen(false); go(resolveTo('workspace', s.to, wsId)); }} />
              ))}
            </List>
          )}
          <Rest wsId={wsId} done={() => setOpen(false)} />
          {home ? <Spaces wsId={wsId} leave={(to) => { setOpen(false); go(to); }} /> : null}
        </div>
      </Sheet>
    </header>
  );
}

function Spaces({ wsId, leave }: { wsId: string; leave: (to: string) => void }) {
  const t = useT();
  const others = (useWorkspaces().data ?? []).filter((w) => w.id !== wsId);
  return (
    <section className="more__group">
      <h2 className="t-title-sm">Otros espacios</h2>
      <List>
        {others.slice(0, 4).map((w) => (
          <ListItem key={w.id} lead={<SpaceMark id={w.id} name={w.name} color={w.color} />} title={w.name} href={hrefOf(`/e/${w.id}`)} onOpen={() => leave(`/e/${w.id}`)} />
        ))}
        <ListItem icon={LayoutGrid} title={t('common.switcher.all')} href={hrefOf('/')} onOpen={() => leave('/')} />
        <ListItem icon={Plus} title={t('common.switcher.new')} href={hrefOf('/bienvenida')} onOpen={() => leave('/bienvenida')} />
      </List>
    </section>
  );
}

/** B. El nombre del libro es la puerta de todo lo que no está en la barra; las pestañas, todas a la vista. */
function TopB({ wsId, destination, tabs, section, current, actions }: MarcoProps) {
  const t = useT();
  const go = useGo();
  const [open, setOpen] = useState(false);
  const book = useWorkspace(wsId).data;
  const { overflow } = useBottomBar(wsId);
  const { data: badges } = useAttention(attentionBadges, wsId);
  const leave = (to: string) => { setOpen(false); go(to); };
  return (
    <header className="topbar mm-top mm-top--b">
      <div className="mm-book">
        <button type="button" className="mm-door ui-state" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <span className="mm-door__mark">
            <SpaceMark id={wsId} name={book?.name ?? ''} color={book?.color ?? null} size="2.25rem" />
            <NavBadge n={overflow.reduce((n, d) => n + (badges?.[d.id] ?? 0), 0)} />
          </span>
          <span className="mm-door__name">{book?.name}</span>
          <ChevronDown aria-hidden />
        </button>
        <div ref={actions} className="topbar__actions" />
        <Seek />
      </div>
      {destination === undefined || section === null ? null : tabs.length === 0 ? (
        destination.id === 'home' ? null : <p className="mm-tabs mm-tabs--one">{t(section.labelKey)}</p>
      ) : (
        <nav className="mm-tabs" aria-label={t('common.nav.sections', { name: t(destination.labelKey) })} data-n={tabs.length}>
          <ul>
            <TabLinks destination={destination} tabs={tabs} current={current} wsId={wsId} />
          </ul>
        </nav>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title={book?.name ?? ''} variant="bottom" height="tall">
        <div className="more mm-map">
          <Rest wsId={wsId} done={() => setOpen(false)} />
          <Spaces wsId={wsId} leave={leave} />
        </div>
      </Sheet>
    </header>
  );
}

/** C. Arriba solo dónde estás; el libro está abajo, en el renglón donde se escribe. */
function TopC({ wsId, destination, tabs, section, current, actions }: MarcoProps) {
  const t = useT();
  const nav = useRef<HTMLElement>(null);
  const [room, setRoom] = useState(tabs.length);
  const go = useGo();
  const [open, setOpen] = useState(false);
  // Cada pestaña, entera o ninguna: las que no caben se dicen con palabras.
  useLayoutEffect(() => {
    const box = nav.current;
    if (box === null) return;
    const fit = () => {
      const wide = [...box.querySelectorAll<HTMLElement>('.mm-ghost > li')].map((li) => li.offsetWidth);
      const more = box.querySelector<HTMLElement>('.mm-ghost > [data-more]')?.offsetWidth ?? 0;
      const own = wide.slice(0, -1);
      const sum = (list: number[]) => list.reduce((n, w) => n + w, 0);
      const free = box.clientWidth;
      if (sum(own) <= free) return setRoom(own.length);
      const at = tabs.findIndex((s) => s === current);
      let n = own.length - 1;
      while (n > 1 && sum(shownOf(own, n, at)) + more > free) n -= 1;
      setRoom(n);
    };
    const seen = new ResizeObserver(fit);
    seen.observe(box);
    void document.fonts.ready.then(fit);
    fit();
    return () => seen.disconnect();
  }, [tabs, current]);
  const at = tabs.findIndex((s) => s === current);
  const shown = shownOf(tabs, room, at);
  return (
    <header className="topbar mm-top mm-top--c">
      {destination === undefined || section === null ? <span className="mm-where" /> : tabs.length === 0 ? (
        <p className="mm-where">{t(section.labelKey)}</p>
      ) : (
        <nav ref={nav} className="mm-big" aria-label={t('common.nav.sections', { name: t(destination.labelKey) })}>
          <ul>
            <TabLinks destination={destination} tabs={shown} current={current} wsId={wsId} />
          </ul>
          {shown.length === tabs.length ? null : (
            <button type="button" className="mm-rest ui-state" aria-haspopup="dialog" onClick={() => setOpen(true)}>
              {tabs.length - shown.length} más
            </button>
          )}
          <ul className="mm-ghost" aria-hidden inert>
            {tabs.map((s) => <li key={s.id}><a>{t(s.tabKey ?? s.labelKey)}</a></li>)}
            <li data-more><span className="mm-rest">9 más</span></li>
          </ul>
        </nav>
      )}
      <div ref={actions} className="topbar__actions" />
      <Seek />
      <Sheet open={open} onClose={() => setOpen(false)} title={destination === undefined ? '' : t(destination.labelKey)} variant="bottom" height="auto">
        <List>
          {tabs.map((s) => (
            <ListItem key={s.id} icon={s.icon} title={t(s.labelKey)} selected={s === current} href={hrefOf(resolveTo('workspace', s.to, wsId))} onOpen={() => { setOpen(false); go(resolveTo('workspace', s.to, wsId)); }} />
          ))}
        </List>
      </Sheet>
    </header>
  );
}

/** Las `n` primeras; si la actual no está entre ellas, ocupa el sitio de la última. */
function shownOf<T>(all: readonly T[], n: number, at: number): T[] {
  return at < n ? all.slice(0, n) : [...all.slice(0, Math.max(0, n - 1)), all[at]!];
}

// ── Abajo ───────────────────────────────────────────────────────────────────────────────

export function MarcoBottom(p: MarcoProps) {
  return p.marco === 'a' ? <DockA {...p} /> : p.marco === 'b' ? <BarB {...p} /> : <LineC {...p} />;
}

function Four({ wsId, active, children }: { wsId: string; active: MarcoProps['active']; children?: ReactNode }) {
  const { tabs } = useBottomBar(wsId);
  const { data: badges } = useAttention(attentionBadges, wsId);
  const at = tabs.findIndex((d) => d.id === active);
  const items = tabs.slice(0, 4).map((d, i) => <NavItem key={d.id} destination={d} wsId={wsId} active={d.id === active} backwards={i < at} axis="x" waiting={badges?.[d.id]} />);
  return children === undefined ? <ul>{items}</ul> : <ul>{items.slice(0, 2)}{children}{items.slice(2)}</ul>;
}

/** A. La pastilla con cuatro destinos y «Anotar» al lado. Al bajar queda el sitio donde estás y el botón. */
function DockA({ wsId, active, destination, canRecord }: MarcoProps) {
  const t = useT();
  const anotar = useAnotar(wsId);
  const Icon = destination?.icon;
  const top = () => window.scrollTo({ top: 0 });
  return (
    <div className="mm-dock" data-alone={!canRecord || anotar === null ? '' : undefined}>
      <nav className="mm-pill" aria-label={t('common.nav.primary')}>
        <Four wsId={wsId} active={active} />
      </nav>
      {destination === undefined || Icon === undefined ? null : (
        <button type="button" className="mm-chip ui-state" onClick={top}>
          <Icon aria-hidden />
          <span>{t(destination.labelKey)}</span>
        </button>
      )}
      {canRecord && anotar !== null ? (
        <button type="button" className="mm-lime mm-lime--a" onClick={anotar}>
          <Plus aria-hidden />
          <span>{t('common.fab.label')}</span>
        </button>
      ) : null}
    </div>
  );
}

/** B. «Anotar» en el centro de la barra, con dos destinos a cada lado. */
function BarB({ wsId, active, canRecord }: MarcoProps) {
  const t = useT();
  const anotar = useAnotar(wsId);
  return (
    <nav className="navbar mm-bar" aria-label={t('common.nav.primary')}>
      <Four wsId={wsId} active={active}>
        <li className="mm-bar__mid">
          <button type="button" className="navitem" onClick={() => anotar?.()} disabled={!canRecord || anotar === null}>
            <span className="mm-lime mm-lime--b">
              <Plus aria-hidden />
            </span>
            <span className="navitem__label">{t('common.fab.label')}</span>
          </button>
        </li>
      </Four>
    </nav>
  );
}

/** C. El renglón en blanco: dice en qué libro se va a escribir. Al lado, lo que se crea en esta pantalla. */
function LineC({ wsId, active, section, canRecord }: MarcoProps) {
  const anotar = useAnotar(wsId);
  const name = useWorkspace(wsId).data?.name;
  return (
    <div className="mm-desk">
      <div className="mm-line">
        <WorkspaceSwitcher presentation="sheet" wsId={wsId} />
        {canRecord && anotar !== null ? (
          <button type="button" className="mm-paper" onClick={anotar}>
            <span className="mm-paper__say">
              <b>Anotar</b> en <span>{name}</span>
            </span>
            <span className="mm-lime mm-lime--c">
              <Plus aria-hidden />
            </span>
          </button>
        ) : (
          <span className="mm-paper mm-paper--still">
            <span className="mm-paper__say">{name}</span>
            <ChevronsUpDown aria-hidden />
          </span>
        )}
        <Own section={section} wsId={wsId} className="mm-beside" />
      </div>
      <NavBar wsId={wsId} active={active} />
    </div>
  );
}
