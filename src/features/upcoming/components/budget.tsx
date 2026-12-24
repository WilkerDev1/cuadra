// Una categoría del presupuesto: cuánto lleva, cuánto queda y su tope, que se cambia en el sitio.
import type { ReactNode } from 'react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { EditableField } from '../../../app/data/EditableField';
import type { BudgetMonth, BudgetRow, Direction, Id } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, type AmountSize } from '../../../ui';
import { useCurrency } from '../../../app/data/hooks';
import { aDay, roughly, shortOf, toneOf } from '../logic/budget';
import { PaceBar } from './PaceBar';
import { useAmountField, useWords } from './words';

/** «Quedan RD$3,200»; si no alcanza, por cuánto. Y lo que se puede gastar al día en lo que resta. */
export function useBudgetWords(): (r: BudgetRow) => { text: string; day: string | null } {
  const t = useT();
  const words = useWords();
  const { minorDigits } = useCurrency();
  return (r) => {
    const amount = words.money(Math.abs(r.remainingMinor));
    if (r.direction === 'in') return { text: t(r.remainingMinor <= 0 ? 'upcoming.budget.reached' : 'upcoming.budget.toCome', { amount }), day: null };
    if (r.state === 'over') return { text: t('upcoming.budget.over', { amount: words.money(r.usedMinor - r.amountMinor) }), day: null };
    if (r.state === 'committed_over') return { text: t('upcoming.budget.committedOver', { amount }), day: null };
    // El último día, lo de hoy es lo que queda.
    const day = r.perDayMinor === null || r.perDayMinor === 0 || r.perDayMinor === r.remainingMinor ? null : t('upcoming.budget.perDay', { amount: words.money(aDay(r.perDayMinor, minorDigits)) });
    if (r.state === 'at_risk') return { text: t('upcoming.budget.atRisk', { amount: words.money(roughly(shortOf(r), minorDigits)) }), day };
    return { text: r.remainingMinor === 0 ? t('upcoming.budget.exact') : t('upcoming.budget.left', { amount }), day };
  };
}

/** La barra con su ritmo y su texto. La cifra ya está escrita: la barra es dibujo. */
export function BudgetLine({ r, children }: { r: BudgetRow; children?: ReactNode }) {
  const { text, day } = useBudgetWords()(r);
  return (
    <span className="up-gauge">
      <PaceBar r={r} />
      <span className="up-gauge__say">
        <span className={toneOf(r) === 'ok' ? undefined : 'up-warn'}>{text}</span>
        {day === null ? null : <span className="up-gauge__day">{day}</span>}
        {children}
      </span>
    </span>
  );
}

/** El tope, como se lee. */
export function CapFigure({ minor, size = 'row' }: { minor: number; size?: AmountSize }) {
  return <AmountText minor={minor} currency={useCurrency()} size={size} neutral />;
}

/** El tope, tocándolo. Vacío lo quita; donde no hay, lo pone. */
export function Cap({ month, optionId, name, minor, direction, size = 'row', align = 'end' }: { month: BudgetMonth['month']; optionId: Id; name: string; minor: number; direction: Direction; size?: AmountSize; align?: 'start' | 'end' }) {
  const t = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const amount = useAmountField();
  const words = useWords();
  return (
    <EditableField
      label={t(direction === 'in' ? 'upcoming.budget.goalOf' : 'upcoming.budget.capOf', { name })}
      value={amount.text(minor)}
      type="decimal"
      align={align}
      placeholder={t(direction === 'in' ? 'upcoming.budget.addGoal' : 'upcoming.budget.add')}
      display={<CapFigure minor={minor} size={size} />}
      say={(v) => words.money(amount.readOrZero(v) ?? 0)}
      validate={(v) => (amount.readOrZero(v) === null ? t('upcoming.form.bad.amount') : null)}
      onSave={(v) => cuadra.budgets.set(ws, { optionId, direction, amountMinor: amount.readOrZero(v) ?? 0, fromMonth: month })}
    />
  );
}
