// Estados del inicio: cargando (sin shimmer), error de carga y libro en blanco que no se puede empezar.
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useT } from '../../../i18n';
import { Button, EmptyState, Skeleton } from '../../../ui';

export function HomeLoading({ heading }: { heading: ReactNode }) {
  return (
    <div className="home home--state">
      {heading}
      <Skeleton rows={6} />
    </div>
  );
}

export function HomeError({ heading, onRetry }: { heading: ReactNode; onRetry: () => void }) {
  const t = useT();
  return (
    <div className="home home--state">
      {heading}
      <EmptyState
        message={t('home.error.message')}
        action={
          <div className="home-state__actions">
            <Button variant="secondary" onClick={onRetry}>
              {t('home.error.retry')}
            </Button>
            <Link to="/respaldo" className="home-link">
              {t('home.error.backup')}
            </Link>
          </div>
        }
      />
    </div>
  );
}

/** En blanco, y a quien mira no se le invita a escribir (montos escondidos, espacio archivado). */
export function HomeBlank({ heading }: { heading: ReactNode }) {
  const t = useT();
  return (
    <div className="home home--state">
      {heading}
      <EmptyState message={t('home.empty.message')} />
    </div>
  );
}
