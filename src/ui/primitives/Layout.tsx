import { Fragment, createContext, createElement, useContext, useEffect, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CircleAlert, Info, type LucideIcon } from 'lucide-react';
import { useT } from '../../i18n';
import { cx } from '../lib';
import { ActionsInBar, useBarItems } from './barItems';
import { BarMenu } from './BarMenu';
import { PageCreateButton, type PageCreate } from './PageCreate';
import { LoadingIndicator } from './Progress';

type Space = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 8 | 10 | 12 | 16;
const space = (n: Space) => (n === 0 ? '0' : `var(--s-${n})`);

export interface StackProps extends HTMLAttributes<HTMLElement> {
  /** Separación en pasos de la escala (--s-N). */
  gap?: Space;
  direction?: 'column' | 'row';
  align?: CSSProperties['alignItems'];
  justify?: CSSProperties['justifyContent'];
  wrap?: boolean;
  as?: 'div' | 'section' | 'ul' | 'ol' | 'header' | 'footer' | 'nav' | 'form';
}

/** Pila flex con separación de la escala de tokens. */
export function Stack({ gap = 4, direction = 'column', align, justify, wrap, as = 'div', className, style, ...rest }: StackProps) {
  return createElement(as, {
    className: cx('ui-stack', className),
    style: {
      ...style,
      flexDirection: direction,
      gap: space(gap),
      alignItems: align,
      justifyContent: justify,
      flexWrap: wrap === true ? 'wrap' : undefined,
    },
    ...rest,
  });
}

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** `plain` sobre la página, `forest` pieza protagonista (una), `sunken` zona secundaria. Nunca Card dentro de Card. */
  variant?: 'plain' | 'forest' | 'sunken';
  as?: 'div' | 'section' | 'article';
}

/** Bloque de contenido que no es una lista ni un formulario. Sin borde ni sombra: separa el tono. */
export function Card({ variant = 'plain', as = 'div', className, ...rest }: CardProps) {
  return createElement(as, { className: cx('ui-card', `ui-card--${variant}`, className), ...rest });
}

export interface BannerProps {
  /** `info` neutro; `warn` conviene mirarlo; `error` algo falló y hay que hacer algo. */
  tone?: 'info' | 'warn' | 'error';
  title?: ReactNode;
  children?: ReactNode;
  /** Acción a la derecha (normalmente un Button). */
  action?: ReactNode;
  icon?: LucideIcon;
  className?: string;
}

/** Aviso en línea, persistente. Para errores que exigen acción (nunca un toast). */
export function Banner({ tone = 'info', title, children, action, icon, className }: BannerProps) {
  const Icon = icon ?? (tone === 'info' ? Info : CircleAlert);
  return (
    <div className={cx('ui-banner', `ui-banner--${tone}`, className)} role={tone === 'info' ? 'note' : 'alert'}>
      <Icon aria-hidden="true" className="ui-banner__icon" />
      <div className="ui-banner__body">
        {title === undefined ? null : <p className="ui-banner__title">{title}</p>}
        {children === undefined ? null : <div className="ui-banner__text">{children}</div>}
      </div>
      {action === undefined ? null : <div className="ui-banner__action">{action}</div>}
    </div>
  );
}

export interface SkeletonProps {
  /** Milisegundos antes de enseñar el indicador: lo que tarda menos no parpadea. */
  delay?: number;
  /** Lo que dice el lector de pantalla; por defecto «Cargando». En pantalla, el indicador solo. */
  label?: string;
  /** Filas que reservan el sitio del contenido. */
  rows?: number;
}

/** Espera de una lista o una pantalla: reserva el sitio y, pasados 300 ms, enseña el indicador. Sin brillos. */
export function Skeleton({ delay = 300, label, rows = 3 }: SkeletonProps) {
  const t = useT();
  const [show, setShow] = useState(delay === 0);
  useEffect(() => {
    if (delay === 0) return;
    const id = setTimeout(() => setShow(true), delay);
    return () => clearTimeout(id);
  }, [delay]);
  return (
    <div className="ui-skeleton" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="ui-skeleton__row" />
      ))}
      {show ? (
        <div className="ui-skeleton__spin">
          <LoadingIndicator label={label ?? t('ui.loading')} contained />
        </div>
      ) : null}
    </div>
  );
}

export interface PageHeaderProps {
  /** Nombre de la pantalla: el mismo del destino o de la sección. */
  title: ReactNode;
  /** El mismo nombre como menú: lo que se está viendo y lo que se puede ver en su lugar (las vistas guardadas). En el teléfono va en la fila del título, que la pinta el marco. */
  titleMenu?: ReactNode;
  /** Dato corto bajo el título («12 cuentas»). Nunca una explicación. */
  meta?: ReactNode;
  /** Lo que se crea aquí. En ancho flota abajo a la derecha o, con `at: 'title'`, va en la línea del título; en el teléfono, con su nombre corto al final de la fila del título. */
  create?: PageCreate;
  /** Botones a la derecha, dos como mucho; el resto a un `Menu`. En el teléfono van en la cabecera, solo con su icono; exportar y los menús ⋯ se juntan en uno. */
  actions?: ReactNode;
  /** Lo que cambia lo que se ve, no una acción: el mes, el alcance. En el teléfono se queda en la página. */
  tools?: ReactNode;
  /** A la izquierda del título: volver, cambiar de mes. */
  lead?: ReactNode;
  /** 2 cuando la pantalla ya tiene su `h1` y esto es un panel dentro de ella. */
  level?: 1 | 2;
  className?: string;
}

/**
 * Dónde pone el marco los botones de la pantalla: en la fila de las pestañas, que hacen de título, o, en el teléfono, en
 * la cabecera (`bar`), para que nada se interponga entre el título y lo que se vino a ver. Sin pestañas, `at` es `null` y
 * se quedan junto al título. `create` es el sitio de lo que se crea: la esquina de abajo a la derecha o, en el teléfono,
 * al final de la fila del título, siempre el mismo. `title` es el nombre que pinta el marco del teléfono, para quien lo
 * trae como menú (`titleMenu`).
 */
export const PageActionsSlot = createContext<{ at: HTMLElement | null; bar: boolean; create: HTMLElement | null; title: HTMLElement | null } | null>(null);

/** Cabecera de toda pantalla. Pone el único `h1`. */
export function PageHeader({ title, titleMenu, meta, create, actions, tools, lead, level = 1, className }: PageHeaderProps) {
  const Heading = level === 1 ? 'h1' : 'h2';
  const frame = useContext(PageActionsSlot);
  const slot = level === 1 ? frame : null;
  const bar = slot?.bar === true;
  const above = bar && titleMenu !== undefined ? slot.title : null;
  const items = useBarItems();
  const floats = slot !== null && create?.at !== 'title';
  // En el teléfono, una pantalla de dentro (un campo de Ajustes) lleva su propio título: ahí va también lo que crea.
  const own = create === undefined ? null : bar ? (slot.create === null ? <PageCreateButton create={create} at="bar" /> : null) : floats ? null : <PageCreateButton create={create} at="row" />;
  const row = [tools, bar ? null : actions, own].filter((part) => part != null);
  const beside = row.length === 0 ? null : <div className="ui-pagehead__actions">{row.map((part, i) => <Fragment key={i}>{part}</Fragment>)}</div>;
  return (
    <header className={cx('ui-pagehead', className)}>
      {lead}
      <Heading className="ui-pagehead__title" tabIndex={-1}>
        {above === null ? (titleMenu ?? title) : title}
        {meta === undefined ? null : <span className="ui-pagehead__meta">{meta}</span>}
      </Heading>
      {above === null ? null : createPortal(titleMenu, above)}
      {bar || slot === null || slot.at === null ? beside : createPortal(beside, slot.at)}
      {bar && slot.at !== null
        ? createPortal(
            <ActionsInBar value={items}>
              {actions}
              <BarMenu from={items} />
            </ActionsInBar>,
            slot.at,
          )
        : null}
      {(bar || floats) && slot != null && slot.create !== null && create !== undefined ? createPortal(<PageCreateButton create={create} at={bar ? 'bar' : 'float'} />, slot.create) : null}
    </header>
  );
}
