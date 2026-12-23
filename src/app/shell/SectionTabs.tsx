import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useT } from '../../i18n';
import { setNavDirection } from '../../ui';
import type { Destination } from '../registry/select';
import type { NavEntry } from '../registry/types';
import { tabHref } from './navigation';

/**
 * Pestañas de un destino con varias pantallas (Movimientos · Captura · Lotes). Hacen de título: el `h1` de la página
 * se queda solo para lectores de pantalla (shell.css), así el nombre no sale dos veces.
 */
export function SectionTabs({ destination, sections, current, wsId }: { destination: Destination; sections: readonly NavEntry[]; current: NavEntry; wsId: string }) {
  const t = useT();
  const [search] = useSearchParams();
  const list = useRef<HTMLUListElement>(null);
  const at = sections.indexOf(current);
  useEffect(() => {
    // La pestaña actual siempre a la vista, sin mover la página.
    const ul = list.current;
    if (ul === null) return;
    const center = () => {
      const a = ul.querySelector<HTMLElement>('[aria-current]');
      if (a !== null) ul.scrollLeft = a.offsetLeft - (ul.clientWidth - a.offsetWidth) / 2;
    };
    center();
    // Al abrirse un panel al lado queda menos sitio.
    const watch = new ResizeObserver(center);
    watch.observe(ul);
    return () => watch.disconnect();
  }, [current]);
  return (
    <nav className="sections" aria-label={t('common.nav.sections', { name: t(destination.labelKey) })}>
      <ul ref={list}>
        {sections.map((s, i) => (
          <li key={s.id}>
            <Link
              to={tabHref(destination, s, wsId, search)}
              aria-current={s === current ? 'page' : undefined}
              viewTransition
              onClick={() => setNavDirection(i < at ? 'back' : 'forward', 'x')}
            >
              {t(s.tabKey ?? s.labelKey)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
