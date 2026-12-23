// Un apartado en una línea: cuánto hay, cuánto falta y a qué paso.
import type { ReactNode } from 'react';
import type { GoalView } from '../../../core';
import { useT } from '../../../i18n';
import { Meter } from '../../../ui';
import { progressOf } from '../logic/goal';
import { useWords } from './words';

export function useGoalWords(): (g: GoalView) => string {
  const t = useT();
  const words = useWords();
  return (g) => {
    if (g.state === 'closed') return t('upcoming.goal.closed');
    if (g.remainingMinor === null) return t('upcoming.goal.free');
    if (g.remainingMinor === 0) return t('upcoming.goal.done');
    const left = t('upcoming.goal.left', { amount: words.money(g.remainingMinor) });
    if (g.state === 'overdue' && g.targetDate !== null) return `${left} · ${t('upcoming.goal.late', { date: words.short(g.targetDate) })}`;
    return g.monthlyMinor === null ? left : `${left} · ${t('upcoming.goal.pace', { amount: words.money(g.monthlyMinor) })}`;
  };
}

export function GoalLine({ g, children }: { g: GoalView; children?: ReactNode }) {
  const share = progressOf(g);
  return (
    <span className="up-gauge">
      {share === null ? null : <Meter value={share} />}
      <span className="up-gauge__say">
        <span className={g.state === 'overdue' ? 'up-warn' : undefined}>{useGoalWords()(g)}</span>
        {children}
      </span>
    </span>
  );
}
