// Una sola forma de fila en Agenda, «¿Se repiten?» y Suscripciones. En ancho, el monto a la derecha. En estrecho, si la
// fila lleva botón, el monto baja a la segunda línea: «RD$6,000.00 · cada día 5». El nombre es lo que se reconoce.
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
    if (control === undefined) return { className: 'up-row', ...said, trailing: amount('row') };
    if (wide) return { className: 'up-row', ...said, trailing: amount('row'), control };
    return { className: 'up-row', meta: <span className="up-said">{amount('table')}{said.meta === undefined ? null : <> <span>{when}</span></>}</span>, control };
  };
}
