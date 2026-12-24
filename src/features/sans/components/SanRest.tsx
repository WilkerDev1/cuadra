// El panel cuando no hay ningún san elegido: las rondas que vienen, por su día.
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { RestPanel } from '../../../app/registry/inspector';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { SanView } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { Agenda, AmountText } from '../../../ui';
import { roundsAhead } from '../logic';
import { useTurnName } from './parts';

const NEXT = 9;

export function SanRest({ sans }: { sans: readonly SanView[] }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const nameOf = useTurnName();
  const ahead = roundsAhead(sans, today).slice(0, NEXT);
  if (ahead.length === 0) return null;
  return (
    <RestPanel title={t('sans.ahead')} {...(sans.length === 1 ? { inline: 'sans-part' } : {})}>
      <Agenda
        label={t('sans.ahead')}
        items={ahead.map(({ san, turn, potMinor }) => {
          const to = `/e/${ws}/personas/sanes/${san.id}${san.board === null ? '' : `/ronda/${turn.number}`}`;
          return {
            id: `${san.id}:${turn.number}`,
            day: formatShortDate(turn.date, today),
            date: turn.date,
            title: turn.mine ? <strong className="san-you">{t('sans.now.you')}</strong> : nameOf(turn),
            meta: sans.length > 1 ? san.name : t('sans.roundOf', { n: turn.number, total: san.terms.numbers }),
            amount: <AmountText minor={potMinor} currency={currency} neutral />,
            href: hrefOf(to),
            onOpen: () => go(to),
          };
        })}
      />
    </RestPanel>
  );
}
