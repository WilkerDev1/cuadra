import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useT } from '../../i18n';
import { setNavDirection } from '../../ui';
import type { Destination } from '../registry/select';
import type { NavEntry } from '../registry/types';
import { tabHref } from './navigation';
import { tabGap } from './phone';
import { tabScroll } from './tabScroll';

export interface SectionTabsProps {
  destination: Destination;
  sections: readonly NavEntry[];
  current: NavEntry;
  wsId: string;
  /** El hueco, en la misma fila, donde la pantalla pone sus botones. Sin él, van en la barra de arriba. */
  actions?: (slot: HTMLElement | null) => void;
  /** En el teléfono: si apretándolas caben todas, se aprietan; si no, la del borde se corta a la vista. */
  fit?: boolean;
}

/**
 * Pestañas de un destino con varias pantallas (Movimientos · Captura · Lotes). Hacen de título: el `h1` de la página
 * se queda solo para lectores de pantalla (shell.css), así el nombre no sale dos veces. Si no caben, se desplazan.
 */
export function SectionTabs({ destination, sections, current, wsId, actions, fit = false }: SectionTabsProps) {
  const t = useT();
  const [search] = useSearchParams();
  const list = useRef<HTMLUListElement>(null);
  const at = sections.indexOf(current);
  useEffect(() => {
    const ul = list.current;
    if (ul === null) return;
    // El borde se difumina solo por donde queda algo por ver.
    const edges = () => {
      ul.toggleAttribute('data-before', ul.scrollLeft > 2);
      ul.toggleAttribute('data-after', ul.scrollLeft + ul.clientWidth < ul.scrollWidth - 2);
    };
    // La pestaña actual siempre entera, sin mover la página. También cuando se abre el panel y queda menos sitio.
    const resize = new ResizeObserver(() => {
      const tabs = [...ul.querySelectorAll('li')];
      if (fit) {
        const { paddingInlineStart, fontSize } = getComputedStyle(ul);
        ul.style.columnGap = `${tabGap(tabs.map((li) => li.offsetWidth), ul.clientWidth - parseFloat(paddingInlineStart), parseFloat(fontSize) * 1.25)}px`;
      }
      const boxes = tabs.map((li) => ({ start: li.offsetLeft, end: li.offsetLeft + li.offsetWidth }));
      ul.scrollLeft = tabScroll(boxes, tabs.findIndex((li) => li.querySelector('[aria-current]') !== null), ul.clientWidth, parseFloat(getComputedStyle(ul).paddingInlineStart));
      edges();
    });
    resize.observe(ul);
    ul.addEventListener('scroll', edges, { passive: true });
    return () => {
      resize.disconnect();
      ul.removeEventListener('scroll', edges);
    };
  }, [current, sections, fit]);
  return (
    <nav className="sections" aria-label={t('common.nav.sections', { name: t(destination.labelKey) })} data-many={sections.length > 4 ? '' : undefined}>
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
      {actions === undefined ? null : <div ref={actions} className="sections__actions" />}
    </nav>
  );
}
