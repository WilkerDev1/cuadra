// Una sola forma de fila en Agenda, «¿Se repiten?» y Suscripciones. En ancho, el monto a la derecha. En estrecho, el
// nombre va a todo lo ancho, que es lo que se reconoce, y el monto baja a la segunda línea: a la derecha o, si la fila
// lleva botón, delante del cuándo: «RD$6,000.00 · cada día 5».
import type { ReactNode } from 'react';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import type { AmountSize, ListItemProps } from '../../../ui';

export interface RowParts {
  amount: (size: AmountSize) => ReactNode;
  /** Cuándo, o lo que le pasa. */
  when?: ReactNode;
  control?: ReactNode;
}

export function useRowParts(): (p: RowParts) => Pick<ListItemProps, 'className' | 'meta' | 'trailing' | 'control'> {
  const wide = atLeast(useBreakpoint(), 'medium');
  return ({ amount, when, control }) => {
    const said = when === undefined || when === '' ? {} : { meta: when };
    if (wide) return { className: 'up-row', ...said, trailing: amount('row'), ...(control === undefined ? {} : { control }) };
    if (control === undefined) return { className: 'up-row up-row--full', ...said, trailing: amount('row') };
    return { className: 'up-row', meta: <span className="up-said">{amount('table')}{said.meta === undefined ? null : <> <span>{when}</span></>}</span>, control };
  };
}
