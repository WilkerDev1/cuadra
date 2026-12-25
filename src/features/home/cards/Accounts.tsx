import type { HomeCardProps } from '../../../app/registry/types';
import { AccountsStrip } from '../components/AccountsStrip';
import { AccountsList } from '../components/Side';
import { tail } from '../logic/chart';
import { useHomeLinks } from '../useHomeModel';
import { useCardData } from './data';
import '../home.css';

/** En el móvil, fichas que se deslizan con sus últimos treinta días; en el panel, la lista con su total. */
export function Component({ layout }: HomeCardProps) {
  const links = useHomeLinks();
  const d = useCardData(layout)?.d;
  if (d === undefined) return null;
  if (layout === 'wide') return <AccountsList accounts={d.accounts} series={d.series.byAccount} currency={d.currency} hrefFor={links.account} totalMinor={d.balance.totalMinor} />;
  const series = Object.fromEntries(Object.entries(d.series.byAccount).map(([id, v]) => [id, tail(v, 30)]));
  return <AccountsStrip accounts={d.accounts} series={series} currency={d.currency} hrefFor={links.account} />;
}
