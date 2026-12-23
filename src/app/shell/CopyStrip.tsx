// Franja fija en los libros abiertos de un cliente: lo que se cambia aquí no es su libro hasta que se devuelve.
import { BookCopy } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { useT } from '../../i18n';
import { formatDate } from '../../i18n/format';
import { useOptionalWorkspaceId } from '../data/hooks';
import { queryDefs } from '../data/queryDefs';
import { useCuadraQuery } from '../data/useCuadraQuery';

export function CopyStrip() {
  const t = useT('review');
  const ws = useOptionalWorkspaceId();
  const { pathname } = useLocation();
  const copy = useCuadraQuery({ ...queryDefs.bookCopy(ws ?? ''), enabled: ws !== undefined }).data;
  if (ws === undefined || copy === undefined || copy === null) return null;
  const to = `/e/${ws}/devolver`;
  const last = copy.returns.at(-1);
  return (
    <aside className="copy-strip" aria-label={t('strip.title')}>
      <BookCopy aria-hidden="true" className="copy-strip__icon" />
      <p className="copy-strip__text">
        <strong>{t('strip.title')}</strong>
        <span>
          {copy.unsent
            ? t('strip.unsent')
            : last === undefined
              ? t('strip.received', { date: formatDate(copy.receivedAt.slice(0, 10)) })
              : t('strip.returned', { date: formatDate(last.at.slice(0, 10)) })}
        </span>
      </p>
      {pathname === to ? null : (
        <Link className="ui-btn ui-btn--secondary ui-btn--sm copy-strip__go" to={to} viewTransition>
          {t('strip.return')}
        </Link>
      )}
    </aside>
  );
}
