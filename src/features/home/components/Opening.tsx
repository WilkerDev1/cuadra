// El libro empieza. La pizarra del saldo, en blanco o con lo primero escrito: un renglón por cuenta, con lo que hay o con el
// hueco para ponerlo. Debajo, los pocos movimientos en su hoja.
import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import type { HomeLayout } from '../../../app/registry/types';
import { useGo } from '../../../app/registry/navigation';
import { hrefOf } from '../../../app/registry/links';
import { useCanStart } from '../../../app/registry/start';
import { useToday } from '../../../app/state/day';
import { askOpening } from '../../../app/state/setupStep';
import type { AccountWithBalance, Currency, DashboardData } from '../../../core';
import { useT } from '../../../i18n';
import { formatDayHeader } from '../../../i18n/format';
import { ACCOUNT_ICON, AmountText, cx, LeafRows, MoneyNotes } from '../../../ui';
import { firstRows } from '../logic/young';
import { useCategoryField, useHomeLinks } from '../useHomeModel';
import { PaydayFigure, usePayday } from './Payday';
import { useRowMeta } from './Side';

/** Con más cuentas, las demás se ven en Cuentas. */
const ROWS = 5;
const untouched = (a: AccountWithBalance) => a.lastMovementDate === null;

export function OpeningSlab({ d, layout }: { d: DashboardData; layout: HomeLayout }) {
  const t = useT();
  const ws = useWorkspaceId();
  const links = useHomeLinks();
  const can = useCanStart() === true;
  const payday = usePayday();
  const written = d.accounts.filter((a) => !untouched(a));
  // Con una sola cuenta escrita todavía no hay total: la cifra es la suya y no se repite debajo.
  const only = written.length === 1 && d.balance.archivedMinor === 0 ? written[0]! : null;
  const until = layout === 'narrow' && !d.isEmpty && payday != null ? payday : null;
  const rows = until === null && only !== null ? d.accounts.filter((a) => a !== only) : d.accounts;
  return (
    <section className={cx(layout === 'narrow' ? 'home-mslab' : 'home-slab', 'home-open', d.isEmpty && 'home-open--blank')} aria-labelledby="home-open-h">
      <div className="home-open__main">
        {d.isEmpty ? (
          <h2 id="home-open-h" className="home-open__ask">{t('home.open.ask')}</h2>
        ) : until !== null ? (
          <PaydayFigure payday={until} balanceMinor={d.balance.totalMinor} currency={d.currency} id="home-open-h" />
        ) : (
          <>
            <h2 id="home-open-h" className="home-slab__label">{only === null ? t('home.balance.label') : <Link to={links.account(only.id)} className="home-open__only">{only.name}<ChevronRight aria-hidden="true" /></Link>}</h2>
            <AmountText minor={d.balance.totalMinor} size="hero" highlight animate onForest currency={d.currency} />
            <MoneyNotes todayMinor={d.balance.totalMinor} scheduledMinor={d.balance.scheduledMinor} archivedMinor={d.balance.archivedMinor} currency={d.currency} onForest />
          </>
        )}
      </div>
      {rows.length === 0 ? null : (
        <ul className="home-open__rows" aria-label={t('home.accounts.title')}>
          {rows.slice(0, ROWS).map((a) => <li key={a.id}><Slot account={a} currency={d.currency} blank={can && untouched(a)} /></li>)}
          {rows.length <= ROWS ? null : <li><Link to={`/e/${ws}/cuentas`} className="home-open__row home-open__rest ui-state">{t('home.open.rest', { n: rows.length - ROWS })}</Link></li>}
        </ul>
      )}
    </section>
  );
}

function Slot({ account: a, currency, blank }: { account: AccountWithBalance; currency: Currency; blank: boolean }) {
  const t = useT();
  const links = useHomeLinks();
  const Icon = ACCOUNT_ICON[a.type];
  const what = (
    <>
      <Icon aria-hidden="true" />
      <span className="home-open__name">{a.name}</span>
    </>
  );
  if (!blank) {
    return (
      <Link to={links.account(a.id)} className="home-open__row ui-state" aria-label={t('home.accounts.open', { name: a.name })}>
        {what}
        <AmountText minor={a.balanceMinor} size="m" onForest currency={currency} />
      </Link>
    );
  }
  return (
    <button type="button" className="home-open__row ui-state" aria-label={t(a.type === 'card' ? 'home.open.owe' : 'home.open.have', { name: a.name })} onClick={() => askOpening(a)}>
      {what}
      <span className="home-open__hole" aria-hidden="true">{currency.symbol ?? currency.code}</span>
    </button>
  );
}

/** Los primeros movimientos, escritos en la hoja. Cuánto se abrió en cada cuenta ya lo dice la pizarra. */
export function FirstMovements({ d }: { d: DashboardData }) {
  const t = useT();
  const go = useGo();
  const today = useToday();
  const links = useHomeLinks();
  const category = useCategoryField();
  const meta = useRowMeta(d.accounts, category);
  const rows = firstRows(d.recent);
  if (rows.length === 0) return null;
  return (
    <section className="home-leaf" aria-labelledby="home-leaf-h">
      <h2 id="home-leaf-h" className="t-title-lg">{t('home.recent.title')}</h2>
      <LeafRows
        label={t('home.recent.title')}
        blank={Math.max(0, 3 - rows.length)}
        rows={rows.map((r) => ({
          id: r.id,
          title: r.description === '' ? t(`ui.kind.${r.kind}`) : r.description,
          meta: [formatDayHeader(r.date, today), ...meta(r)].join(' · '),
          amount: <AmountText minor={r.amountMinor} kind={r.kind} size="row" currency={d.currency} />,
          href: hrefOf(links.tx(r.id)),
          onOpen: () => go(links.tx(r.id)),
        }))}
      />
    </section>
  );
}
