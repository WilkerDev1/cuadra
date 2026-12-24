import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChevronDown, ChevronRight, Ellipsis, type LucideIcon } from 'lucide-react';
import { useT } from '../../i18n';
import { cx, prefersReducedMotion } from '../lib';
import { morphFrom } from '../motion';
import { RowMark, type RowMarkState } from './RowMark';

export interface RowAction {
  id: string;
  label: string;
  icon?: LucideIcon;
  /** `danger` para Anular. */
  tone?: 'default' | 'danger';
  onSelect: () => void;
}

export interface ListItemProps {
  /** Una línea con elipsis (el monto nunca se trunca). */
  title: ReactNode;
  /** Segunda línea, datos separados por «·». */
  meta?: ReactNode;
  /** Bajo lo anterior y sin cortar: qué cambió, un motivo. Con sitio, en su propia columna. No va con `stacked`. */
  extra?: ReactNode;
  /** A la derecha: `AmountText`, un valor, un contador. */
  trailing?: ReactNode;
  /** Bajo lo anterior: saldo corrido, fecha. */
  trailingMeta?: ReactNode;
  icon?: LucideIcon;
  /** En lugar del icono: logotipo, casilla, distintivo del tipo. */
  lead?: ReactNode;
  /** Control propio a la derecha (`Switch`, `Menu`, `IconButton`), fuera de la zona que abre la fila. */
  control?: ReactNode;
  /** Si la fila es estrecha, `control` va bajo la cifra, en su misma columna: el nombre se queda con el resto del ancho. */
  stacked?: boolean;
  /** El título y la segunda línea corren enteros por debajo de la cifra, que va arriba a la derecha: nada se corta ni en 360 px. */
  flow?: boolean;
  /** Flecha: abrir lleva a otra pantalla (listas de ajustes, no movimientos). */
  chevron?: boolean;
  /** Al tocarla despliega otras filas debajo: `true` si ya están. */
  expanded?: boolean;
  /** Tachado y con la palabra «Anulado». Si pasa a anulado delante de ti, el tachado se traza. */
  voided?: boolean;
  /** Inactivo o archivado. */
  muted?: boolean;
  /** El título y la segunda línea caben en dos renglones: nombres de persona. Con `control` al lado, siempre: queda poco sitio. */
  wrap?: boolean;
  /** Se puede marcar: `selection.mark(id)` de `useSelection`, con `rowId`. */
  mark?: RowMarkState;
  /** `id` de la fila para la selección y el teclado de la lista (`data-row`). */
  rowId?: string;
  /** Abierto en el panel. */
  selected?: boolean;
  /** Tocar la fila. */
  onOpen?: () => void;
  /** La fila es un enlace (`#/e/…`): se puede abrir en otra pestaña. Con `onOpen`, el clic normal lo atiende `onOpen`. */
  href?: string;
  /** Al deslizar a la izquierda y también con el botón ⋯. */
  actions?: readonly RowAction[];
  /** Nombre corto para «Más acciones de …» (por defecto el título si es texto). */
  name?: string;
  /** Sitio en el grupo cuando la lista está virtualizada y el CSS no puede saberlo. */
  place?: 'first' | 'middle' | 'last' | 'only';
  className?: string;
}

/** Hacia arriba, lo primero que decide qué es lo de dentro: un papel o una lista. */
const OWNER = '[role], ul, ol, li';

/**
 * Una fila o un grupo se anuncian como elemento de lista solo si lo que los contiene es una lista y nadie lo ha dicho ya.
 * Se mira dónde quedaron: dentro de `LongList` o de una envoltura con `role="listitem"` ya está dicho, y suelta en una hoja
 * no hay lista de la que formar parte.
 */
function useListItem(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    if (el.parentElement?.closest(OWNER)?.matches('[role="list"], ul:not([role]), ol:not([role])') === true) el.setAttribute('role', 'listitem');
    else el.removeAttribute('role');
  });
}

/**
 * Con una cifra al lado, el nombre se lee entero: si una palabra suya no cabe, o se quedaría en «…», la fila se marca
 * `data-tight` y el CSS le da al nombre el renglón entero y baja la cifra con su botón. Depende del texto y de la cifra, que
 * un ancho fijo no sabe. Con un botón debajo (`why`), tampoco se corta la segunda línea: suele ser el motivo por el que se toca.
 */
function useWholeName(ref: RefObject<HTMLElement | null>, on: boolean, why: boolean) {
  const measure = () => {
    const row = ref.current;
    if (row === null) return;
    row.removeAttribute('data-tight');
    if (!on) return;
    const names = row.querySelectorAll(`.ui-row__title.ui-row__two, .ui-row__title .ui-row__two${why ? ', .ui-row__meta.ui-row__two' : ''}`);
    if (Array.from(names).some((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1)) row.setAttribute('data-tight', '');
  };
  const last = useRef(measure);
  useLayoutEffect(() => {
    last.current = measure;
    measure();
  });
  // Al girar el teléfono o abrir el panel cambia el ancho sin que la fila se vuelva a pintar.
  useEffect(() => {
    const row = ref.current;
    if (!on || row === null || typeof ResizeObserver === 'undefined') return;
    let width = row.clientWidth;
    const watch = new ResizeObserver(() => {
      if (row.clientWidth === width) return;
      width = row.clientWidth;
      last.current();
    });
    watch.observe(row);
    void document.fonts?.ready.then(() => last.current());
    return () => watch.disconnect();
  }, [ref, on]);
}

/** Fila de lista: datos a la izquierda, cifra a la derecha. Vive dentro de `List`, que la anuncia como su elemento. */
export function ListItem({ title, meta, extra, trailing, trailingMeta, icon: Icon, lead, control, stacked = false, flow = false, chevron, expanded, voided, muted, wrap, mark, rowId, selected, onOpen, href, actions, name, place, className }: ListItemProps) {
  const two = wrap ?? control !== undefined;
  const t = useT();
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const [revealed, setRevealed] = useState(false);
  useListItem(scroller);
  const beside = !flow && two && trailing !== undefined && extra === undefined;
  useWholeName(scroller, beside, stacked && control !== undefined);
  const hasActions = actions !== undefined && actions.length > 0;
  const label = name ?? (typeof title === 'string' ? title : '');

  const wasVoided = useRef(voided);
  const justVoided = voided === true && wasVoided.current !== true;

  useEffect(() => {
    const el = scroller.current;
    if (el === null || !hasActions) return;
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const w = panel.current?.offsetWidth ?? 0;
        setRevealed(w > 0 && Math.abs(el.scrollLeft) > w / 2);
      });
    };
    el.addEventListener('scroll', sync, { passive: true });
    return () => {
      el.removeEventListener('scroll', sync);
      cancelAnimationFrame(frame);
    };
  }, [hasActions]);

  const toggle = () => {
    const el = scroller.current;
    if (el === null) return;
    el.scrollTo({ left: revealed ? 0 : el.scrollWidth, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    setRevealed(!revealed);
    if (!revealed) requestAnimationFrame(() => panel.current?.querySelector('button')?.focus());
  };

  const trail =
    trailing === undefined && trailingMeta === undefined ? null : (
      <span className="ui-row__trail" id={flow ? `${id}-c` : undefined}>
        {trailing}
        {trailingMeta === undefined ? null : <span className="ui-row__trail-meta num">{trailingMeta}</span>}
      </span>
    );
  const fit = flow ? undefined : two ? 'ui-row__two' : 'truncate';
  const content = (
    <>
      {lead === undefined ? null : <span className="ui-row__lead">{lead}</span>}
      {Icon === undefined ? null : <Icon aria-hidden="true" className="ui-row__icon" />}
      <span className="ui-row__text">
        {flow ? trail : null}
        <span className={cx('ui-row__title', fit)} id={flow ? `${id}-a` : undefined}>
          {voided === true ? <span className={cx('ui-strike', justVoided && 'ui-strike--draw')}>{title}</span> : title}
          {voided === true ? <span className="ui-row__void">{t('ui.kind.voided')}</span> : null}
        </span>
        {meta === undefined ? null : <span className={cx('ui-row__meta', fit)} id={flow ? `${id}-b` : undefined}>{meta}</span>}
      </span>
      {extra === undefined ? null : <span className="ui-row__extra">{extra}</span>}
      {flow ? null : trail}
      {chevron === true ? <ChevronRight aria-hidden="true" className="ui-row__go" /> : null}
      {expanded === undefined ? null : <ChevronDown aria-hidden="true" className="ui-row__go ui-row__go--down" />}
    </>
  );

  return (
    <div
      ref={scroller}
      className={cx('ui-row-swipe', hasActions && 'ui-row-swipe--actions', stacked && 'ui-row-swipe--stacked', flow && 'ui-row-swipe--flow', beside && 'ui-row-swipe--fit', className)}
      data-voided={voided === true || undefined}
      data-muted={muted === true || undefined}
      data-selected={selected === true || mark?.checked === true || undefined}
      data-row={rowId}
      data-picking={mark?.picking === true || undefined}
      data-markable={mark === undefined ? undefined : ''}
      data-place={place}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !revealed) return;
        e.stopPropagation();
        scroller.current?.scrollTo({ left: 0 });
        setRevealed(false);
        moreBtn.current?.focus();
      }}
    >
      <div
        className="ui-row"
        onFocus={(e) => {
          if (revealed && e.target.matches(':focus-visible') && !panel.current?.contains(e.target)) {
            scroller.current?.scrollTo({ left: 0 });
            setRevealed(false);
          }
        }}
      >
        {mark === undefined ? null : <RowMark {...mark} name={label} />}
        {href !== undefined ? (
          <a
            className="ui-row__main"
            href={href}
            aria-current={selected === true ? 'page' : undefined}
            // La cifra va delante para que el texto la rodee: se lee en su orden, qué fue y cuánto.
            aria-labelledby={flow ? `${id}-a ${id}-b ${id}-c` : undefined}
            onClick={(e) => {
              if (onOpen === undefined || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              if (chevron !== true) morphFrom(scroller.current);
              onOpen();
            }}
          >
            {content}
          </a>
        ) : onOpen === undefined ? (
          <div className="ui-row__main">{content}</div>
        ) : (
          <button
            type="button"
            className="ui-row__main"
            aria-expanded={expanded}
            onClick={() => {
              if (chevron !== true && expanded === undefined) morphFrom(scroller.current);
              onOpen();
            }}
          >
            {content}
          </button>
        )}
        {control === undefined ? null : <div className="ui-row__control">{control}</div>}
        {hasActions ? (
          <button
            ref={moreBtn}
            type="button"
            className="ui-row__more ui-iconbtn ui-iconbtn--ghost"
            aria-label={t('ui.moreActions', { name: label })}
            aria-expanded={revealed}
            onClick={toggle}
          >
            <Ellipsis aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {hasActions ? (
        <div ref={panel} className="ui-row-swipe__panel" role="group" aria-label={t('ui.actions')}>
          {actions.map((a) => {
            const AIcon = a.icon;
            return (
              <button
                key={a.id}
                type="button"
                tabIndex={revealed ? 0 : -1}
                className={cx('ui-row-swipe__action', a.tone === 'danger' && 'ui-row-swipe__action--danger')}
                aria-label={`${a.label}: ${label}`}
                onClick={() => {
                  a.onSelect();
                  scroller.current?.scrollTo({ left: 0 });
                  setRevealed(false);
                }}
              >
                {AIcon === undefined ? null : <AIcon aria-hidden="true" />}
                <span aria-hidden="true">{a.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** @deprecated Usa `ListItem`. */
export const ListRow = ListItem;

export interface ListProps {
  children: ReactNode;
  /** Nombre accesible de la lista. */
  label?: string;
  /** `group`: un grupo de opciones dentro de un `listbox`. */
  role?: 'list' | 'group';
  className?: string;
}

/** Lista segmentada: cada hijo es una pieza separada 2 px, con las esquinas de fuera redondas. */
export function List({ children, label, role = 'list', className }: ListProps) {
  return (
    <div role={role} aria-label={label} className={cx('ui-list', className)}>
      {children}
    </div>
  );
}

/** @deprecated Usa `List`. */
export const LedgerList = List;

export interface ListGroupProps {
  /** «Martes 24 nov». */
  label: ReactNode;
  /** A la derecha: el neto del día. */
  total?: ReactNode;
  children: ReactNode;
}

/** Grupo con cabecera pegajosa (un día, un tipo). Dentro lleva sus filas; no necesita `List`. */
export function ListGroup({ label, total, children }: ListGroupProps) {
  const box = useRef<HTMLDivElement>(null);
  useListItem(box);
  return (
    <div ref={box} className="ui-listgroup">
      <div className="ui-listgroup__head">
        <span>{label}</span>
        {total === undefined ? null : <span className="ui-listgroup__total">{total}</span>}
      </div>
      <div role="list" className="ui-list">
        {children}
      </div>
    </div>
  );
}

/** @deprecated Usa `ListGroup`. */
export const LedgerDay = ListGroup;
