// Un fijo con sitio de sobra: qué es, cuánto, cuándo toca y de dónde sale. Solo, además, su mes con el día marcado.
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useAccounts, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { normalizeSearch, type ScheduleView } from '../../../core';
import { useT } from '../../../i18n';
import { Piece, TintMark } from '../../../ui';
import { monthDays, resting } from '../logic/fixed';
import type { CommonFixed } from '../logic/form';
import { DaySheet } from './DaySheet';
import { FIXED_LOOK } from './looks';
import { useTrouble } from './trouble';
import { useWords } from './words';

export function FixedPiece({ s, alone }: { s: ScheduleView; alone: boolean }) {
  const t = useT();
  const go = useGo();
  const words = useWords();
  const trouble = useTrouble()(s);
  const accounts = useAccounts({ includeArchived: true }).data;
  const to = hrefFor({ type: 'schedule', id: s.id }, useWorkspaceId());
  const known = (Object.keys(FIXED_LOOK) as CommonFixed[]).find((key) => normalizeSearch(s.description).startsWith(normalizeSearch(t(`upcoming.start.${key}`))));
  const look = known === undefined ? thingMark('schedule') : FIXED_LOOK[known];
  const days = monthDays(s.rule);
  const account = accounts?.find((a) => a.id === s.accountId)?.name;
  const rest = resting(s);
  return (
    <Piece
      tint={rest ? 8 : look.tint}
      mark={<TintMark icon={look.icon} tint={rest ? 8 : look.tint} />}
      name={s.description}
      href={hrefOf(to)}
      onOpen={() => go(to)}
      amount={<FixedAmount minor={s.amountMinor} kind={s.kind} estimate={s.amountIsEstimate} size="m" plain />}
      of={words.rule(s.rule)}
      meta={rest ? [t(`upcoming.group.${s.status === 'paused' ? 'paused' : 'ended'}`)] : trouble === null ? [] : [trouble]}
      warn={trouble !== null}
      facts={[
        ...(rest || s.next === null ? [] : [{ id: 'next', label: t('upcoming.fact.next'), value: words.short(s.next.date) }]),
        ...(account === undefined ? [] : [{ id: 'from', label: t(s.kind === 'income' ? 'upcoming.fact.into' : 'upcoming.fact.from'), value: account }]),
      ]}
      {...(alone && days !== null ? { drawing: <DaySheet marked={days} /> } : {})}
    />
  );
}
