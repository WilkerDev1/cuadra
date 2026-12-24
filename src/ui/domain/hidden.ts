// Esconder montos: una sola llave para toda cifra de dinero de la app. `AmountText` y los formatos de texto la leen, así
// que ninguna pantalla tiene que acordarse. Lo que la persona está escribiendo no se tapa, ni lo que entrega.
import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Currency } from '../../core/types';
import { amountParts, type AmountPartsOptions } from './amountLogic';

let hidden = false;
const listeners = new Set<() => void>();

export function setAmountsHidden(value: boolean): void {
  if (hidden === value) return;
  hidden = value;
  for (const notify of listeners) notify();
}

export const amountsHidden = (): boolean => hidden;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Puesto en lo que se imprime o se guarda en PDF: esconder tapa la pantalla, nunca lo que se entrega. */
export const Delivered = createContext(false);

/** Vuelve a pintar cuando se esconden o se enseñan los montos. */
export function useAmountsHidden(): boolean {
  const delivered = useContext(Delivered);
  return useSyncExternalStore(subscribe, amountsHidden, amountsHidden) && !delivered;
}

/** Siempre igual de largo: el tamaño de la cifra tampoco se adivina. */
export const MASK = '••••';

export const maskedAmount = (currency: Pick<Currency, 'symbol' | 'code'>, symbol = true): string => `${symbol ? (currency.symbol ?? currency.code) : ''}${MASK}`;

/** Un monto dentro de un texto (rótulos de gráfica, nombres accesibles), tapado si toca. */
export function useAmountString(): (minor: number, opts: AmountPartsOptions) => string {
  const masked = useAmountsHidden();
  return (minor, opts) => (masked ? maskedAmount(opts.currency, opts.symbol) : amountParts(minor, opts).text);
}
