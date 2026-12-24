// Una cuenta del catálogo: cómo se llama, su código y qué entra en ella. Sin id, una nueva.
import { Archive, ArchiveRestore } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { isDomainError, type CatalogAccount, type LedgerClass } from '../../../core';
import { useT } from '../../../i18n';
import { Button, ctrlEnterSaves, EmptyState, Field, FieldGroup, Input, List, ListItem, Select, SheetSave, Skeleton } from '../../../ui';
import { useArchiveAccount, useCreateAccount, useSaveAccount } from '../actions';
import { booksDefs, useBook } from '../data';
import { CLASSES } from '../model';
import { ledgerHref, openHref } from '../open';
import '../books.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { accountId } = useParams();
  const catalog = useBook(booksDefs.catalog(ws)).data;
  if (accountId === undefined) return <Form account={null} />;
  if (catalog === undefined) return <Skeleton rows={4} />;
  const account = catalog.accounts.find((a) => a.id === accountId);
  return account === undefined ? <EmptyState variant="no-results" message={t('errors.not_found')} rows={2} /> : <Form key={account.id} account={account} />;
}

function Form({ account }: { account: CatalogAccount | null }) {
  const t = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const sheet = useSheet();
  const go = useGo();
  const [cls, setClass] = useState<LedgerClass>(account?.class ?? 'expense');
  const [name, setName] = useState(account?.name ?? '');
  const [code, setCode] = useState(account?.code ?? '');
  /** Mientras nadie lo escriba, el que sigue en su clase. */
  const [own, setOwn] = useState(account !== null);
  const create = useCreateAccount();
  const save = useSaveAccount();
  const archive = useArchiveAccount();
  const sources = (useBook(booksDefs.links(ws)).data ?? []).filter((l) => l.active && l.target.accountId === account?.id);
  useEffect(() => {
    if (own) return;
    let alive = true;
    void cuadra.books.suggestCode(ws, { class: cls }).then((next) => { if (alive) setCode(next); });
    return () => { alive = false; };
  }, [own, cls, ws, cuadra]);

  const error = account === null ? create.error : save.error;
  const at = !isDomainError(error) ? null : error.code === 'name_required' ? 'name' : 'code';
  const wrong = (field: 'name' | 'code') => (error !== null && at === field ? { error: errorMessage(error, t) } : {});
  const done = { onSuccess: () => { sheet.setDirty(false); sheet.back(); }, onError: (e: unknown) => document.getElementById(isDomainError(e) && e.code === 'name_required' ? 'lb-name' : 'lb-code')?.focus() };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // Sin escribirlo, lo pone el núcleo: guardar antes de que llegue la propuesta no manda uno vacío ni el de otra clase.
    if (account === null) create.mutate({ workspaceId: ws, class: cls, name, ...(own ? { code } : {}) }, done);
    else save.mutate({ before: account, name, code }, done);
  };
  const links = sources.length === 0 ? null : openHref(ws, { type: 'links', source: 'option', ids: sources.map((l) => l.sourceId) });
  const ledger = account === null ? null : ledgerHref(ws, { accountIds: [account.id] });
  return (
    <form className="lb-form" onSubmit={submit} onKeyDown={ctrlEnterSaves} noValidate>
      <FieldGroup>
        <Field id="lb-name" lead label={t('books.chart.name')} {...wrong('name')}>
          <Input value={name} maxLength={80} autoComplete="off" autoFocus={account === null} onChange={(e) => { setName(e.target.value); sheet.setDirty(true); }} />
        </Field>
        {account !== null ? null : (
          <Field label={t('books.chart.class')} half>
            <Select value={cls} onChange={(c) => { setClass(c as LedgerClass); sheet.setDirty(true); }} options={CLASSES.map((c) => ({ value: c, label: t(`books.class.${c}`) }))} />
          </Field>
        )}
        <Field id="lb-code" label={t('books.col.code')} half={account === null} {...wrong('code')}>
          <Input className="num" value={code} maxLength={20} inputMode="decimal" autoComplete="off" onChange={(e) => { setCode(e.target.value); setOwn(true); sheet.setDirty(true); }} />
        </Field>
      </FieldGroup>
      {account === null || ledger === null ? null : (
        <List label={account.name}>
          {links === null ? null : (
            <div role="listitem">
              <ListItem wrap title={t('books.chart.into')} meta={sources.map((l) => l.label).join(', ')} href={hrefOf(links)} onOpen={() => go(links)} chevron />
            </div>
          )}
          <div role="listitem">
            <ListItem title={t('books.chart.ledger')} href={hrefOf(ledger)} onOpen={() => go(ledger)} chevron />
          </div>
        </List>
      )}
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={create.isPending || save.isPending}>
          {t(account === null ? 'books.chart.create' : 'books.chart.save')}
        </Button>
        {account === null ? null : account.archivedAt !== null ? (
          <Button variant="ghost" fullWidth icon={ArchiveRestore} loading={archive.isPending} onClick={() => archive.mutate({ account, archived: false })}>{t('books.chart.unarchive')}</Button>
        ) : account.locked ? null : (
          <Button variant="ghost" fullWidth icon={Archive} loading={archive.isPending} onClick={() => archive.mutate({ account, archived: true })}>{t('books.chart.archive')}</Button>
        )}
      </SheetSave>
    </form>
  );
}
