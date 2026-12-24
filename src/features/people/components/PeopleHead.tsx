// La cabecera de Personas: cuánto te deben y cuánto debes, para cuándo y de quién. Tocar una cifra o una parte filtra.
import { useCurrency, useMoneyFormat } from '../../../app/data/hooks';
import type { DebtSide, DueWhen, PeopleOutlook } from '../../../core';
import { useT } from '../../../i18n';
import { SumBand, SumBands, tap } from '../../../ui';
import { bandParts, type PeopleFilter } from '../logic/agenda';
import { sideWord, usePlace } from '../use';
import { WhoMark } from './WhoMark';

export function PeopleHead({ outlook, filter, onFilter }: { outlook: PeopleOutlook; filter?: PeopleFilter; onFilter?: (next: PeopleFilter) => void }) {
  const t = useT();
  const currency = useCurrency();
  const money = useMoneyFormat();
  const { open } = usePlace();
  const sides = (['owed', 'owe'] as const).filter((s) => outlook[s].totalMinor > 0);
  if (sides.length === 0) return null;
  const note = (side: DebtSide) => {
    const { most, people } = outlook[side];
    if (most === null) return undefined;
    const { href, onOpen } = open(most.contactId === null ? `deudas/${most.debtId}` : `personas/${most.contactId}`);
    return <a href={href} onClick={tap(onOpen)}>{people.length < 2 ? most.name : t(`contacts.most.${side}`, { amount: money(most.totalMinor), name: most.name })}</a>;
  };
  return (
    <SumBands>
      {sides.map((side) => (
        <SumBand
          key={side}
          label={sideWord(side, true)}
          way={side === 'owed' ? 'in' : 'out'}
          minor={outlook[side].totalMinor}
          currency={currency}
          parts={bandParts(outlook[side], t, (p) => <WhoMark contactId={p.contactId} name={p.name} />)}
          note={note(side)}
          pressed={filter?.side === side ? (filter.when ?? 'all') : null}
          {...(onFilter === undefined
            ? {}
            : {
                onPress: (part: string) => {
                  const when = part === 'all' ? null : (part as DueWhen);
                  // Otra vez lo mismo, lo quita.
                  onFilter(filter?.side === side && filter.when === when ? { side: null, when: null } : { side, when });
                },
              })}
        />
      ))}
    </SumBands>
  );
}
