// La tarjeta de Personas en Inicio: lo que te deben y lo que debes. Quién y cuándo venció lo dice lo que pide atención.
import { useCurrency, useMoneyFormat } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import type { HomeCardProps } from '../../../app/registry/types';
import { useT } from '../../../i18n';
import { AmountText, List, ListItem } from '../../../ui';
import { usePlace } from '../use';
import '../people.css';

export function Component({ workspaceId }: HomeCardProps) {
  const t = useT();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const { open } = usePlace();
  const totals = useCuadraQuery(queryDefs.contacts(workspaceId)).data?.totals;
  if (totals === undefined || (totals.owedMinor === 0 && totals.oweMinor === 0)) return null;
  const sides = [
    { side: 'owed', minor: totals.owedMinor, late: totals.owedOverdueMinor },
    { side: 'owe', minor: totals.oweMinor, late: totals.oweOverdueMinor },
  ] as const;
  return (
    <section className="ppl-home" aria-labelledby="ppl-home-h">
      <h2 id="ppl-home-h" className="t-title-lg">{t('contacts.title')}</h2>
      <List label={t('contacts.title')}>
        {sides.filter((s) => s.minor > 0).map((s) => (
          <ListItem
            key={s.side}
            title={t(`contacts.side.${s.side}.many`)}
            trailing={<AmountText minor={s.minor} currency={currency} neutral />}
            {...(s.late > 0 ? { trailingMeta: <span className="ppl-late">{t('contacts.overdue', { amount: money(s.late) })}</span> } : {})}
            {...open(`personas?lado=${s.side}`)}
          />
        ))}
      </List>
    </section>
  );
}
