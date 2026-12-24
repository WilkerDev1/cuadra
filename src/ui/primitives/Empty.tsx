import { useId, type MouseEvent, type ReactNode } from 'react';
import { cx } from '../lib';
import { DoneMark } from '../domain/Marks';
import { TintMark, tintVars, type TintMarkProps } from './Tint';

export interface StartTile extends Omit<TintMarkProps, 'size'> {
  id: string;
  label: string;
  /** Sin dirección, la pieza abre algo aquí mismo (una hoja) y es un botón. */
  href?: string;
  onOpen: () => void;
}

export type EmptyStateProps =
  | {
      /** Con este filtro, esta búsqueda o este enlace no hay nada: una línea y lo que se toca para salir. */
      kind?: 'none';
      message: ReactNode;
      action?: ReactNode;
    }
  | {
      /** Todo al día. Es buena noticia y ocupa el sitio de la pieza protagonista. */
      kind: 'clear';
      message: ReactNode;
      /** Lo que tranquiliza saber: lo siguiente que viene, lo que se dejó para otro día. */
      children?: ReactNode;
    }
  | {
      /** La primera vez, o casi: por dónde se empieza. Con `more`, debajo de lo poco que ya hay. */
      kind: 'start';
      /** Lo que se pregunta. Las piezas son las respuestas. */
      ask: string;
      items: readonly StartTile[];
      /** Lo de la pantalla en blanco, dibujado con lo mismo que lleva cuando tiene datos: `StartLead` o algo que se toca. */
      lead?: ReactNode;
      /** Primero las piezas y luego el dibujo: cuando nombrar es más rápido que señalar. */
      leadLast?: boolean;
      more?: boolean;
    };

/** Lo que se ve cuando no hay nada que ver. Tres casos distintos y ninguno explica la pantalla. */
export function EmptyState(props: EmptyStateProps) {
  if (props.kind === 'start') return <Start {...props} />;
  if (props.kind === 'clear') {
    return (
      <div className="ui-empty ui-empty--clear" role="status">
        <DoneMark size="4.5rem" play />
        <p className="ui-empty__msg">{props.message}</p>
        {props.children}
      </div>
    );
  }
  return (
    <div className="ui-empty ui-empty--none">
      <p className="ui-empty__msg">{props.message}</p>
      {props.action === undefined ? null : <div className="ui-empty__action">{props.action}</div>}
    </div>
  );
}

function Start({ ask, items, lead, leadLast = false, more = false }: Extract<EmptyStateProps, { kind: 'start' }>) {
  const id = useId();
  const tiles = items.length === 0 ? null : (
    <div className="ui-empty__tiles">
      <ul className="ui-starts" aria-labelledby={id}>
        {items.map(({ id: key, label, href, onOpen, tint, icon, children }) => {
          const body = (
            <>
              <TintMark tint={tint} {...(icon === undefined ? {} : { icon })}>{children}</TintMark>
              <span className="ui-start__label">{label}</span>
            </>
          );
          const look = { className: 'ui-start ui-state', style: tintVars(tint) };
          return <li key={key}>{href === undefined ? <button type="button" {...look} onClick={onOpen}>{body}</button> : <a {...look} href={href} onClick={tap(onOpen)}>{body}</a>}</li>;
        })}
      </ul>
    </div>
  );
  return (
    <section className={cx('ui-empty ui-empty--start', more && 'ui-empty--more')} aria-labelledby={id}>
      <h2 id={id} className="ui-empty__ask">{ask}</h2>
      <div className="ui-empty__body">
        {leadLast ? tiles : null}
        {lead === undefined ? null : <div className="ui-empty__lead">{lead}</div>}
        {leadLast ? null : tiles}
      </div>
    </section>
  );
}

/** La pieza grande de un comienzo: el papel de la pantalla en blanco. Toda ella abre el formulario. */
export function StartLead({ label, href, onOpen, tint, icon, children }: Omit<StartTile, 'id'> & { href: string }) {
  return (
    <a className="ui-lead ui-state" href={href} style={tintVars(tint)} onClick={tap(onOpen)}>
      <span className="ui-lead__draw" aria-hidden="true">{children}</span>
      <span className="ui-lead__label">
        <TintMark tint={tint} {...(icon === undefined ? {} : { icon })} />
        {label}
      </span>
    </a>
  );
}

/** Un enlace que abre con la transición de la app; con Ctrl o la rueda, el navegador lo abre aparte. */
export const tap = (open: () => void) => (e: MouseEvent) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  open();
};
