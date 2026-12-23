// En qué se fue y de dónde vino: el reparto del periodo por categoría, cuenta u otro campo.
import type { HomeCardProps } from '../../../app/registry/types';
import { useFields } from '../../../app/data/hooks';
import type { DashboardData, GroupBy } from '../../../core';
import { useT } from '../../../i18n';
import type { SelectOption } from '../../../ui';
import { Breakdown } from '../components/Breakdown';
import { periodFilter } from '../logic/period';
import { useHomeLinks } from '../useHomeModel';
import { useCardData, usePanel } from './data';
import '../home.css';

const dimensionValue = (g: GroupBy): string => (g.by === 'field' ? `field:${g.fieldId}` : g.by === 'account' ? 'account' : '');

export function Component({ layout }: HomeCardProps) {
  const home = useCardData(layout);
  return home === null ? null : <Split {...home} />;
}

function Split({ d, sel, today, measure, setParam }: NonNullable<ReturnType<typeof useCardData>> & { d: DashboardData }) {
  const t = useT();
  const fields = useFields();
  const links = useHomeLinks();
  const { prevName } = usePanel(d);
  const by = d.breakdown.groupBy;
  const accountName = new Map(d.accounts.map((a) => [a.id, a.name]));
  const dimensions: SelectOption[] = [
    ...(fields.data ?? []).filter((f) => f.type === 'list' && f.active).map((f) => ({ value: `field:${f.id}`, label: f.label })),
    { value: 'account', label: t('home.breakdown.account') },
  ];
  return (
    <Breakdown
      breakdown={d.breakdown}
      currency={d.currency}
      prevLabel={prevName}
      dimension={dimensionValue(by)}
      dimensions={dimensions}
      onDimension={(v) => setParam('d', v)}
      onMeasure={(v) => setParam('m', v === 'in' ? 'in' : null)}
      hrefFor={(key) => links.group(by, key, periodFilter(sel, today), measure === 'in' ? 'income' : 'expense')}
      labelFor={(g) => (by.by === 'account' && g.key !== null ? (accountName.get(g.key) ?? g.label) : g.label)}
    />
  );
}
