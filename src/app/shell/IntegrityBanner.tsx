// El libro no cuadra consigo mismo: se dice en todas las pantallas del espacio, menos donde ya se está diciendo (Verificar, e
// Inicio si su tarjeta lo dice).
import { Link, useLocation } from 'react-router';
import { useT } from '../../i18n';
import { Banner } from '../../ui';
import { useAttention, useOptionalWorkspaceId } from '../data/hooks';
import { useHomeCards } from '../registry/hooks';

export function IntegrityBanner() {
  const ws = useOptionalWorkspaceId();
  return ws === undefined ? null : <InSpace ws={ws} />;
}

function InSpace({ ws }: { ws: string }) {
  const t = useT();
  const { pathname } = useLocation();
  const n = useAttention((items) => items.find((it) => it.kind === 'integrity_failed')?.count ?? 0).data ?? 0;
  const card = useHomeCards().some((c) => c.id === 'attention');
  if (n === 0 || pathname === `/e/${ws}/verificar` || (card && pathname === `/e/${ws}`)) return null;
  return (
    <div className="shell-banners">
      <Banner
        tone="error"
        title={t('attention.integrity_failed', { n })}
        action={
          <Link className="ui-btn ui-btn--secondary" to={`/e/${ws}/verificar`} viewTransition>
            {t('attention.integrity_failed.open')}
          </Link>
        }
      >
        {t('attention.integrity_failed.detail')}
      </Banner>
    </div>
  );
}
