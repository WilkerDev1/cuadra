// Apartados: cuánto va, y en qué orden se miran.
import type { GoalView } from '../../../core';

/** De 0 a 1; sin meta no hay barra. */
export const progressOf = (g: Pick<GoalView, 'savedMinor' | 'targetMinor'>): number | null => (g.targetMinor === null || g.targetMinor <= 0 ? null : Math.min(1, Math.max(0, g.savedMinor / g.targetMinor)));

/** Lo que se propone al tocar «Apartar»: lo que falta este mes para llegar a tiempo, sin pasar de lo que hay. */
export function putHint(g: Pick<GoalView, 'dueThisMonthMinor' | 'remainingMinor'>, availableMinor: number): number {
  const want = g.dueThisMonthMinor ?? 0;
  return Math.max(0, Math.min(want, g.remainingMinor ?? want, availableMinor));
}
