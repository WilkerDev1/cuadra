// Lo que se dice de un apartado: en su vaso, en su ficha y en la línea de otra lista.
import type { ReactNode } from 'react';
import { useToday } from '../../../app/state/day';
import { monthKey, type GoalView, type Minor } from '../../../core';
import { useT } from '../../../i18n';
import { Meter } from '../../../ui';
import { arrivesAt, saidNeed, shortBy } from '../logic/arrival';
import { progressOf } from '../logic/goal';
import { useWords } from './words';

/** Lo que se dice de él, por partes: cuánto falta, para cuándo y a qué paso. `dated: false` donde la fecha ya se ve. */
function useGoalParts(): (g: GoalView, dated?: boolean) => string[] {
  const t = useT();
  const words = useWords();
  return (g, dated = true) => {
    if (g.state === 'closed') return [t('upcoming.goal.closed')];
    if (g.remainingMinor === null) return [t('upcoming.goal.free')];
    if (g.remainingMinor === 0) return [t('upcoming.goal.done')];
    const by = g.targetDate === null ? [] : g.state === 'overdue' ? [t('upcoming.goal.late', { date: words.short(g.targetDate) })] : dated ? [t('upcoming.goal.due', { date: words.short(g.targetDate) })] : [];
    return [t('upcoming.goal.left', { amount: words.money(g.remainingMinor) }), ...by, ...(g.state === 'overdue' || g.monthlyMinor === null ? [] : [dated || g.targetDate === null ? t('upcoming.goal.pace', { amount: words.money(saidNeed(g.monthlyMinor)) }) : t('upcoming.pace.need', { date: words.short(g.targetDate), amount: words.money(saidNeed(g.monthlyMinor)) })])];
  };
}

export function useGoalWords(): (g: GoalView) => string {
  const parts = useGoalParts();
  return (g) => parts(g, false).join(' · ');
}

export interface GoalSay {
  id: string;
  text: string;
  warn: boolean;
}
/** En su vaso: cuándo se llega a este paso y, si no es a tiempo, cuánto hace falta al mes. Lo que falta se ve. */
export function useGoalSays(): (g: GoalView, paceMinor: Minor | null) => GoalSay[] {
  const t = useT();
  const words = useWords();
  const month = monthKey(useToday());
  return (g, paceMinor) => {
    if (g.remainingMinor === null) return [{ id: 'free', text: t('upcoming.goal.free'), warn: false }];
    if (g.remainingMinor === 0) return [{ id: 'done', text: t('upcoming.goal.done'), warn: false }];
    const arrives = paceMinor === null ? null : arrivesAt(g, paceMinor, month);
    const need = shortBy(g, paceMinor, month);
    return [
      // Vacío, lo que falta es la meta, que ya se lee arriba.
      ...(arrives === null && g.savedMinor <= 0 ? [] : [{ id: 'when', text: arrives === null ? t('upcoming.goal.left', { amount: words.money(g.remainingMinor) }) : arrives === month ? t('upcoming.pace.now') : t('upcoming.pace.arrives', { month: words.month(arrives) }), warn: false }]),
      ...(g.state === 'overdue' ? [{ id: 'late', text: t('upcoming.goal.wasFor', { date: words.short(g.targetDate!) }), warn: true }] : need === null ? [] : [{ id: 'need', text: t('upcoming.pace.need', { date: words.short(g.targetDate!), amount: words.money(need) }), warn: paceMinor !== null }]),
    ];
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
