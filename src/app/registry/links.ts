import type { Scope } from './types';

/** Resuelve un destino del registro (relativo a su scope) a una ruta absoluta del router. */
export function resolveTo(scope: Scope, to: string, wsId: string | undefined): string {
  const base = scope === 'workspace' ? `/e/${wsId ?? ''}` : '';
  if (to === '') return base === '' ? '/' : base;
  return `${base}/${to}`;
}

/** El `href` real de una ruta (el router usa la almohadilla): para enlaces que no son `<Link>`. */
export function hrefOf(path: string): string {
  return `#${path}`;
}
