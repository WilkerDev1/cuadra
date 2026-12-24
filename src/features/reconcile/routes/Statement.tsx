// Una conciliación: la mesa mientras está abierta y, terminada, lo mismo en lectura.
import { useEffect, useRef } from 'react';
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
  // Terminar y reabrir cambian la pantalla entera: quien iba con el teclado se queda en su título.
  const status = v?.statement.status;
  const before = useRef(status);
  useEffect(() => {
    const was = before.current;
    before.current = status;
    if (was === undefined || was === status) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === null || document.activeElement === document.body) document.querySelector<HTMLElement>('.rec h1')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [status]);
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
