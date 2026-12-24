import type { ReactNode } from 'react';
import { cx } from '../lib';
import { tap } from './Empty';

export interface LeafRow {
  id: string;
  title: ReactNode;
  meta?: ReactNode;
  amount?: ReactNode;
  href?: string;
  onOpen?: () => void;
}

/**
 * La hoja de la libreta: renglones con su columna para el dinero. Con `rows`, lo escrito; con `blank`, los renglones que
 * esperan. Es el dibujo de las pantallas en blanco y el de la pieza de lo que tiene líneas: una cuenta, un lote.
 */
export function LeafRows({ rows = [], blank = 0, marks = false, label, className }: { rows?: readonly LeafRow[]; blank?: number; /** En blanco, el sitio de la inicial de cada quien. */ marks?: boolean; label?: string; className?: string }) {
  if (rows.length + blank === 0) return null;
  return (
    <ul className={cx('ui-leaf', marks && 'ui-leaf--marks', className)} {...(rows.length === 0 ? { 'aria-hidden': true } : label === undefined ? {} : { 'aria-label': label })}>
      {rows.map(({ id, title, meta, amount, href, onOpen }) => {
        const body = (
          <>
            <span className="ui-leaf__what">
              {title}
              {meta == null || meta === '' ? null : <small>{meta}</small>}
            </span>
            <span className="ui-leaf__sum">{amount}</span>
          </>
        );
        return (
          <li key={id}>
            {href === undefined || onOpen === undefined ? <div className="ui-leaf__row">{body}</div> : <a className="ui-leaf__row ui-state" href={href} onClick={tap(onOpen)}>{body}</a>}
          </li>
        );
      })}
      {Array.from({ length: blank }, (_, i) => (
        <li key={`blank-${i}`} aria-hidden="true">
          <div className="ui-leaf__row">
            <span className="ui-leaf__what" />
            <span className="ui-leaf__sum" />
          </div>
        </li>
      ))}
    </ul>
  );
}
