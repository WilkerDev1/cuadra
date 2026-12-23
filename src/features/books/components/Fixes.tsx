import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { useBreakpoint } from '../../../app/state/breakpoint';
import type { BooksCheck, Id, IsoDate } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, Field } from '../../../ui';
import { useCreateAccount, useLink } from '../actions';
import { booksDefs, useBook } from '../data';
import { accountsFor, fixesOf, type Fix } from '../model';
import { looseMovementsHref, openHref } from '../open';
import { AccountPicker } from './AccountPicker';

/** Lo que falta por clasificar, con el arreglo en el sitio. Al arreglarlo desaparece y sale lo siguiente. */
export function Fixes({ check, all: every = false }: { check: BooksCheck; /** Sin recortar: la pantalla es de esto. */ all?: boolean }) {
  const t = useT();
  const [all, setAll] = useState(every);
  // Lo primero no es que sea lo único: en el teléfono, uno a la vista y los demás a un toque.
  const shown = useBreakpoint() === 'compact' ? 1 : 3;
  const fixes = fixesOf(check);
  if (fixes.length === 0) return null;
  const rest = fixes.length - shown;
  return (
    <section className="lb-fixes" aria-labelledby="lb-fixes">
      <h3 id="lb-fixes" className="t-title-md">
        {t('books.fix.title')}
        <span className="lb-count num">{fixes.length}</span>
      </h3>
      <ul>
        {(all ? fixes : fixes.slice(0, shown)).map((f) => <FixRow key={f.key} fix={f} asOf={check.asOf} />)}
      </ul>
      {all || rest <= 0 ? null : <Button variant="ghost" onClick={() => setAll(true)}>{t('books.fix.more', { n: rest })}</Button>}
    </section>
  );
}

function FixRow({ fix: { code, item }, asOf }: { fix: Fix; asOf: IsoDate }) {
  const t = useT();
  const ws = useWorkspaceId();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const catalog = useBook(booksDefs.catalog(ws)).data;
  if (code === 'category_unlinked') {
    const text = t('books.fix.category_unlinked', { label: item.label, amount: money(item.minor), n: item.count });
    return (
      <li className="lb-fix lb-fix--pick">
        <p>
          <Link className="lb-open" to={openHref(ws, item.open) ?? ''} viewTransition>{text}</Link>
        </p>
        <PickAccount optionId={item.id} label={item.label} />
      </li>
    );
  }
  const loose = code === 'unclassified_movements' ? (catalog?.accounts.find((a) => a.id === item.id)?.systemKey === 'unclassified_in' ? 'in' : 'out') : null;
  const href = loose === null ? openHref(ws, item.open) : looseMovementsHref(ws, loose, asOf);
  const body = (
    <>
      <span>
        {loose === null ? item.label : t(`books.fix.loose.${loose}`, { n: item.count })}
        <small>{t(`books.fix.${code}`)}</small>
      </span>
      <AmountText minor={item.minor} currency={currency} neutral />
      {href === null ? null : <ChevronRight aria-hidden="true" />}
    </>
  );
  return (
    <li className="lb-fix">
      {href === null ? <p className="lb-fix__row">{body}</p> : <Link className="lb-fix__row ui-state" to={href} viewTransition>{body}</Link>}
    </li>
  );
}

/** «¿A qué cuenta va?», en el sitio. Se puede crear una cuenta de gasto o de ingreso con el nombre escrito. */
function PickAccount({ optionId, label }: { optionId: Id; label: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const catalog = useBook(booksDefs.catalog(ws)).data;
  const link = useBook(booksDefs.links(ws)).data?.find((l) => l.sourceId === optionId && l.how === 'none');
  const save = useLink();
  const create = useCreateAccount();
  if (catalog === undefined || link === undefined) return null;
  const go = (ledgerAccountId: Id) => save.mutate({ workspaceId: ws, source: link.source, sourceId: optionId, ledgerAccountId, previous: null });
  return (
    <Field label={<>{t('books.fix.where')}<span className="visually-hidden"> {label}</span></>} className="lb-fix__pick">
      <AccountPicker
        accounts={accountsFor(catalog, link.source)}
        value={null}
        placeholder={t('books.fix.placeholder')}
        onChange={go}
        onCreate={(name) => create.mutate({ workspaceId: ws, class: link.source === 'option_in' ? 'income' : 'expense', name }, { onSuccess: (r) => go(r.value.id) })}
      />
    </Field>
  );
}
