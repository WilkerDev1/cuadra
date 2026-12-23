// Una conciliación: la mesa mientras está abierta y, terminada, lo mismo en lectura.
import { useParams } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { Banner, Button, EmptyState, Skeleton } from '../../../ui';
import { Desk } from '../components/Desk';
import { Done } from '../components/Done';
import { Head } from '../components/Head';
import '../reconcile.css';

export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const { statementId = '' } = useParams();
  const query = useCuadraQuery(queryDefs.statement(ws, statementId));
  const v = query.data;
  if (v !== undefined && v.statement.workspaceId === ws && v.statement.status !== 'discarded') return v.statement.status === 'open' ? <Desk key={v.statement.id} view={v} /> : <Done key={v.statement.id} view={v} />;

  const account = v?.statement.workspaceId === ws ? `/e/${ws}/cuentas/${v.statement.accountId}` : null;
  const missing = v !== undefined || query.error?.code === 'not_found';
  return (
    <div className="rec">
      <Head title={account === null || v === undefined ? t('reconciliation.title') : t('reconciliation.titleOf', { name: v.accountName })} to={account ?? `/e/${ws}/cuentas`} />
      {missing ? (
        <EmptyState
          variant="no-results"
          message={t(account === null ? 'reconciliation.missing' : 'reconciliation.discarded')}
          {...(account === null ? {} : { action: <Button onClick={() => go(`${account}/conciliar`)}>{t('reconciliation.again')}</Button> })}
        />
      ) : query.isError ? (
        <Banner tone="error" title={t('reconciliation.failed')} action={<Button onClick={() => void query.refetch()}>{t('reconciliation.retry')}</Button>} />
      ) : (
        <Skeleton rows={8} />
      )}
    </div>
  );
}
