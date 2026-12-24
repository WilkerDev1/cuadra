import type { ReactNode } from 'react';
import type { Currency, Minor, TxKind } from '../../core/types';
import { ListItem, type RowAction } from '../primitives/List';
import type { RowMarkState } from '../primitives/RowMark';
import { AmountText } from './AmountText';
import { KindBadge } from './Marks';

export interface MovementRowProps {
  /** Concepto; si está vacío, la categoría. */
  title: string;
  /** Cómo nombrar su casilla y sus acciones cuando el concepto solo no la distingue. */
  name?: string;
  /** Datos cortos en orden: categoría, cuenta, comprobante. Los vacíos se saltan. */
  meta?: ReadonlyArray<string | null | undefined>;
  kind: TxKind;
  /** Siempre positivo: el signo lo pone el tipo. */
  minor: Minor;
  currency: Currency;
  /** Bajo el monto: saldo corrido o fecha. */
  trailingMeta?: ReactNode;
  voided?: boolean;
  /** Lo acaba de escribir quien mira (`AmountText.reveal`). */
  reveal?: boolean;
  selected?: boolean;
  /** De `useSelection().mark(id)`, con `rowId`. */
  mark?: RowMarkState;
  rowId?: string;
  onOpen?: () => void;
  /** Con él la fila es un enlace: se abre en otra pestaña con el botón del medio. */
  href?: string;
  /** A la derecha, fuera de lo que abre la fila: desplegar una compra dividida. */
  control?: ReactNode;
  actions?: readonly RowAction[];
  /** El concepto cabe en dos renglones: con casilla y botón al lado queda poco sitio. */
  wrap?: boolean;
  place?: 'first' | 'middle' | 'last' | 'only';
  className?: string;
}

/** Un movimiento en una lista. El mismo en Inicio, Movimientos, cuenta, lote y búsqueda. */
export function MovementRow({ title, meta, kind, minor, currency, voided = false, reveal = false, ...rest }: MovementRowProps) {
  const line = meta?.filter((m) => m !== null && m !== undefined && m !== '').join(' · ');
  return (
    <ListItem
      title={title}
      name={title}
      lead={<KindBadge kind={kind} iconOnly size="mark" />}
      {...(line === undefined || line === '' ? {} : { meta: line })}
      trailing={<AmountText minor={minor} kind={kind} voided={voided} reveal={reveal} currency={currency} />}
      voided={voided}
      wrap={false}
      {...rest}
    />
  );
}
