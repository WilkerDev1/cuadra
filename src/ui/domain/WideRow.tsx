// La fila de toda lista que se mira en ancho: con su cara, su nombre, dos o tres datos y su cifra. En estrecho los datos van
// bajo el nombre; con sitio, cada uno en su columna, alineada con las demás filas.
import type { ReactNode } from 'react';
import type { Currency, Minor } from '../../core/types';
import { cx } from '../lib';
import { ListItem, type ListItemProps } from '../primitives/List';
import { AmountText } from './AmountText';
import { splitAside } from './rowTitle';

/** Desde un millón, en el teléfono, la cifra y el nombre no caben en la misma línea. */
const LONG = 1_000_000;

export interface RowCell {
  id: string;
  /** Vacío, en ancho guarda su columna. */
  value: ReactNode;
  tone?: 'warn';
  /** Solo con sitio de sobra: en el teléfono no se echa de menos. */
  wide?: boolean;
}

export interface WideRowProps extends Omit<ListItemProps, 'lead' | 'meta' | 'extra' | 'control' | 'stacked' | 'wrap' | 'title' | 'icon' | 'trailing'> {
  /** Lo que se reconoce sin leer: `PersonMark`, `TintMark`, el logotipo. Obligatorio. */
  lead: ReactNode;
  title: string;
  /** Las mismas, en el mismo orden, en todas las filas de la lista. Hasta tres. */
  cells?: readonly RowCell[];
  /** Su cifra. Sin ella, la fila no lleva dinero. */
  minor?: Minor;
  currency?: Currency;
  /** En lugar de `minor`, la cifra ya puesta: con signo, con «aprox.» delante. */
  amount?: ReactNode;
  /** Un botón: lo que se hace casi siempre. En estrecho va bajo la cifra. `null` guarda su sitio. */
  action?: ReactNode;
}

/** Lo que va entre paréntesis cede entero antes que cortarse el nombre. */
function Title({ children }: { children: string }) {
  const [name, aside] = splitAside(children);
  if (aside === null) return children;
  return <span className="ui-row__yield"><span className="ui-row__two">{name}</span> <span className="ui-row__aside">{aside}</span></span>;
}

export function WideRow({ title, name = title, lead, minor, currency, amount, cells = [], action, trailingMeta, className, ...row }: WideRowProps) {
  const some = cells.some((c) => c.value !== null && c.value !== '');
  const long = minor !== undefined && currency !== undefined && Math.abs(minor) >= LONG * 10 ** currency.minorDigits;
  const figure = amount ?? (minor === undefined || currency === undefined ? undefined : <AmountText minor={minor} currency={currency} neutral />);
  return (
    <ListItem
      {...row}
      title={<Title>{title}</Title>}
      name={name}
      wrap
      stacked
      lead={lead}
      className={cx('ui-row-swipe--wide', `ui-row-swipe--c${cells.length}`, !some && 'ui-row-swipe--bare', long && 'ui-row-swipe--long', className)}
      {...(figure === undefined ? {} : { trailing: figure })}
      {...(cells.length === 0
        ? {}
        : {
            meta: cells.map((c) => (
              <span key={c.id} className="ui-row__cell" data-tone={c.tone} data-wide={c.wide} data-empty={c.value === null || c.value === '' || undefined}>
                {c.value}
              </span>
            )),
          })}
      {...(trailingMeta === undefined ? {} : { trailingMeta: <span className="ui-row__word">{trailingMeta}</span> })}
      {...(action === undefined ? {} : { control: action })}
    />
  );
}
