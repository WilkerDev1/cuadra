import { Link, useParams } from 'react-router';
import { useT } from '../../i18n';
import { useUiStore } from '../state/uiStore';

/** Una dirección que no es de ninguna pantalla. Va dentro del marco: la navegación sigue ahí. */
export function NotFound() {
  const t = useT('common');
  const last = useUiStore((s) => s.lastWorkspaceId);
  const wsId = useParams().wsId ?? last;
  return (
    <div className="shell-missing">
      <h1 className="shell-title">{t('notFound.title')}</h1>
      <p className="shell-lede">{t('notFound.body')}</p>
      <Link className="ui-btn ui-btn--filled" to={wsId === null ? '/' : `/e/${wsId}`}>
        {t('notFound.action')}
      </Link>
    </div>
  );
}
