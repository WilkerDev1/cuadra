// Un apartado: en su pieza, con su icono y su color, o en una línea dentro de otra lista.
import type { MouseEvent, ReactNode } from 'react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { GoalView } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, Meter, tintVars } from '../../../ui';
import { progressOf } from '../logic/goal';
import { goalTint } from '../logic/goalLook';
import { GoalMark } from './looks';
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
    return [t('upcoming.goal.left', { amount: words.money(g.remainingMinor) }), ...by, ...(g.state === 'overdue' || g.monthlyMinor === null ? [] : [t('upcoming.goal.pace', { amount: words.money(g.monthlyMinor) })])];
  };
}

export function useGoalWords(): (g: GoalView) => string {
  const parts = useGoalParts();
  return (g) => parts(g, false).join(' · ');
}

/** La pieza de su pantalla: cuánto lleva, cuánto falta y para cuándo. Toda ella abre su ficha; «Apartar», su monto. */
export function GoalCard({ g }: { g: GoalView }) {
  const t = useT();
  const go = useGo();
  const words = useWords();
  const parts = useGoalParts();
  const currency = useCurrency();
  const to = hrefFor({ type: 'goal', id: g.id }, useWorkspaceId());
  const share = progressOf(g);
  const open = (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    go(to);
  };
  return (
    <li className="up-goal" data-state={g.state} style={tintVars(goalTint(g))}>
      <div className="up-goal__head">
        <GoalMark goal={g} size="3.5rem" />
        <div className="up-goal__what">
          <a className="up-goal__name" href={hrefOf(to)} onClick={open}>{g.name}</a>
          <span className="up-goal__sum">
            <AmountText minor={g.savedMinor} currency={currency} size="m" neutral />
            {g.targetMinor === null ? null : <span>{t('upcoming.goal.of', { amount: words.money(g.targetMinor) })}</span>}
          </span>
        </div>
      </div>
      {share === null ? null : <Meter value={share} />}
      <div className="up-goal__foot">
        <p className={g.state === 'overdue' ? 'up-warn' : undefined}>
          {parts(g).map((part) => <span key={part}>{part}</span>)}
        </p>
        {g.state === 'completed' ? null : <Button size="sm" variant="secondary" onClick={() => go(`${to}?mover=apartar`)} aria-label={t('upcoming.goal.putIn', { name: g.name })}>{t('upcoming.goal.put')}</Button>}
      </div>
    </li>
  );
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
