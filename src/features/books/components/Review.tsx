import { ChevronRight, CreditCard, Eye, FolderTree, HandCoins, ReceiptText, Scale, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { CheckIssue } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, EmptyState, Skeleton, TintMark } from '../../../ui';
import { booksDefs, useBook, type Range } from '../data';
import { reviewsOf } from '../model';
import { openHref } from '../open';
import { Fixes } from './Fixes';
import { Failed, Frame } from './Frame';

const ICON: Partial<Record<CheckIssue['code'], LucideIcon>> = {
  contrary_balance: Scale, control_adjusted: Scale, card_in_favor: CreditCard, debt_overpaid: HandCoins, debt_settled_with_balance: HandCoins, invoice_without_charge: ReceiptText, class_mismatch: FolderTree,
};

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
      {!check.ready || reviews.length > 0 ? (
        <div className="lb-issues">
          <Fixes check={check} />
          {reviews.map((issue) => (
            <section key={issue.code} className="lb-issue" aria-labelledby={`lb-${issue.code}`}>
              <header>
                <TintMark tint={4} icon={ICON[issue.code] ?? Eye} />
                <h3 id={`lb-${issue.code}`}>{t(`books.check.${issue.code}`, { count: issue.count })}</h3>
                <p>{t(`books.check.${issue.code}.help`)}</p>
              </header>
              <ul>
                {issue.items.map((item) => {
                  const href = openHref(ws, item.open);
                  const body = <><span>{item.label}</span><AmountText minor={item.minor} currency={check.currency} neutral />{href === null ? null : <ChevronRight aria-hidden="true" />}</>;
                  return <li key={item.id} className="lb-fix">{href === null ? <p className="lb-fix__row">{body}</p> : <Link className="lb-fix__row ui-state" to={href} viewTransition>{body}</Link>}</li>;
                })}
              </ul>
            </section>
          ))}
        </div>
      ) : ever.rows.length === 0 ? (
        <EmptyState message={t('books.check.none')} />
      ) : (
        <EmptyState kind="clear" message={t('books.check.ready')}>
          <Button variant="filled" onClick={() => go(resolveTo('workspace', 'cierres', ws))}>
            {t('books.check.close')}
          </Button>
        </EmptyState>
      )}
    </Frame>
  );
}
