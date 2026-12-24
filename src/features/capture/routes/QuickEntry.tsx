// /e/:wsId/nuevo?tipo=entrada|salida&cuenta=&desde=:txId  ·  /e/:wsId/nuevo?editar=:txId
// Decide qué formulario pintar y con qué datos: nuevo, duplicado (`desde`) o edición (`editar`, con las reglas de
// transferencias y saldos iniciales). El shell pone la hoja / el inspector.
import { isOpenAccount } from '../../../core';
import { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { useAskedFor, useSheet } from '../../../app/registry/sheet';
import { useT } from '../../../i18n';
import { useAccounts, useAuth, useFields, useFormSchema, useTransaction, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { linesOfDraft } from '../../../app/record/split';
import { clearSharedText, peekSharedText } from '../../../app/state/sharedText';
import type { Transaction } from '../../../core';
import { EntryForm } from '../components/EntryForm';
import { OpeningForm } from '../components/OpeningForm';
import { LoadError, Loading, NoAccounts, OtherWorkspace, VoidedNotice } from '../components/States';
import { TransferForm } from '../components/TransferForm';
import { useCurrency, useToday } from '../hooks';
import { exprFromMinor } from '../logic/amount';
import { categoryField, parseEntryParams, pickAccount, stateFromTransaction, type EntryParams } from '../logic/entry';
import { clearInbox, peekInbox } from '../logic/inbox';
import '../capture.css';

export function Component() {
  return <Entry key={useAskedFor()} />;
}

function Entry() {
  const [search] = useSearchParams();
  const ws = useWorkspaceId();
  const asked = parseEntryParams(search);
  // Con el aparato prestado solo se anota: ni se abre lo que ya hay ni se pasa dinero entre cuentas.
  const params = useAuth().lent === null ? asked : { ...asked, editId: null, fromTxId: null, contactId: null, kind: asked.kind === 'transfer' ? null : asked.kind };
  const t = useT();
  const { setTitle } = useSheet();
  const titleKey = params.editId !== null ? 'capture.entry.editTitle' : params.fromTxId !== null ? 'capture.entry.duplicateTitle' : 'capture.entry.newTitle';
  useEffect(() => {
    setTitle(t(titleKey));
    return () => setTitle(null);
  }, [setTitle, t, titleKey]);
  if (params.editId !== null) return <EditEntry id={params.editId} />;
  if (params.kind === 'transfer') {
    const q = new URLSearchParams();
    const monto = search.get('monto');
    if (monto !== null) q.set('monto', monto);
    if (params.accountId !== null) q.set('cuenta', params.accountId);
    return <Navigate to={`/e/${ws}/transferencia?${q.toString()}`} replace />;
  }
  if (params.fromTxId !== null) return <DuplicateEntry id={params.fromTxId} />;
  return <NewEntry params={params} monto={search.get('monto')} textMode={search.get('modo') === 'texto'} text={search.get('texto')} />;
}

function NewEntry({ params, monto, textMode, text }: { params: EntryParams; monto: string | null; textMode: boolean; text: string | null }) {
  const ws = useWorkspaceId();
  const today = useToday();
  const accounts = useAccounts();
  // Lo que trae otra pantalla o comparte otra app. Lo compartido se olvida cuando ya se leyó, no antes.
  const [delivered] = useState(() => peekInbox(ws, 'entry'));
  const [incoming] = useState(() => (delivered === null ? (peekSharedText() ?? text) : null));
  useEffect(() => clearInbox(delivered), [delivered]);
  const defaults = useCuadraQuery(queryDefs.captureDefaults(ws));
  const fields = useFields();
  if (accounts.isPending || defaults.isPending || (params.contactId !== null && fields.isPending)) return <Loading />;
  if (accounts.isError) return <LoadError error={accounts.error} onRetry={() => void accounts.refetch()} />;
  const accountId = pickAccount(accounts.data, [params.accountId, ...(defaults.data?.accountIds ?? [])]);
  if (accountId === null) return <NoAccounts />;
  const kind = params.kind === 'income' || params.kind === 'expense' ? params.kind : (defaults.data?.kind ?? 'expense');
  const expr = monto !== null && /^[0-9.+\-*]+$/.test(monto) ? monto : '';
  const contact = params.contactId === null ? undefined : fields.data?.find((f) => f.role === 'contact' && f.type === 'list');
  return (
    <EntryForm
      key={textMode ? 'texto' : 'campos'}
      initial={{ kind, accountId, expr, date: today, description: '', notes: '', values: contact === undefined ? {} : { [contact.id]: { type: 'list', optionId: params.contactId! } } }}
      accountSaid={params.accountId === accountId}
      quick={{ incoming, onIncomingRead: clearSharedText, reading: delivered, open: textMode }}
    />
  );
}

function DuplicateEntry({ id }: { id: string }) {
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const accounts = useAccounts({ includeArchived: true });
  const dup = useCuadraQuery({
    key: ['capture.duplicate', ws, id],
    tables: ['transactions', 'transaction_field_values', 'fields', 'field_options'],
    fn: (c) => c.transactions.duplicate(id),
  });
  const schema = useFormSchema(dup.data !== undefined && 'kind' in dup.data ? dup.data.kind : 'expense');
  if (dup.isPending || accounts.isPending || schema.isPending) return <Loading />;
  if (dup.isError) return <LoadError error={dup.error} onRetry={() => void dup.refetch()} />;
  const d = dup.data;
  const own = new Set((accounts.data ?? []).map((a) => a.id));
  if (!own.has('fromAccountId' in d ? d.fromAccountId : d.accountId)) return <OtherWorkspace />;
  if ('fromAccountId' in d) return <Navigate to={`/e/${ws}/transferencia?desde=${encodeURIComponent(id)}`} replace />;
  // Si la cuenta de origen ya está archivada, se propone otra activa.
  const accountId = pickAccount((accounts.data ?? []).filter((a) => isOpenAccount(a)), [d.accountId]);
  if (accountId === null) return <NoAccounts />;
  return (
    <EntryForm
      initial={{
        kind: d.kind,
        accountId,
        expr: exprFromMinor(d.amountMinor, currency.minorDigits),
        date: d.date,
        description: d.description,
        notes: d.notes ?? '',
        values: d.values ?? {},
        taxes: (d.taxes ?? []).map((x) => x.taxId),
      }}
      accountSaid
      {...('parts' in d ? { parts: linesOfDraft(d.parts, categoryField(schema.data?.fields ?? [])) } : {})}
    />
  );
}

function EditEntry({ id }: { id: string }) {
  const ws = useWorkspaceId();
  const tx = useTransaction(id);
  const accounts = useAccounts({ includeArchived: true });
  if (tx.isPending || accounts.isPending) return <Loading />;
  if (tx.isError) return <LoadError error={tx.error} onRetry={() => void tx.refetch()} />;
  if (tx.data.workspaceId !== ws) return <OtherWorkspace />;
  return <EditBody tx={tx.data} />;
}

function EditBody({ tx }: { tx: Transaction }) {
  const currency = useCurrency();
  if (tx.status === 'voided') return <VoidedNotice txId={tx.id} />;
  const expr = exprFromMinor(tx.amountMinor, currency.minorDigits);
  if (tx.kind === 'opening') return <OpeningForm original={tx} />;
  if (tx.kind === 'transfer') {
    const other = tx.counterpart?.accountId ?? null;
    const out = tx.direction === 'out';
    return (
      <TransferForm
        original={tx}
        initial={{
          fromId: out ? tx.accountId : other,
          toId: out ? other : tx.accountId,
          expr,
          date: tx.date,
          description: tx.description,
          notes: tx.notes,
        }}
      />
    );
  }
  return <EntryForm original={tx} initial={stateFromTransaction(tx, expr)} />;
}
