// Poner más en cada cuota y ver cuándo se acaba. La cuenta es del núcleo (`payoffWith`); aquí solo se mueve la cantidad.
import { useState, type ReactNode } from 'react';
import { useMoneyFormat } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import { extraScale, payoffWith, type DebtPlan, type Id } from '../../../core';
import { useT } from '../../../i18n';
import { Select, Slider } from '../../../ui';
import { payoffText } from '../logic/debts';
import type { RoadPreview } from './Road';

/** Las que admiten la pregunta: las que debes tú y de las que se sabe cuánto baja cada cuota. */
export const canPayMore = (p: DebtPlan): boolean => p.side === 'owe' && extraScale(p) !== null;

export interface PayMoreState {
  plan: DebtPlan | null;
  extraMinor: number;
  preview: RoadPreview | null;
  pick: (debtId: Id) => void;
  set: (extraMinor: number) => void;
}
/** `prefer`: la abierta al lado; sin elegir ninguna, la que más tarda: es donde más se nota. */
export function usePayMore(plans: readonly DebtPlan[], prefer: Id | null = null): PayMoreState {
  const today = useToday();
  const [picked, setPicked] = useState<Id | null>(null);
  const [extra, setExtra] = useState<{ id: Id; minor: number } | null>(null);
  const able = plans.filter(canPayMore).sort((a, b) => b.ahead.length - a.ahead.length);
  const plan = able.find((p) => p.debtId === prefer) ?? able.find((p) => p.debtId === picked) ?? able[0] ?? null;
  // Lo que se probó con una no vale para otra, y si la deuda bajó mientras tanto, el tope también.
  const extraMinor = plan === null || extra?.id !== plan.debtId ? 0 : Math.min(extra.minor, extraScale(plan)!.maxMinor);
  const out = plan === null || extraMinor === 0 ? null : payoffWith(plan, extraMinor, today);
  return {
    plan, extraMinor, pick: setPicked,
    preview: out === null || plan === null ? null : { debtId: plan.debtId, end: out.end, left: out.left },
    set: (minor) => plan !== null && setExtra({ id: plan.debtId, minor }),
  };
}

export function PayMore({ state, among = [], bar }: { state: PayMoreState; among?: readonly DebtPlan[]; bar?: (p: DebtPlan) => ReactNode }) {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  const { plan, extraMinor } = state;
  if (plan === null) return null;
  const { stepMinor, maxMinor } = extraScale(plan)!;
  // En reposo se dice lo que daría un poco: la barra no se mueve hasta que se pide.
  const probe = extraMinor === 0 ? Math.min(stepMinor * 2, maxMinor) : extraMinor;
  const out = payoffWith(plan, probe, today)!;
  const says = payoffText(plan, out.end, out.fewer, today, t);
  const able = among.filter(canPayMore);
  return (
    <div className="ppl-more">
      <p className="ppl-more__ask">
        {t('debts.more.ask')}
        {extraMinor === 0 ? null : <strong className="num">{t('debts.more.amount', { amount: money(extraMinor) })}</strong>}
      </p>
      {able.length < 2 ? null : <Select aria-label={t('debts.more.which')} value={plan.debtId} onChange={state.pick} options={able.map((p) => ({ value: p.debtId, label: p.name }))} />}
      {among.length < 2 ? null : bar?.(plan)}
      <Slider label={t('debts.more.ask')} value={extraMinor} max={maxMinor} step={stepMinor} valueText={extraMinor === 0 ? t('debts.more.none') : `${t('debts.more.amount', { amount: money(extraMinor) })}. ${says}`} onChange={state.set} />
      <p className="ppl-more__out" data-try={extraMinor === 0 || undefined}>{extraMinor === 0 ? t('debts.more.try', { amount: money(probe), says: says.charAt(0).toLocaleLowerCase() + says.slice(1) }) : says}</p>
    </div>
  );
}
