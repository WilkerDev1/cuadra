// Una conciliación: la mesa mientras está abierta y, terminada, lo mismo en lectura.
import { useEffect, useRef } from 'react';
import { useParams } from 'react-router';
import { Pencil, Trash2 } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { Banner, Button, EmptyState, Menu, Skeleton } from '../../../ui';
import { Desk, type DeskHandle } from '../components/Desk';
import { Done, DoneExport } from '../components/Done';
import { accountOf, Head, usePaused } from '../components/Head';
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
  const shown = v !== undefined && v.statement.workspaceId === ws && v.statement.status !== 'discarded' ? v : null;
  const open = shown?.statement.status === 'open';
  const paused = usePaused(v);
  const desk = useRef<DeskHandle>(null);

  const account = v?.statement.workspaceId === ws ? `/e/${ws}/cuentas/${v.statement.accountId}` : null;
  const missing = v !== undefined || query.error?.code === 'not_found';
  const title =
    shown !== null
      ? t(open ? 'reconciliation.titleOf' : 'reconciliation.titleDone', { name: shown.accountName })
      : account === null || v === undefined
        ? t('reconciliation.title')
        : t('reconciliation.titleOf', { name: v.accountName });
  const actions =
    shown === null ? undefined : !open ? (
      <DoneExport view={shown} />
    ) : paused !== null ? undefined : (
      <Menu
        label={t('reconciliation.more')}
        items={[
          { id: 'fix', label: t('reconciliation.fix'), icon: Pencil, onSelect: () => desk.current?.fix() },
          { id: 'discard', label: t('reconciliation.discard'), icon: Trash2, tone: 'danger', onSelect: () => desk.current?.discard() },
        ]}
      />
    );
  return (
    <div className="rec">
      <Head title={title} to={shown !== null ? accountOf(shown) : (account ?? `/e/${ws}/cuentas`)} {...(actions === undefined ? {} : { actions })} />
      {shown !== null ? (
        open ? <Desk key={shown.statement.id} ref={desk} view={shown} /> : <Done key={shown.statement.id} view={shown} />
      ) : missing ? (
        <EmptyState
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
