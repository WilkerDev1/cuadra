// «¿Qué cortarías?»: se apaga lo que sobra y debajo sale cuánto es al año, donde no mueve la lista al aparecer. No cancela nada con nadie ni cambia ningún fijo.
import type { ReactNode } from 'react';
import { useCurrency } from '../../../app/data/hooks';
import type { Id, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Switch } from '../../../ui';
import { useWords } from './words';

export interface CutItem {
  id: Id;
  name: string;
  mark: ReactNode;
  monthlyMinor: Minor;
  yearlyMinor: Minor;
}

export function TryCut({ items, cut, onCut }: { items: readonly CutItem[]; cut: ReadonlySet<Id>; onCut: (cut: ReadonlySet<Id>) => void }) {
  const t = useT();
  const words = useWords();
  const currency = useCurrency();
  const saved = items.reduce((n, i) => (cut.has(i.id) ? n + i.yearlyMinor : n), 0);
  const turn = (id: Id) => (on: boolean) => {
    const next = new Set(cut);
    if (on) next.delete(id);
    else next.add(id);
    onCut(next);
  };
  return (
    <div className="up-cut">
      <ul className="up-cut__list" aria-label={t('upcoming.cut')}>
        {items.map((i) => (
          <li key={i.id} data-off={cut.has(i.id) || undefined}>
            {i.mark}
            <Switch label={i.name} description={t('upcoming.perMonth', { amount: words.money(i.monthlyMinor) })} checked={!cut.has(i.id)} onChange={turn(i.id)} />
          </li>
        ))}
      </ul>
      <p className="up-cut__sum" aria-live="polite">
        {saved === 0 ? null : <><span>{t('upcoming.cut.saved')}</span><AmountText minor={saved} currency={currency} size="l" neutral animate /></>}
      </p>
    </div>
  );
}
