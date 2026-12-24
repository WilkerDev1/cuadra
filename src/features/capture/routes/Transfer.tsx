// /e/:wsId/transferencia?cuenta=&desde=:txId — Transferencia nueva o duplicada (P-08).
import { isOpenAccount } from '../../../core';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useAccounts, useWorkspaceId } from '../../../app/data/hooks';
import { bornWith, useProposed } from '../../../app/proposals/useProposed';
import { useAskedFor } from '../../../app/registry/sheet';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useT } from '../../../i18n';
import { LoadError, Loading, NoAccounts, OtherWorkspace } from '../components/States';
import { TransferForm } from '../components/TransferForm';
import { captureDefs } from '../data';
import { useCurrency, useToday } from '../hooks';
import { exprFromMinor } from '../logic/amount';
import { clearInbox, peekInbox } from '../logic/inbox';
import { defaultPair, openingPair } from '../logic/transfer';
import '../capture.css';

export function Component() {
  return <Transfer key={useAskedFor()} />;
}

function Transfer() {
  const t = useT('capture');
  const [search] = useSearchParams();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const accounts = useAccounts({ includeArchived: true });
  const fromTx = search.get('desde');
  const [delivered] = useState(() => peekInbox(ws, 'transfer'));
  useEffect(() => clearInbox(delivered), [delivered]);
  const dup = useCuadraQuery({ ...captureDefs.duplicate(ws, fromTx ?? ''), enabled: fromTx !== null });
  const defaults = useCuadraQuery(queryDefs.captureDefaults(ws));
  const { pending, proposed, onSaved } = useProposed();
  if (accounts.isPending || defaults.isPending || pending || (fromTx !== null && dup.isPending)) return <Loading />;
  if (accounts.isError) return <LoadError error={accounts.error} onRetry={() => void accounts.refetch()} />;
  if (fromTx !== null && dup.isError) return <LoadError error={dup.error} onRetry={() => void dup.refetch()} />;
  const active = accounts.data.filter((a) => isOpenAccount(a));
  if (active.length < 2) return <NoAccounts message={t('state.needTwo')} />;

  const d = dup.data;
  if (d !== undefined && !accounts.data.some((a) => a.id === ('fromAccountId' in d ? d.fromAccountId : d.accountId))) return <OtherWorkspace />;
  if (d !== undefined && 'fromAccountId' in d) {
    const pair = defaultPair(accounts.data, d.fromAccountId, d.toAccountId);
    return (
      <TransferForm
        initial={{ fromId: pair.fromId, toId: pair.toId, expr: exprFromMinor(d.amountMinor, currency.minorDigits), date: d.date, description: d.description, notes: d.notes ?? '' }}
      />
    );
  }
  const asked = proposed?.things[0];
  if (proposed != null && asked?.minor != null) {
    const pair = defaultPair(accounts.data, asked.accountId, asked.toAccountId);
    return (
      <TransferForm
        initial={{ fromId: pair.fromId, toId: pair.toId, expr: exprFromMinor(asked.minor, currency.minorDigits), date: asked.date ?? today, description: asked.title, notes: bornWith(proposed, asked.entityId ?? '').notes }}
        onSaved={onSaved}
      />
    );
  }
  const monto = search.get('monto');
  const pair = openingPair(accounts.data, { from: search.get('cuenta'), to: search.get('hacia'), usual: defaults.data?.accountIds[0] ?? null });
  return (
    <TransferForm
      reading={delivered}
      initial={{ fromId: pair.fromId, toId: pair.toId, expr: monto !== null && /^[0-9.+\-*]+$/.test(monto) ? monto : '', date: today, description: '', notes: '' }}
    />
  );
}
