import { useSearchParams } from 'react-router';
import { useAccounts, useWorkspaceId } from '../../../app/data/hooks';
import { addDays, type Catalog, type LinkView } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Banner, Button, Field, Skeleton } from '../../../ui';
import { useLink } from '../actions';
import { booksDefs, useBook } from '../data';
import { accountsFor, linkSections } from '../model';
import { AccountPicker } from './AccountPicker';
import { Frame } from './Frame';

/** A qué cuenta del catálogo va cada categoría, cuenta de dinero e impuesto. Se cambia en el sitio. */
export function Links() {
  const t = useT();
  const ws = useWorkspaceId();
  const [search, setSearch] = useSearchParams();
  const only = search.get('solo');
  const catalog = useBook(booksDefs.catalog(ws)).data;
  const links = useBook(booksDefs.links(ws)).data;
  const closed = useBook(booksDefs.closed(ws)).data;
  const cards = new Set((useAccounts({ includeArchived: true }).data ?? []).filter((a) => a.type === 'card').map((a) => a.id));
  if (catalog === undefined || links === undefined || closed === undefined) return <Frame book="links"><Skeleton rows={8} /></Frame>;
  const sections = linkSections(links, only === null ? null : new Set(only.split(',')));
  return (
    <Frame book="links">
      {closed === null ? null : <Banner>{t('books.links.closed', { closed: formatDate(closed.throughDate), from: formatDate(addDays(closed.throughDate, 1)) })}</Banner>}
      {sections.map((s) => (
        <section key={s.key} className="lb-part" aria-labelledby={`lb-links-${s.key}`}>
          <h3 id={`lb-links-${s.key}`} className="t-title-lg">{t(`books.links.${s.key}`)}</h3>
          <ul className="lb-links">
            {s.rows.map((l) => <LinkRow key={`${l.source}:${l.sourceId}`} link={l} catalog={catalog} card={cards.has(l.sourceId)} />)}
          </ul>
        </section>
      ))}
      {only === null ? null : (
        <Button className="lb-more" onClick={() => setSearch((now) => { const out = new URLSearchParams(now); out.delete('solo'); return out; }, { replace: true })}>
          {t('books.links.all')}
        </Button>
      )}
    </Frame>
  );
}

function LinkRow({ link: l, catalog, card }: { link: LinkView; catalog: Catalog; card: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const save = useLink();
  const none = l.how === 'none';
  const label = l.source === 'tax_in' || l.source === 'tax_out' ? t(`books.links.${l.source}`, { label: l.label }) : l.label;
  return (
    <li>
      <Field label={label} {...(none ? { error: t('books.how.none') } : l.since === null ? {} : { help: t('books.links.since', { date: formatDate(l.since) }) })}>
        <AccountPicker
          accounts={accountsFor(catalog, l.source, { card, ...(none ? {} : { current: l.target.accountId }) })}
          value={none ? null : l.target.accountId}
          placeholder={t('books.fix.placeholder')}
          onChange={(ledgerAccountId) => save.mutate({ workspaceId: ws, source: l.source, sourceId: l.sourceId, ledgerAccountId, previous: l.how === 'explicit' ? l.target.accountId : null })}
        />
      </Field>
    </li>
  );
}
