import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { ButtonGroup } from '../../../ui';
import { bookHref, groupOf, GROUPS, type BookId, type GroupId } from '../open';

/** El único sitio para pasar de un libro a otro, igual en el teléfono y en ancho: para qué se abre y, al lado, cuál. */
export function BookNav({ current, review }: { current: BookId; /** Cuántas cosas quedan por mirar. */ review: number }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const [search] = useSearchParams();
  const group = groupOf(current);
  const books: readonly BookId[] = GROUPS[group];
  const list = useRef<HTMLUListElement>(null);
  // En estrecho la fila se desliza: el libro abierto siempre queda a la vista.
  useEffect(() => {
    const el = list.current;
    const on = el?.querySelector<HTMLElement>('[aria-current]');
    if (el === null || el === undefined || on === null || on === undefined) return;
    el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [current]);
  return (
    <div className="lb-nav">
      <ButtonGroup<GroupId>
        label={t('books.group')}
        className="lb-nav__groups"
        value={group}
        onChange={(g) => go(bookHref(ws, GROUPS[g][0], search))}
        options={(Object.keys(GROUPS) as GroupId[]).map((g) => ({
          value: g,
          label: g === 'fix' && review > 0 ? <>{t('books.group.fix')} <b className="lb-count num">{review}</b></> : t(`books.group.${g}`),
        }))}
      />
      {books.length < 2 ? null : (
        <nav aria-label={t('books.title')}>
          <ul ref={list} className="lb-nav__books">
            {books.map((b) => (
              <li key={b}>
                <Link className="ui-state" to={bookHref(ws, b, search)} aria-current={b === current ? 'page' : undefined} viewTransition>
                  {t(`books.name.${b}`)}
                  {b === 'review' && review > 0 ? <b className="lb-count num">{review}</b> : null}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
