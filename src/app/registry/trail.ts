// El recorrido de vuelta: qué página hay detrás de cada ficha y cuántas fichas hay debajo. Viaja en el estado de cada
// entrada del historial, así que Atrás, recargar y saltar varias entradas encuentran siempre su propio fondo.
import { matchRoutes, parsePath, type RouteObject } from 'react-router';
import type { RouteHandle } from './types';

export interface Trail {
  /** Fichas abiertas debajo de esta. Con alguna, la cabecera enseña ‹. */
  below: number;
  /** La página de detrás está en el historial, justo antes de la primera ficha. */
  linked: boolean;
  /** Dirección de la página de detrás, con su filtro. */
  bg: string;
  /** La entrada de esa página (`entryKey`), para volver al mismo desplazamiento y a la misma fila. */
  key: string | null;
}

/** Una entrada del historial vista desde el recorrido. */
export interface Spot {
  path: string;
  /** Espacio al que pertenece; `null` fuera de los espacios. */
  wsId: string | null;
  sheet: boolean;
  key: string;
  trail: Trail | null;
}

/**
 * El nombre de una entrada del historial. Lo que no abre el router (una dirección escrita a mano) llega siempre con la
 * clave `default`: cada dirección, la suya.
 */
export const entryKey = ({ key, pathname }: { key: string; pathname: string }): string => (key === 'default' ? `default:${pathname}` : key);

const handleOf = (route: RouteObject | undefined) => route?.handle as RouteHandle | undefined;

/** La página que va detrás de una ficha abierta por enlace directo: su lista natural o, si no tiene, el inicio. */
export function naturalBehind(routes: RouteObject[], pathname: string): string {
  const matches = matchRoutes(routes, pathname);
  const wsId = matches?.at(-1)?.params['wsId'];
  if (wsId === undefined) return '/';
  const home = `/e/${wsId}`;
  const own = handleOf(matches?.at(-1)?.route)?.behind;
  if (own !== undefined) return own === '' ? home : `${home}/${own}`;
  for (let path = pathname; path.length > home.length; ) {
    path = path.slice(0, path.lastIndexOf('/'));
    const leaf = matchRoutes(routes, path)?.at(-1);
    const handle = handleOf(leaf?.route);
    // Un tramo que no es de nadie cae en «no encontrada», que también es página: no vale de fondo.
    if (leaf?.params['wsId'] === wsId && handle?.presentation === 'page' && handle.lost !== true) return path;
  }
  return home;
}

const lone = (bg: string): Trail => ({ below: 0, linked: false, bg, key: null });

/** El rastro guardado en `location.state`, o `null` si no hay o no se entiende. */
export function storedTrail(state: unknown): Trail | null {
  const t = (state as { trail?: Partial<Trail> } | null | undefined)?.trail;
  if (typeof t !== 'object' || t === null) return null;
  if (typeof t.below !== 'number' || t.below < 0 || typeof t.linked !== 'boolean' || typeof t.bg !== 'string') return null;
  return { below: t.below, linked: t.linked, bg: t.bg, key: typeof t.key === 'string' ? t.key : null };
}

/** El rastro de una ficha: el suyo o, si se llegó por enlace directo, uno con su lista natural detrás. */
export function trailOf(routes: RouteObject[], location: { pathname: string; state: unknown }): Trail {
  const stored = storedTrail(location.state);
  const natural = lone(naturalBehind(routes, location.pathname));
  if (stored === null) return natural;
  const behind = matchRoutes(routes, parsePath(stored.bg).pathname ?? '/')?.at(-1);
  const wsId = matchRoutes(routes, location.pathname)?.at(-1)?.params['wsId'];
  return behind !== undefined && behind.params['wsId'] === wsId && handleOf(behind.route)?.presentation === 'page' ? stored : natural;
}

export function spotOf(routes: RouteObject[], location: { pathname: string; search: string; key: string; state: unknown }): Spot {
  const leaf = matchRoutes(routes, location.pathname)?.at(-1);
  const wsId = leaf?.params['wsId'] ?? null;
  const sheet = wsId !== null && ['sheet', 'task'].includes(handleOf(leaf?.route)?.presentation ?? 'page');
  return { path: location.pathname + location.search, wsId, sheet, key: entryKey(location), trail: sheet ? trailOf(routes, location) : null };
}

/** El rastro que lleva la entrada a la que se va. `null`: el destino es una página. */
export function nextTrail(routes: RouteObject[], from: Spot, pathname: string, replace: boolean): Trail | null {
  const to = spotOf(routes, { pathname, search: '', key: '', state: null });
  if (!to.sheet) return null;
  if (from.wsId !== to.wsId) return to.trail;
  if (from.trail !== null) return replace ? from.trail : { ...from.trail, below: from.trail.below + 1 };
  // La página sustituida por una ficha ya no está en el historial, pero sigue siendo su fondo.
  return { below: 0, linked: !replace, bg: from.path, key: from.key };
}
