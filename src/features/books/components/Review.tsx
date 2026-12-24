import { useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { AmountText, Button, EmptyState, List, ListItem, Skeleton } from '../../../ui';
import { booksDefs, useBook, type Range } from '../data';
import { reviewsOf } from '../model';
import { openHref } from '../open';
import { Fixes } from './Fixes';
import { Failed, Frame } from './Frame';

/** Lo que conviene mirar antes de fiarse de los libros: primero lo que hay que arreglar, después lo que solo es raro. */
export function Review({ range }: { range: Range }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const query = useBook(booksDefs.check(ws, range));
  const check = query.data;
  // Un libro donde no se ha anotado nada no está «listo para cerrar»: no tiene qué.
  const today = useToday();
  const ever = useBook(booksDefs.trial(ws, { from: null, to: today, open: true })).data;
  if (query.isError) return <Frame book="review"><Failed retry={() => void query.refetch()} /></Frame>;
  if (check === undefined || ever === undefined) return <Frame book="review"><Skeleton rows={4} /></Frame>;
  const reviews = reviewsOf(check);
  return (
    <Frame book="review">
      <Fixes check={check} all />
      {!check.ready || reviews.length > 0 ? null : ever.rows.length === 0 ? (
        <EmptyState message={t('books.check.none')} />
      ) : (
        <EmptyState kind="clear" message={t('books.check.ready')}>
          <Button variant="filled" onClick={() => go(resolveTo('workspace', 'cierres', ws))}>
            {t('books.check.close')}
          </Button>
        </EmptyState>
      )}
      {reviews.map((issue) => (
        <section key={issue.code} className="lb-part lb-list" aria-labelledby={`lb-${issue.code}`}>
          <div>
            <h3 id={`lb-${issue.code}`} className="t-title-lg">{t(`books.check.${issue.code}`, { count: issue.count })}</h3>
            <p className="lb-note">{t(`books.check.${issue.code}.help`)}</p>
          </div>
          <List>
            {issue.items.map((item) => {
              const href = openHref(ws, item.open);
              return <ListItem key={item.id} title={item.label} trailing={<AmountText minor={item.minor} currency={check.currency} neutral />} {...(href === null ? {} : { href: hrefOf(href), onOpen: () => go(href) })} />;
            })}
          </List>
        </section>
      ))}
    </Frame>
  );
}
