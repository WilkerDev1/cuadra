// Las preguntas, sueltas: las usan la bienvenida (una por pantalla) y «Para qué lo uso» en Ajustes (todas seguidas).
import type { LucideIcon } from 'lucide-react';
import { BUSINESS_SELLS, BUSINESS_TASKS, INCOME_SOURCES, PAY_CADENCES, SPENDING_AREAS, type BusinessAnswers, type PersonalAnswers } from '../../../core';
import { useT } from '../../../i18n';
import { ButtonGroup, ChoiceTiles, type TileOption } from '../../../ui';
import { ALONE_ICON, HELPERS_ICON, INCOME_ICON, SELLS_ICON, SPENDING_ICON, TASK_ICON } from '../icons';

export function useTiles() {
  const t = useT();
  return <V extends string>(values: readonly V[], icons: Record<V, LucideIcon>, prefix: string): TileOption<V>[] => values.map((value) => ({ value, icon: icons[value], label: t(`${prefix}.${value}`) }));
}

interface Props<A> {
  /** Id del título que pregunta. */
  labelledBy: string;
  value: A;
  onChange: (next: Partial<A>) => void;
}

export function Income({ labelledBy, value, onChange }: Props<PersonalAnswers>) {
  const t = useT();
  const tiles = useTiles();
  const [first, ...rest] = tiles(INCOME_SOURCES, INCOME_ICON, 'onboarding.income');
  const set = (income: NonNullable<PersonalAnswers['income']>) => onChange({ income, payEvery: income.includes('salary') ? (value.payEvery ?? 'half_month') : null });
  return (
    <>
      <ChoiceTiles multiple labelledBy={labelledBy} layout="row" options={[{ ...first!, wide: true }]} value={value.income ?? []} onChange={set} />
      {value.income?.includes('salary') === true ? (
        <ButtonGroup
          fullWidth
          className="start__cadence"
          label={t('onboarding.payEvery')}
          options={PAY_CADENCES.map((every) => ({ value: every, label: t(`onboarding.every.${every}`) }))}
          value={value.payEvery ?? 'half_month'}
          onChange={(payEvery) => onChange({ payEvery })}
        />
      ) : null}
      <ChoiceTiles multiple columns={3} labelledBy={labelledBy} options={rest} value={value.income ?? []} onChange={set} />
    </>
  );
}

export function Spending({ labelledBy, value, onChange }: Props<PersonalAnswers>) {
  return <ChoiceTiles multiple columns={3} labelledBy={labelledBy} options={useTiles()(SPENDING_AREAS, SPENDING_ICON, 'onboarding.spending')} value={value.spending ?? []} onChange={(spending) => onChange({ spending })} />;
}

export function Helpers({ labelledBy, value, onChange }: Props<BusinessAnswers>) {
  const t = useT();
  return (
    <ChoiceTiles
      labelledBy={labelledBy}
      layout="row"
      options={[{ value: 'alone', icon: ALONE_ICON, label: t('onboarding.helpers.alone') }, { value: 'team', icon: HELPERS_ICON, label: t('onboarding.helpers.team') }]}
      value={value.helpers === null ? null : value.helpers ? 'team' : 'alone'}
      onChange={(v) => onChange({ helpers: v === 'team' })}
    />
  );
}

export function Sells({ labelledBy, value, onChange }: Props<BusinessAnswers>) {
  return <ChoiceTiles columns={3} labelledBy={labelledBy} options={useTiles()(BUSINESS_SELLS, SELLS_ICON, 'onboarding.sells')} value={value.sells} onChange={(sells) => onChange({ sells })} />;
}

export function Tasks({ labelledBy, value, onChange }: Props<BusinessAnswers>) {
  return <ChoiceTiles multiple labelledBy={labelledBy} layout="row" options={useTiles()(BUSINESS_TASKS, TASK_ICON, 'onboarding.does')} value={value.does ?? []} onChange={(does) => onChange({ does })} />;
}
