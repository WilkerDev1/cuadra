import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAccounts, useWorkspace } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import type { StatementView } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, IconButton, PageHeader } from '../../../ui';
import type { Desk } from './useDesk';

export const accountOf = (v: StatementView): string => `/e/${v.statement.workspaceId}/cuentas/${v.statement.accountId}`;

/** ‹ vuelve a la cuenta, se llegara de donde se llegara. */
export function Head({ title, to, actions }: { title: string; to: string; actions?: ReactNode }) {
  const t = useT();
  const go = useGo();
  return <PageHeader lead={<IconButton icon={ArrowLeft} label={t('reconciliation.back')} onClick={() => go(to)} />} title={title} {...(actions === undefined ? {} : { actions })} />;
}

/** Archivada la cuenta o el espacio, se ve y no se toca: cuál de los dos, o null. */
export function usePaused(view: StatementView | undefined): 'space' | 'account' | null {
  const account = useAccounts({ includeArchived: true }).data?.find((a) => a.id === view?.statement.accountId);
  const spaceArchived = useWorkspace().data?.archivedAt != null;
  return spaceArchived ? 'space' : account?.archivedAt != null ? 'account' : null;
}

export function Paused({ desk }: { desk: Desk }) {
  const t = useT();
  const go = useGo();
  if (desk.paused === null) return null;
  return (
    <Banner tone="info" {...(desk.paused === 'account' ? { action: <Button onClick={() => go(accountOf(desk.view))}>{t('reconciliation.paused.see')}</Button> } : {})}>
      {t(`reconciliation.paused.${desk.paused}`)}
    </Banner>
  );
}
