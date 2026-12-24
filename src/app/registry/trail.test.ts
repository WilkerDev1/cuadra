import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { entryKey, naturalBehind, nextTrail, spotOf, storedTrail, trailOf, type Spot, type Trail } from './trail';

const page = { handle: { presentation: 'page' } };
const sheet = { handle: { presentation: 'sheet' } };
const routes: RouteObject[] = [
  {
    path: '/',
    children: [
      { index: true, ...page },
      { path: 'respaldo', ...page },
      {
        path: 'e/:wsId',
        children: [
          { index: true, ...page },
          { path: 'movimientos', ...page },
          { path: 'movimientos/:txId', ...sheet },
          { path: 'cuentas', ...page },
          { path: 'cuentas/:id', ...page },
          { path: 'cuentas/:id/contar', ...sheet },
          { path: 'nuevo', ...sheet },
          { path: 'facturas', ...page },
          { path: 'recibo/:id', handle: { presentation: 'sheet', behind: 'facturas' } },
          { path: 'cuentas/:id/pagos/:pago', ...sheet },
          { path: '*', handle: { presentation: 'page', lost: true } },
        ],
      },
    ],
  },
];

/** Un historial de mentira: aplica las mismas reglas que el router. */
function walk() {
  let n = 0;
  const entries: { pathname: string; search: string; key: string; state: { trail: Trail } | null }[] = [];
  const at = () => entries.at(-1)!;
  return {
    spot: (): Spot => spotOf(routes, at()),
    go(to: string, replace = false) {
      const [pathname = '', search] = to.split('?');
      const trail = entries.length === 0 ? null : nextTrail(routes, spotOf(routes, at()), pathname, replace);
      if (replace) entries.pop();
      entries.push({ pathname, search: search === undefined ? '' : `?${search}`, key: `k${n++}`, state: trail === null ? null : { trail } });
      return this;
    },
    back(steps = 1) {
      entries.splice(-steps, steps);
      return this;
    },
  };
}

describe('lo que queda detrás de una ficha', () => {
  it('de una página a una ficha: detrás va esa página, con su filtro', () => {
    const h = walk().go('/e/a/movimientos?q=luz').go('/e/a/movimientos/1');
    expect(h.spot().trail).toEqual({ below: 0, linked: true, bg: '/e/a/movimientos?q=luz', key: 'k0' });
  });

  it('una página escrita a mano en la barra se recuerda con el mismo nombre que lleva el rastro de su ficha', () => {
    const typed = { pathname: '/e/a/movimientos', search: '?q=luz', key: 'default', state: null };
    const behind = nextTrail(routes, spotOf(routes, typed), '/e/a/movimientos/1', false);
    expect(behind?.key).toBe(entryKey(typed));
    expect(entryKey(typed)).not.toBe(entryKey({ ...typed, pathname: '/e/a/cuentas' }));
    expect(entryKey({ ...typed, key: 'k0' })).toBe('k0');
  });

  it('Movimientos → ficha → cuenta → Atrás: detrás de la ficha está Movimientos, no la cuenta', () => {
    const h = walk().go('/e/a/movimientos').go('/e/a/movimientos/1').go('/e/a/cuentas/c');
    expect(h.spot().trail).toBeNull();
    expect(h.back().spot().trail?.bg).toBe('/e/a/movimientos');
  });

  it('de ficha en ficha se apilan sobre el mismo fondo y Atrás baja de una en una', () => {
    const h = walk().go('/e/a/movimientos').go('/e/a/movimientos/1').go('/e/a/nuevo').go('/e/a/movimientos/2');
    expect(h.spot().trail).toMatchObject({ below: 2, linked: true, bg: '/e/a/movimientos' });
    expect(h.back().spot().trail?.below).toBe(1);
    expect(h.back().spot().trail?.below).toBe(0);
  });

  it('sustituir una ficha por otra no añade pasos', () => {
    const h = walk().go('/e/a/movimientos').go('/e/a/movimientos/1').go('/e/a/movimientos/2', true);
    expect(h.spot().trail).toMatchObject({ below: 0, linked: true });
  });

  it('una página sustituida por una ficha sigue detrás aunque ya no esté en el historial', () => {
    const h = walk().go('/e/a/cuentas').go('/e/a/nuevo', true);
    expect(h.spot().trail).toEqual({ below: 0, linked: false, bg: '/e/a/cuentas', key: 'k0' });
  });

  it('desde fuera del espacio o desde otro espacio, detrás va la lista natural', () => {
    expect(walk().go('/respaldo').go('/e/a/movimientos/1').spot().trail).toEqual({ below: 0, linked: false, bg: '/e/a/movimientos', key: null });
    expect(walk().go('/e/b/cuentas').go('/e/a/nuevo').spot().trail?.bg).toBe('/e/a');
  });
});

describe('enlace directo', () => {
  it('la lista natural es la página más cercana por arriba, la que diga la ruta o el inicio', () => {
    expect(naturalBehind(routes, '/e/a/movimientos/1')).toBe('/e/a/movimientos');
    expect(naturalBehind(routes, '/e/a/cuentas/c/contar')).toBe('/e/a/cuentas/c');
    expect(naturalBehind(routes, '/e/a/recibo/9')).toBe('/e/a/facturas');
    expect(naturalBehind(routes, '/e/a/nuevo')).toBe('/e/a');
  });

  it('un tramo intermedio sin página propia no deja «no encontrada» detrás', () => {
    expect(naturalBehind(routes, '/e/a/cuentas/c/pagos/3')).toBe('/e/a/cuentas/c');
  });

  it('un rastro roto o de otro espacio no se usa', () => {
    expect(storedTrail({ trail: { below: 'x' } })).toBeNull();
    expect(storedTrail(null)).toBeNull();
    const foreign = { trail: { below: 0, linked: true, bg: '/e/b/cuentas', key: 'z' } };
    expect(trailOf(routes, { pathname: '/e/a/movimientos/1', state: foreign }).bg).toBe('/e/a/movimientos');
    const onSheet = { trail: { below: 0, linked: true, bg: '/e/a/nuevo', key: 'z' } };
    expect(trailOf(routes, { pathname: '/e/a/movimientos/1', state: onSheet }).bg).toBe('/e/a/movimientos');
  });
});
