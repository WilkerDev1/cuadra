import { ChevronDown } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { InfoTip, Menu } from '../../../ui';
import { bookHref, type BookId } from '../open';

const GROUPS: ReadonlyArray<{ key: 'read' | 'make'; books: readonly BookId[] }> = [
  { key: 'read', books: ['income', 'balance', 'cash', 'trial', 'ledger', 'journal'] },
  { key: 'make', books: ['review', 'adjustments', 'chart', 'links', 'deliver'] },
];

/** El índice de los libros, a la izquierda en ancho. En estrecho lo sustituye el título, que es un menú. */
export function BookIndex({ current, review }: { current: BookId; /** Cuántas cosas quedan por mirar. */ review: number }) {
  const t = useT();
  const ws = useWorkspaceId();
  const [search] = useSearchParams();
  return (
    <nav className="lb-index" aria-label={t('books.title')}>
      {GROUPS.map((g) => (
        <ul key={g.key}>
          {g.books.map((b) => (
            <li key={b}>
              <Link className="ui-state" to={bookHref(ws, b, search)} aria-current={b === current ? 'page' : undefined} viewTransition>
                {t(`books.name.${b}`)}
                {b === 'review' && review > 0 ? <span className="lb-count num">{review}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </nav>
  );
}

/** Nombre del libro. En estrecho es el menú para pasar a otro. */
export function BookTitle({ book, review, tip }: { book: BookId; review: number; tip?: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const [search] = useSearchParams();
  const name = t(`books.name.${book}`);
  return (
    <div className="lb-heading">
      <h2 className="lb-heading__name t-title-lg">{name}</h2>
      <Menu
        className="lb-heading__menu"
        label={t('books.other', { name })}
        trigger={(props) => (
          <button type="button" className="lb-switch ui-state" aria-label={t('books.other', { name })} {...props}>
            {name}
            <ChevronDown aria-hidden="true" />
          </button>
        )}
        items={GROUPS.flatMap((g) => g.books).map((b) => ({ id: b, label: b === 'review' && review > 0 ? t('books.review.count', { n: review }) : t(`books.name.${b}`), onSelect: () => go(bookHref(ws, b, search)) }))}
      />
      {tip === undefined ? null : <InfoTip label={t('books.what', { name })}>{tip}</InfoTip>}
    </div>
  );
}
