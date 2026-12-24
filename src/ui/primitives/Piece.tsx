import type { ReactNode } from 'react';
import { cx } from '../lib';
import { tap } from './Empty';
import { tintVars, type Tint } from './Tint';

/** Hasta aquí, cada cosa va en su pieza y la pantalla propone lo que suele faltar. Desde una más, lista o tabla. */
export const FEW = 3;

export interface PieceProps {
  tint: Tint;
  /** `TintMark` o `PersonMark`, a 3.5rem. */
  mark: ReactNode;
  name: string;
  href: string;
  onOpen: () => void;
  /** La cifra: `AmountText size="m"`. */
  amount?: ReactNode;
  /** Junto a la cifra: «de RD$15,000.00», «Te debe». */
  of?: ReactNode;
  /** Lo que hay que saber de esto hoy, por partes. */
  meta?: readonly ReactNode[];
  warn?: boolean;
  /** Entre la cifra y el pie: su medida. */
  children?: ReactNode;
  /** Datos sueltos, cuando la pieza está sola. */
  facts?: ReadonlyArray<{ id: string; label: string; value: ReactNode }>;
  /** Su dibujo, hecho con sus datos. A lo ancho, al lado. */
  drawing?: ReactNode;
  /** El siguiente paso: uno o dos botones. */
  actions?: ReactNode;
  className?: string;
  state?: string;
}

/**
 * La cifra que nadie ha escrito todavía. Con `onOpen` es el botón que la pide; sin él, solo su sitio (la fila entera ya
 * es el botón).
 */
export function Hole({ symbol, label, onOpen }: { symbol: string; label?: string; onOpen?: () => void }) {
  return onOpen === undefined ? (
    <span className="ui-hole" aria-hidden="true">{symbol}</span>
  ) : (
    <button type="button" className="ui-hole ui-state" aria-label={label} onClick={onOpen}>{symbol}</button>
  );
}

/** Cuando hay una, dos o tres: cada una en su pieza, con más de sí. Una sola ocupa el ancho. */
export function Pieces({ label, children }: { label: string; children: ReactNode }) {
  return <ul className="ui-pieces" aria-label={label}>{children}</ul>;
}

/** Una cosa con sitio de sobra. Toda ella abre su ficha; sus botones quedan por encima. */
export function Piece({ tint, mark, name, href, onOpen, amount, of, meta = [], warn = false, children, facts = [], drawing, actions, className, state }: PieceProps) {
  return (
    <li className="ui-pieces__cell">
      <article className={cx('ui-piece', drawing !== undefined && 'ui-piece--drawn', className)} data-state={state} style={tintVars(tint)}>
        <div className="ui-piece__main">
          <div className="ui-piece__head">
            {mark}
            <div className="ui-piece__what">
              <a className="ui-piece__name" href={href} onClick={tap(onOpen)}>{name}</a>
              {amount === undefined ? null : (
                <span className="ui-piece__sum">
                  {amount}
                  {of == null ? null : <span className="ui-piece__of">{of}</span>}
                </span>
              )}
            </div>
          </div>
          {children}
          {facts.length === 0 ? null : (
            <dl className="ui-piece__facts">
              {facts.map((f) => (
                <div key={f.id}>
                  <dt>{f.label}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {meta.length === 0 && actions == null ? null : (
            <div className="ui-piece__foot">
              {meta.length === 0 ? null : <p className={cx('ui-piece__meta', warn && 'is-warn')}>{meta.map((part, i) => <span key={i}>{part}</span>)}</p>}
              {actions == null ? null : <div className="ui-piece__do">{actions}</div>}
            </div>
          )}
        </div>
        {drawing === undefined ? null : <div className="ui-piece__draw">{drawing}</div>}
      </article>
    </li>
  );
}
