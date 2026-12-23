// El marco de las tarjetas de Por venir en Inicio: su nombre abre la pantalla, y debajo lo justo.
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useT } from '../../../i18n';
import { List } from '../../../ui';
import '../upcoming.css';

export function Card({ id, titleKey, to, children }: { id: string; titleKey: string; to: string; children: ReactNode }) {
  const t = useT();
  const ws = useWorkspaceId();
  return (
    <section className="up-part up-card" aria-labelledby={`up-card-${id}`}>
      <h2 id={`up-card-${id}`} className="t-title-lg">
        <Link to={`/e/${ws}/${to}`}>
          {t(titleKey)}
          <ChevronRight aria-hidden="true" />
        </Link>
      </h2>
      <List label={t(titleKey)}>{children}</List>
    </section>
  );
}
