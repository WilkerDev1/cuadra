// Todas las veces que se contó o se concilió esta cuenta.
import { useParams } from 'react-router';
import { useT } from '../../../i18n';
import { EmptyState, Skeleton } from '../../../ui';
import { CheckList, useChecks } from '../components/checks';
import '../accounts.css';

export function Component() {
  const t = useT();
  const { accountId = '' } = useParams();
  const checks = useChecks(accountId);
  if (checks === undefined) return <Skeleton rows={6} />;
  if (checks.length === 0) return <EmptyState message={t('accounts.checks.empty')} />;
  return <CheckList checks={checks} label={t('accounts.checks.title')} />;
}
