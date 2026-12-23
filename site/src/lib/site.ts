// Direcciones y textos comunes. La base es configurable (astro.config.ts), así que ningún enlace interno va a mano.
export const REPO = 'https://github.com/WilkerDev1/cuadra';
export const ISSUES = `${REPO}/issues`;
export const NAME = 'Cuadra';

const base = import.meta.env.BASE_URL.replace(/\/*$/, '/');

/** Ruta interna del sitio: `path('docs/')` → `/cuadra/docs/`. */
export function path(to = ''): string {
  return base + to.replace(/^\//, '');
}

/** La misma ruta como dirección completa, para canonical, Open Graph y el mapa del sitio. */
export function absolute(to = ''): string {
  return new URL(path(to), import.meta.env.SITE).href;
}

export const APP = path('app/');

const longDate = new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const formatDate = (date: Date): string => longDate.format(date);
export const isoDate = (date: Date): string => date.toISOString().slice(0, 10);
