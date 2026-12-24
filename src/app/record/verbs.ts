// Lo que se puede hacer con un movimiento, sin React. Lo que no se puede sale de `locks`: aquí no se decide ninguna regla
// del libro. Lo usan su ficha y Buscar, así que ofrecen lo mismo.
import type { Lock, Related, Transaction } from '../../core';

export type DetailVerb = 'edit' | 'split' | 'duplicate' | 'void' | 'restore';

export interface Verbs {
  /** Botones a la vista, de más a menos usado. */
  main: DetailVerb[];
  /** Tras ⋯. */
  more: DetailVerb[];
}

const locked = (locks: readonly Lock[], op: Lock['op'], code?: string): boolean => locks.some((l) => l.op === op && (code === undefined || l.code === code));

/** El pago de una deuda y la fecha de un fijo no se reparten: están unidos enteros a otra cosa. */
export function canSplit(tx: Pick<Transaction, 'kind' | 'status'>, related: readonly Related[], locks: readonly Lock[]): boolean {
  if (tx.status === 'voided' || (tx.kind !== 'income' && tx.kind !== 'expense')) return false;
  if (related.some((r) => r.ref.type === 'debt' || r.ref.type === 'schedule' || r.role === 'adjusts')) return false;
  return !locks.some((l) => l.op === 'amount' && l.code !== 'split_mismatch');
}

export function verbsOf(tx: Pick<Transaction, 'kind' | 'status'>, related: readonly Related[], locks: readonly Lock[]): Verbs {
  if (tx.status === 'voided') return { main: locked(locks, 'restore') ? [] : ['restore'], more: tx.kind === 'opening' ? [] : ['duplicate'] };
  // En un periodo cerrado no cambia nada, tampoco la categoría; con lo demás se puede corregir lo que no toca el dinero.
  const closed = locked(locks, 'date', 'period_closed');
  const main: DetailVerb[] = [];
  const more: DetailVerb[] = [];
  if (tx.kind !== 'opening' && !closed) main.push('edit');
  if (canSplit(tx, related, locks)) main.push('split');
  if (tx.kind !== 'opening') (main.length < 2 ? main : more).push('duplicate');
  if (!locked(locks, 'void')) more.push('void');
  return { main, more };
}
