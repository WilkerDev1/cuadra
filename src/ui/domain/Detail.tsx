// La ficha: lo mismo, en el mismo orden, para un movimiento, una persona, una factura o una deuda. Qué es y su número,
// la cifra, cuándo, qué se puede hacer, la foto, los datos, lo relacionado y el historial. Va dentro de una ruta `sheet`.
import { useId, type ReactNode } from 'react';
import { ChevronRight, Ellipsis, type LucideIcon } from 'lucide-react';
import { useT } from '../../i18n';
import { cx } from '../lib';
import { Disclosure } from '../primitives/Disclosure';
import { Menu, type MenuItem } from '../primitives/Overlay';

export interface DetailAction {
  id: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  loading?: boolean;
}

export interface DetailProps {
  /** El distintivo del tipo: `KindBadge iconOnly`, `SpaceMark`, un icono de cuenta. */
  badge?: ReactNode;
  /** La cara de quien es o de lo que es: `PersonMark size="lg"`, `CategoryMark size="lg"`, `KindBadge size="mark"`. Con ella el nombre va arriba, a su lado, y la cifra debajo. */
  face?: ReactNode;
  /** «Factura», «Persona». Con `face` va bajo el nombre; si no hay nada que añadir, no se pasa. */
  kind?: ReactNode;
  /** «n.º 1284», «B0100000043». */
  code?: ReactNode;
  /** El nombre propio: el concepto, la persona. */
  title: ReactNode;
  /** `<AmountText size="l">`. */
  amount?: ReactNode;
  /** `<Stamp>`: anulado, pagado. */
  stamp?: ReactNode;
  /** Bajo la cifra: la fecha, cuánto debe, «anotado el 3 dic». */
  meta?: ReactNode;
  /** Dos o tres, de más a menos usada. Con `more`, dos. */
  actions?: readonly DetailAction[];
  /** Tras ⋯: Duplicar, Anular. */
  more?: readonly MenuItem[];
  /** Foto del recibo, barra de lo pagado. */
  media?: ReactNode;
  /** `DetailData`, `Related`, `DetailHistory`, en ese orden. */
  children?: ReactNode;
}

export function Detail({ badge, face, kind, code, title, amount, stamp, meta, actions = [], more = [], media, children }: DetailProps) {
  const t = useT();
  const titleId = useId();
  return (
    <article className="ui-detail" aria-labelledby={titleId}>
      <header className="ui-detail__head" data-face={face !== undefined || undefined}>
        {face}
        {kind === undefined ? null : (
          <p className="ui-detail__kind">
            {badge}
            <span>{kind}</span>
            {code === undefined ? null : <span className="ui-detail__code num">{code}</span>}
          </p>
        )}
        {amount === undefined ? null : (
          <div className="ui-detail__amount">
            {amount}
            {stamp}
          </div>
        )}
        <h2 id={titleId} className={cx('ui-detail__title', amount === undefined && 'ui-detail__title--lead')}>
          {title}
        </h2>
        {amount === undefined ? stamp : null}
        {meta === undefined ? null : <div className="ui-detail__meta">{meta}</div>}
      </header>
      {actions.length + more.length === 0 ? null : (
        <div className="ui-detail__actions">
          {actions.map((a) => (
            <button key={a.id} type="button" className="ui-btn ui-btn--secondary" aria-busy={a.loading === true || undefined} disabled={a.loading === true} onClick={a.onSelect}>
              <a.icon aria-hidden="true" className="ui-btn__icon" />
              <span className="ui-btn__label">{a.label}</span>
            </button>
          ))}
          {more.length === 0 ? null : (
            <Menu
              label={t('ui.detail.more')}
              items={more}
              trigger={(props) => (
                <button type="button" className="ui-btn ui-btn--secondary ui-btn--square" aria-label={t('ui.detail.more')} {...props}>
                  <Ellipsis aria-hidden="true" className="ui-btn__icon" />
                </button>
              )}
            />
          )}
        </div>
      )}
      {media === undefined ? null : <div className="ui-detail__media">{media}</div>}
      {children}
    </article>
  );
}

export interface DetailRow {
  id: string;
  label: ReactNode;
  /** El dato. Vacío no se enseña: no pases la fila. */
  value: ReactNode;
  /** A dónde lleva: la cuenta, la persona, la categoría filtrada (`#/e/…`, de `hrefOf`). */
  href?: string;
  /** Largo de leer (una nota): con `columns`, la fila entera. */
  wide?: boolean;
}

/**
 * Los datos: etiqueta y valor. Lo que lleva a algún sitio es un enlace en toda la fila. `columns`: de dos en dos, cada uno en
 * su casilla, para una ficha con muchos.
 */
export function DetailData({ rows, label, columns = false }: { rows: readonly DetailRow[]; label?: string; columns?: boolean }) {
  const t = useT();
  if (rows.length === 0) return null;
  return (
    <dl className="ui-detail__data" aria-label={label ?? t('ui.detail.data')} data-editables="" data-columns={columns || undefined}>
      {rows.map((r) => (
        <div key={r.id} className={cx('ui-detail__row', r.href !== undefined && 'ui-detail__row--link')} data-wide={r.wide === true || undefined}>
          <dt>{r.label}</dt>
          <dd>
            {r.href === undefined ? (
              r.value
            ) : (
              <a href={r.href}>
                {r.value}
                <ChevronRight aria-hidden="true" />
              </a>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Un grupo con título dentro de la ficha. */
export function DetailSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className="ui-detail__section" aria-labelledby={id}>
      <div className="ui-detail__sectionhead">
        <h3 id={id}>{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Al final y plegado. Su contenido no se pide hasta que se abre. */
export function DetailHistory({ count, aside, children }: { count?: number; /** En lugar de cuántos cambios: el número con que quedó anotado. */ aside?: string; children: ReactNode }) {
  const t = useT();
  return (
    <Disclosure label={t('ui.detail.history')} {...(aside !== undefined ? { aside } : count === undefined ? {} : { aside: t('ui.detail.changes', { n: count }) })}>
      {children}
    </Disclosure>
  );
}
