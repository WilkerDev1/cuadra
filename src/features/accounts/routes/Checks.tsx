// Todas las veces que se contó o se concilió esta cuenta. Sin ninguna, lo que se compara: lo que dice el libro y lo que hay.
import { Calculator, Scale } from 'lucide-react';
import { useParams } from 'react-router';
import { useAccounts, useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { Start } from '../../../app/registry/start';
import type { AccountWithBalance } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, EmptyState, Hole, LeafRows, Skeleton, StartLead } from '../../../ui';
import { CheckList, checkPath, useChecks } from '../components/checks';
import { checkOf } from '../logic/accounts';
import '../accounts.css';

export function Component() {
  const t = useT();
  const { accountId = '' } = useParams();
  const checks = useChecks(accountId);
  const accounts = useAccounts({ includeArchived: true }).data;
  if (checks === undefined || accounts === undefined) return <Skeleton rows={6} />;
  const account = accounts.find((a) => a.id === accountId);
  if (checks.length > 0) return <CheckList checks={checks} card={account?.type === 'card'} label={t('accounts.checks.title')} />;
  return account === undefined ? <EmptyState message={t('accounts.checks.empty')} /> : <First account={account} />;
}

/** La primera vez: el libro ya dice una cifra, falta la de verdad. */
function First({ account }: { account: AccountWithBalance }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const to = checkPath(ws, account);
  const cash = checkOf(account.type) === 'count';
  if (account.archivedAt !== null || account.heldFor !== undefined) return <EmptyState message={t('accounts.checks.empty')} />;
  return (
    <Start
      ask={t(cash ? 'accounts.checks.askCash' : 'accounts.checks.askBank')}
      said={t('accounts.checks.empty')}
      items={[]}
      lead={
        <StartLead label={t(cash ? 'accounts.action.countShort' : 'accounts.action.reconcile')} href={hrefOf(to)} onOpen={() => go(to)} tint={cash ? 2 : 8} icon={cash ? Calculator : Scale}>
          <LeafRows
            rows={[
              { id: 'book', title: t('accounts.checks.book'), amount: <AmountText minor={account.balanceMinor} currency={currency} neutral /> },
              { id: 'real', title: t(cash ? 'accounts.checks.counted' : 'accounts.checks.bank'), amount: <Hole symbol={currency.symbol ?? currency.code} /> },
            ]}
          />
        </StartLead>
      }
    />
  );
}
