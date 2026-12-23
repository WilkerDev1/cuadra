import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { Location } from 'react-router';
import { t } from '../../i18n';
import { locate, placeOf, remember, returnTo, windowScroller } from './placeMemory';

/** «Movimiento · Cuadra», o solo «Cuadra» sin título. */
export function setDocumentTitle(title: string | null): void {
  document.title = title === null || title === '' ? t('common.appName') : `${title} · ${t('common.appName')}`;
}

/** Pone el título del documento mientras el componente esté montado (404, hojas…). */
export function useDocumentTitle(title: string | null): void {
  useEffect(() => setDocumentTitle(title), [title]);
}

/** La última página que se vio, del marco que sea: así se distingue abrir la app de cambiar de marco. */
let seen: string | null = null;

function focusTitle(main: HTMLElement): void {
  const target = main.querySelector<HTMLElement>('h1') ?? main;
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
}

/**
 * Tras cada cambio de página (no de hoja): a una nueva se entra por arriba y con el foco en su título (DESIGN §8); a
 * una ya vista se vuelve al mismo desplazamiento y a la misma fila. Cambiar solo el filtro no mueve nada. Abrir la app no roba el foco.
 * `page` es la página aunque tenga una hoja encima (`covered`), que es entonces la que pone el título del documento.
 */
export function useRouteEffects(main: RefObject<HTMLElement | null>, opts: { page: Location; covered: boolean; titleKey?: string | undefined }): void {
  const { page, covered, titleKey } = opts;
  const { pathname } = page;
  // Lo que no abre el router (una dirección escrita a mano) llega siempre con la clave `default`: cada página, la suya.
  const key = page.key === 'default' ? `default:${pathname}` : page.key;
  const returning = useRef<ReturnType<typeof returnTo> | null>(null);
  const current = useRef(key);
  const under = useRef(covered);
  under.current = covered;
  /** Lo que tenía el foco antes de pintar la página nueva: un campo suyo con `autoFocus` ya lo tiene al montarse. */
  const before = useRef<Element | null>(null);
  if (key !== current.current) before.current = document.activeElement;

  useEffect(() => {
    if (!covered) setDocumentTitle(titleKey === undefined ? null : t(titleKey));
  }, [covered, titleKey, pathname]);

  useEffect(() => {
    const el = main.current;
    if (el === null) return;
    const onScroll = () => {
      if (returning.current?.done() !== false) remember(current.current, { top: windowScroller.top() });
    };
    const onTouch = (e: Event) => {
      const focus = e.target instanceof Element ? locate(el, e.target) : null;
      if (focus !== null) remember(current.current, { focus });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    // Safari no enfoca los enlaces ni los botones al tocarlos: también cuenta el toque.
    el.addEventListener('focusin', onTouch);
    el.addEventListener('click', onTouch, true);
    return () => {
      window.removeEventListener('scroll', onScroll);
      el.removeEventListener('focusin', onTouch);
      el.removeEventListener('click', onTouch, true);
    };
  }, [main]);

  const was = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = main.current;
    if (el === null) return;
    const opening = seen === null;
    const samePage = was.current === pathname;
    const place = placeOf(key);
    current.current = key;
    was.current = pathname;
    seen = pathname;
    if (place !== undefined) {
      returning.current = returnTo(place, el, windowScroller, { focus: !opening, onMissing: () => focusTitle(el) });
      if (!opening && place.focus === null) focusTitle(el);
    } else if (samePage || opening) {
      remember(key, { top: windowScroller.top() });
    } else {
      windowScroller.to(0);
      remember(key, { top: 0 });
      // La pantalla puede venir cargando: el título se enfoca en el fotograma siguiente. Se queda como está si la página
      // ya puso el foco en un campo o alguien se movió a una fila, y si encima hay una hoja, que enfoca lo suyo.
      const from = before.current;
      const frame = requestAnimationFrame(() => {
        const now = document.activeElement;
        if (!under.current && (now === from || now === el || !el.contains(now))) focusTitle(el);
      });
      return () => cancelAnimationFrame(frame);
    }
    return () => returning.current?.cancel();
  }, [key, pathname, main]);
}
