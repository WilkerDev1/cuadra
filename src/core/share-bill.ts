// Partir una cuenta con alguien. Módulo puro: la parte mía es mi gasto y la de cada quien, lo que me debe (services/share).
import { Money } from './money';
import { shareOut } from './split';
import type { Minor } from './types';

export interface BillShares {
  mineMinor: Minor;
  /** Lo de cada otra persona, en su orden. */
  others: Minor[];
}

/** Entre `people` personas más yo. Los centavos que no se dejan partir los pongo yo primero. */
export function evenShares(totalMinor: Minor, people: number): BillShares {
  const [mineMinor = 0, ...others] = shareOut(totalMinor, Array.from({ length: people + 1 }, () => 1));
  return { mineMinor, others };
}

/** Con lo de cada quien escrito: lo mío es lo que queda. null si no puede ser. */
export function sharesOf(totalMinor: Minor, others: readonly Minor[]): BillShares | null {
  if (others.length === 0 || others.some((o) => !Money.isValidAmount(o) || o === 0)) return null;
  const mineMinor = totalMinor - others.reduce((s, o) => s + o, 0);
  return mineMinor < 0 ? null : { mineMinor, others: [...others] };
}
