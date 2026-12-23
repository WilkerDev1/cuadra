// Una cuenta del catálogo: cómo se llama, su código y qué entra en ella. Sin id, una nueva.
import { Archive, ArchiveRestore } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useSheet } from '../../../app/registry/sheet';
import { isDomainError, type CatalogAccount, type LedgerClass } from '../../../core';
import { useT } from '../../../i18n';
import { Button, EmptyState, Field, Input, Select, SheetSave, Skeleton } from '../../../ui';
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
    if (account === null) create.mutate({ workspaceId: ws, class: cls, name, code }, done);
    else save.mutate({ before: account, name, code }, done);
  };
  const links = sources.length === 0 ? null : openHref(ws, { type: 'links', source: 'option', ids: sources.map((l) => l.sourceId) });
  return (
    <form className="lb-form" onSubmit={submit}>
      {account !== null ? null : (
        <Field label={t('books.chart.class')}>
          <Select value={cls} onChange={(c) => { setClass(c as LedgerClass); sheet.setDirty(true); }} options={CLASSES.map((c) => ({ value: c, label: t(`books.class.${c}`) }))} />
        </Field>
      )}
      <Field id="lb-name" label={t('books.chart.name')} {...wrong('name')}>
        <Input value={name} maxLength={80} autoComplete="off" onChange={(e) => { setName(e.target.value); sheet.setDirty(true); }} />
      </Field>
      <Field id="lb-code" label={t('books.col.code')} {...wrong('code')}>
        <Input className="num" value={code} maxLength={20} inputMode="decimal" autoComplete="off" onChange={(e) => { setCode(e.target.value); setOwn(true); sheet.setDirty(true); }} />
      </Field>
      {account === null ? null : (
        <>
          {links === null ? null : (
            <section className="lb-into">
              <h3 className="t-title-md">{t('books.chart.into')}</h3>
              <p>{sources.map((l) => l.label).join(', ')}</p>
              <Link className="ui-btn ui-btn--ghost" to={links} viewTransition>{t('books.chart.change')}</Link>
            </section>
          )}
          <div className="lb-actions">
            <Link className="ui-btn ui-btn--secondary" to={ledgerHref(ws, { accountIds: [account.id] })} viewTransition>{t('books.chart.ledger')}</Link>
            {account.archivedAt !== null ? (
              <Button icon={ArchiveRestore} loading={archive.isPending} onClick={() => archive.mutate({ account, archived: false })}>{t('books.chart.unarchive')}</Button>
            ) : account.locked ? null : (
              <Button icon={Archive} loading={archive.isPending} onClick={() => archive.mutate({ account, archived: true })}>{t('books.chart.archive')}</Button>
            )}
          </div>
        </>
      )}
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={create.isPending || save.isPending}>
          {t(account === null ? 'books.chart.create' : 'books.chart.save')}
        </Button>
      </SheetSave>
    </form>
  );
}
