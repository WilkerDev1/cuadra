// /e/:wsId/nuevo?tipo=entrada|salida&cuenta=&desde=:txId  ·  /e/:wsId/nuevo?editar=:txId  ·  con &propuesta=:id, lo que propone una IA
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
import { PROPOSAL_PARAM } from '../../../app/proposals/edit';
import { bornWith, proposedValues, useProposed, type Proposed } from '../../../app/proposals/useProposed';
import { linesOfDraft } from '../../../app/record/split';
import { forgetFile, peekFile } from '../../../app/state/openedFile';
import { clearSharedText, isPhoto, peekSharedText } from '../../../app/state/sharedText';
import type { FieldValues, Transaction } from '../../../core';
import { EntryForm } from '../components/EntryForm';
import { captureDefs } from '../data';
import { OpeningForm } from '../components/OpeningForm';
import { LoadError, Loading, NoAccounts, OtherWorkspace, VoidedNotice } from '../components/States';
import { TransferForm } from '../components/TransferForm';
import { useCurrency, useKeypadMode, useToday } from '../hooks';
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
  const lent = useAuth().lent !== null;
  const params = !lent ? asked : { ...asked, editId: null, fromTxId: null, contactId: null, kind: asked.kind === 'transfer' ? null : asked.kind };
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
  if (!lent && search.has(PROPOSAL_PARAM)) return <ProposedEntry params={params} />;
  return <NewEntry params={params} monto={search.get('monto')} textMode={search.get('modo') === 'texto'} text={search.get('texto')} />;
}

function NewEntry({ params, monto, textMode, text }: { params: EntryParams; monto: string | null; textMode: boolean; text: string | null }) {
  const ws = useWorkspaceId();
  const today = useToday();
  const accounts = useAccounts();
  // Lo que trae otra pantalla o comparte otra app. Lo compartido se olvida cuando ya se leyó, no antes.
  const [delivered] = useState(() => peekInbox(ws, 'entry'));
  const [incoming] = useState(() => (delivered === null ? (peekSharedText() ?? text) : null));
  // Una foto compartida, o el papel que Traer no pudo leer.
  const [file] = useState(() => {
    const left = peekFile();
    return left !== null && (isPhoto(left) || left.type === 'application/pdf' || /\.pdf$/i.test(left.name)) ? left : null;
  });
  useEffect(() => clearInbox(delivered), [delivered]);
  useEffect(() => forgetFile(file), [file]);
  const defaults = useCuadraQuery(queryDefs.captureDefaults(ws));
  const fields = useFields();
  // En escritorio los campos van a la vista: si llegan después, empujan el botón de anotar y el clic se pierde.
  const keypad = useKeypadMode();
  const expense = useFormSchema('expense');
  const income = useFormSchema('income');
  if (accounts.isPending || defaults.isPending || (params.contactId !== null && fields.isPending) || (!keypad && (expense.isPending || income.isPending))) return <Loading />;
  if (accounts.isError) return <LoadError error={accounts.error} onRetry={() => void accounts.refetch()} />;
  const accountId = pickAccount(accounts.data, [params.accountId, ...(defaults.data?.accountIds ?? [])]);
  if (accountId === null) return <NoAccounts />;
  const usual = defaults.data?.kind ?? 'expense';
  const asked = params.kind === 'income' || params.kind === 'expense' ? params.kind : null;
  // Nacida de un papel, lo que se anota es casi siempre una salida: el tipo que más se usa no dice nada de él.
  const kind = asked ?? (file !== null ? 'expense' : usual);
  const expr = monto !== null && /^[0-9.+\-*]+$/.test(monto) ? monto : '';
  const contact = params.contactId === null ? undefined : fields.data?.find((f) => f.role === 'contact' && f.type === 'list');
  return (
    <EntryForm
      key={textMode ? 'texto' : 'campos'}
      initial={{ kind, accountId, expr, date: today, description: '', notes: '', values: contact === undefined ? {} : { [contact.id]: { type: 'list', optionId: params.contactId! } } }}
      accountSaid={params.accountId === accountId}
      // El botón «Anotar» también pone el tipo en la dirección: si es el de siempre, nadie lo ha elegido.
      kindSaid={asked !== null && asked !== usual}
      quick={{ incoming, onIncomingRead: clearSharedText, reading: delivered, file, open: textMode }}
    />
  );
}

/** Lo que propone una IA, en el formulario de siempre. Si ya no espera, uno en blanco. */
function ProposedEntry({ params }: { params: EntryParams }) {
  const currency = useCurrency();
  const today = useToday();
  const accounts = useAccounts();
  const { pending, proposed, onSaved } = useProposed();
  const thing = proposed?.things[0];
  const schema = useFormSchema(thing?.kind === 'income' ? 'income' : 'expense');
  if (pending || accounts.isPending || schema.isPending) return <Loading />;
  if (accounts.isError) return <LoadError error={accounts.error} onRetry={() => void accounts.refetch()} />;
  if (proposed == null || thing === undefined || thing.minor === null) return <NewEntry params={params} monto={null} textMode={false} text={null} />;
  const accountId = pickAccount(accounts.data, [thing.accountId]);
  if (accountId === null) return <NoAccounts />;
  const { notes, taxes } = bornWith(proposed, thing.parts[0]?.id ?? thing.entityId ?? '');
  // De una compra con partes, lo que dicen todas es de la compra.
  const values: FieldValues = Object.fromEntries(Object.entries(thing.values).filter(([id, v]) => thing.parts.every((p) => JSON.stringify(p.values[id]) === JSON.stringify(v))));
  return (
    <EntryForm
      initial={{ kind: thing.kind === 'income' ? 'income' : 'expense', accountId, expr: exprFromMinor(thing.minor, currency.minorDigits), date: thing.date ?? today, description: thing.title, notes, values, taxes }}
      accountSaid
      kindSaid
      {...(thing.parts.length === 0 ? {} : { parts: linesOfDraft(thing.parts.map((p) => ({ amountMinor: p.minor, values: p.values })), categoryField(schema.data?.fields ?? [])) })}
      onSaved={onSaved}
    />
  );
}

function DuplicateEntry({ id }: { id: string }) {
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const accounts = useAccounts({ includeArchived: true });
  const dup = useCuadraQuery(captureDefs.duplicate(ws, id));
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
  const { pending, proposed, onSaved } = useProposed();
  if (tx.isPending || accounts.isPending || pending) return <Loading />;
  if (tx.isError) return <LoadError error={tx.error} onRetry={() => void tx.refetch()} />;
  if (tx.data.workspaceId !== ws) return <OtherWorkspace />;
  return <EditBody tx={tx.data} proposed={proposed} onSaved={onSaved} />;
}

/** Cómo quedaría con lo que propone una IA. El formulario compara con lo guardado: solo cambia lo que de verdad cambia. */
function withProposed(tx: Transaction, proposed: Proposed): Transaction {
  const now = <T,>(path: string, was: T): T => { const v = proposed.changeOf(tx.id, path); return v === undefined ? was : (v as T); };
  return {
    ...tx,
    kind: now('kind', tx.kind),
    accountId: proposed.things[0]?.accountId ?? tx.accountId,
    amountMinor: now('amount_minor', tx.amountMinor),
    date: now('date', tx.date),
    description: now('description', tx.description),
    notes: now('notes', tx.notes),
    values: proposedValues(proposed, tx.id, tx.values),
  };
}

function EditBody({ tx, proposed, onSaved }: { tx: Transaction; proposed: Proposed | null; onSaved: () => void }) {
  const currency = useCurrency();
  if (tx.status === 'voided') return <VoidedNotice txId={tx.id} />;
  const next = proposed === null ? tx : withProposed(tx, proposed);
  const expr = exprFromMinor(next.amountMinor, currency.minorDigits);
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
          date: next.date,
          description: next.description,
          notes: next.notes,
        }}
        onSaved={onSaved}
      />
    );
  }
  return <EntryForm original={tx} initial={stateFromTransaction(next, expr)} onSaved={onSaved} />;
}
