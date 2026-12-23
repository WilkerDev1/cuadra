// Una categoría del presupuesto: cuánto lleva, cuánto queda y su tope, que se cambia en el sitio.
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { EditableField } from '../../../app/data/EditableField';
import type { BudgetMonth, BudgetRow, Direction, Id } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Meter } from '../../../ui';
import { useCurrency } from '../../../app/data/hooks';
import { shareOf, toneOf } from '../logic/budget';
import { useAmountField, useWords } from './words';

/** «Quedan RD$3,200»; si no alcanza, por qué. */
export function useBudgetWords(): (r: BudgetRow) => string {
  const t = useT();
  const words = useWords();
  return (r) => {
    const amount = words.money(Math.abs(r.remainingMinor));
    if (r.direction === 'in') return t(r.remainingMinor <= 0 ? 'upcoming.budget.reached' : 'upcoming.budget.toCome', { amount });
    if (r.state === 'over') return t('upcoming.budget.over', { amount: words.money(r.usedMinor - r.amountMinor) });
    if (r.state === 'committed_over') return t('upcoming.budget.committedOver', { amount });
    if (r.state === 'at_risk') return t('upcoming.budget.atRisk', { amount });
    return t('upcoming.budget.left', { amount });
  };
}

/** La barra con su texto. La cifra ya está escrita: la barra es dibujo. */
export function BudgetLine({ r }: { r: BudgetRow }) {
  const tone = toneOf(r);
  return (
    <span className="up-gauge">
      <Meter {...shareOf(r)} tone={r.direction === 'in' ? 'ok' : tone} />
      <span className={tone === 'ok' ? undefined : 'up-warn'}>{useBudgetWords()(r)}</span>
    </span>
  );
}

/** El tope, tocándolo. Vacío lo quita; donde no hay, lo pone. */
export function Cap({ month, optionId, name, minor, direction }: { month: BudgetMonth['month']; optionId: Id; name: string; minor: number; direction: Direction }) {
  const t = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const amount = useAmountField();
  const currency = useCurrency();
  const words = useWords();
  return (
    <EditableField
      label={t(direction === 'in' ? 'upcoming.budget.goalOf' : 'upcoming.budget.capOf', { name })}
      value={amount.text(minor)}
      type="decimal"
      align="end"
      placeholder={t(direction === 'in' ? 'upcoming.budget.addGoal' : 'upcoming.budget.add')}
      display={<AmountText minor={minor} currency={currency} neutral />}
      say={(v) => words.money(amount.readOrZero(v) ?? 0)}
      validate={(v) => (amount.readOrZero(v) === null ? t('upcoming.form.bad.amount') : null)}
      onSave={(v) => cuadra.budgets.set(ws, { optionId, direction, amountMinor: amount.readOrZero(v) ?? 0, fromMonth: month })}
    />
  );
}
