// La página de una cuenta: cuánto hay, cómo se comprueba, lo que vive en ella y su libro.
import { Archive, ArrowLeft, CalendarClock, Pencil, RotateCcw } from 'lucide-react';
import { useParams } from 'react-router';
import { useAccounts, useBalanceSeries, useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { entityIcon, entityPath } from '../../../app/registry/entities';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { addDays, type AccountWithBalance } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, HeroAmount, IconButton, List, ListItem, Menu, MoneyNotes, PageHeader, Skeleton, Sparkline, type MenuItem } from '../../../ui';
import { useArchive } from '../components/archive';
import { CardBill } from '../components/CardBill';
import { checkPath, CheckList, useChecks } from '../components/checks';
import { AccountMovements } from '../components/Movements';
import { checkOf } from '../logic/accounts';
import '../accounts.css';

const TREND_DAYS = 90;
const CHECKS_SHOWN = 3;

export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const archive = useArchive();
  const { accountId = '' } = useParams();
  const accounts = useAccounts({ includeArchived: true });
  const account = accounts.data?.find((a) => a.id === accountId);
  const base = `/e/${ws}/cuentas/${accountId}`;
  // La que guarda el dinero de un san no se edita ni se archiva: se lleva desde el san.
  const menu: MenuItem[] = account === undefined || account.heldFor !== undefined ? [] : [
    { id: 'edit', label: t('accounts.action.edit'), icon: Pencil, onSelect: () => go(`${base}/editar`) },
    ...(account.type === 'card' ? [{ id: 'terms', label: t('accounts.action.terms'), icon: CalendarClock, onSelect: () => go(`${base}/corte`) }] : []),
    account.archivedAt !== null
      ? { id: 'restore', label: t('accounts.action.unarchive'), icon: RotateCcw, onSelect: () => archive.restore(account) }
      : { id: 'archive', label: t('accounts.action.archive'), icon: Archive, onSelect: () => archive.start(account) },
  ];

  return (
    <div className={account === undefined ? 'acc' : 'acc acc-page'}>
      <PageHeader
        lead={<IconButton icon={ArrowLeft} label={t('accounts.back')} onClick={() => go(`/e/${ws}/cuentas`)} />}
        title={account?.name ?? t('accounts.one')}
        {...(menu.length === 0 ? {} : { actions: <Menu label={t('accounts.more')} items={menu} /> })}
      />
      {account !== undefined ? (
        <Account key={account.id} account={account} archive={archive} />
      ) : accounts.isPending ? (
        <Skeleton rows={8} />
      ) : accounts.isError ? (
        <Banner tone="error" title={t('accounts.error.load')} action={<Button onClick={() => void accounts.refetch()}>{t('accounts.retry')}</Button>} />
      ) : (
        <Banner tone="info">{t('accounts.page.missing')}</Banner>
      )}
    </div>
  );
}

function Account({ account, archive }: { account: AccountWithBalance; archive: ReturnType<typeof useArchive> }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const { id, type } = account;
  const base = `/e/${ws}/cuentas/${id}`;
  const archived = account.archivedAt !== null;
  const isCard = type === 'card';
  const standing = useCuadraQuery(queryDefs.accountsOverview(ws)).data?.accounts.find((s) => s.accountId === id);
  const trend = useBalanceSeries({ accountIds: [id], period: { from: addDays(today, 1 - TREND_DAYS), to: today }, unit: 'day' }).data?.map((p) => p.balanceMinor);
  const owes = (useCuadraQuery({ ...queryDefs.card(ws, id), enabled: isCard }).data?.bill?.leftMinor ?? 0) > 0;
  const goals = useCuadraQuery(queryDefs.goals(ws, { accountId: id })).data ?? [];
  const checks = useChecks(id) ?? [];
  const check = checkOf(type);
  const checkTo = checkPath(ws, account);
  const short = standing?.shortMinor ?? 0;
  // La que guarda el dinero de un san no se edita ni se archiva: se lleva desde el san.
  const held = account.heldFor !== undefined;
  // Sin un solo movimiento no hay saldo que enseñar, ni que contar ni que pasar: la pantalla pregunta qué anotar primero.
  const untouched = !archived && !held && account.lastMovementDate === null;
  const san = useCuadraQuery({ ...queryDefs.sans(ws, { includeClosed: true }), enabled: held }).data?.find((s) => s.accountId === id);
  const sanPath = san === undefined ? null : entityPath(ws, 'san', san.id);

  const meta = [
    ...(account.reservedMinor === 0 || account.availableMinor === null ? [] : [t('accounts.available', { amount: money(account.availableMinor) }), t('accounts.reserved', { amount: money(account.reservedMinor) })]),
    ...(short === 0 ? [] : [t('accounts.note.short', { amount: money(short) })]),
  ];
  const moved = trend !== undefined && trend.some((v) => v !== trend[0]);

  return (
    <>
      {archived ? (
        <Banner
          tone="info"
          title={t('accounts.page.archived')}
          action={
            <Button loading={archive.restoring} onClick={() => archive.restore(account)}>
              {t('accounts.action.unarchive')}
            </Button>
          }
        >
          {t('accounts.page.archivedBody')}
        </Banner>
      ) : null}
      {untouched ? null : (
        <HeroAmount label={t(isCard && account.balanceMinor < 0 ? 'accounts.page.owed' : 'accounts.page.balance')} minor={isCard ? Math.abs(account.balanceMinor) : account.balanceMinor} currency={currency} {...(meta.length === 0 ? {} : { meta: meta.join(' · ') })}>
          {account.scheduledMinor === 0 && !moved ? undefined : (
            <div className="acc-hero">
              {moved ? <Sparkline values={trend} label={t('accounts.page.trend')} width={200} height={48} onForest /> : null}
              <MoneyNotes todayMinor={account.balanceMinor} scheduledMinor={account.scheduledMinor} currency={currency} onForest />
            </div>
          )}
        </HeroAmount>
      )}
      {sanPath === null ? null : (
        <div className="acc-actions">
          <Button size="lg" variant="filled" onClick={() => go(sanPath)}>
            {t('accounts.action.san')}
          </Button>
        </div>
      )}
      {archived || held || untouched ? null : (
        <div className="acc-actions">
          <Button size="lg" variant={owes ? 'secondary' : 'filled'} onClick={() => go(checkTo)}>
            {t(check === 'count' ? 'accounts.action.countShort' : standing?.openStatementId == null ? 'accounts.action.reconcile' : 'accounts.action.resume')}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => go(`/e/${ws}/transferencia?cuenta=${id}`)}>
            {t('accounts.action.transfer')}
          </Button>
        </div>
      )}
      <div className="acc-cols">
        {!isCard && goals.length === 0 && checks.length === 0 ? null : (
          <div className="acc-side">
            {isCard ? <CardBill accountId={id} /> : null}
            {goals.length === 0 ? null : (
              <section className="acc-part" aria-labelledby="acc-goals">
                <h2 id="acc-goals" className="t-title-lg">
                  {t('accounts.page.goals')}
                </h2>
                <List label={t('accounts.page.goals')}>
                  {goals.map((g) => {
                    const to = entityPath(ws, 'goal', g.id);
                    return (
                      <div role="listitem" key={g.id}>
                        <ListItem
                          icon={entityIcon('goal')}
                          title={g.name}
                          {...(g.targetMinor === null ? {} : { meta: t('accounts.page.goalOf', { amount: money(g.targetMinor) }) })}
                          trailing={<AmountText minor={g.savedMinor} currency={currency} neutral />}
                          {...(to === null ? {} : { href: hrefOf(to), onOpen: () => go(to) })}
                        />
                      </div>
                    );
                  })}
                </List>
              </section>
            )}
            {checks.length === 0 ? null : (
              <section className="acc-part" aria-labelledby="acc-checks">
                <div className="acc-part__head">
                  <h2 id="acc-checks" className="t-title-lg">
                    {t('accounts.checks.title')}
                  </h2>
                  {checks.length > CHECKS_SHOWN ? (
                    <a className="acc-link" href={hrefOf(`${base}/comprobaciones`)}>
                      {t('accounts.page.checksAll')}
                    </a>
                  ) : null}
                </div>
                <CheckList checks={checks.slice(0, CHECKS_SHOWN)} card={type === 'card'} label={t('accounts.checks.title')} />
              </section>
            )}
          </div>
        )}
        <AccountMovements account={account} />
      </div>
      {archive.dialog}
    </>
  );
}
