import { describe, expect, it } from 'vitest';
import { routeOfClick } from './linkClicks';

const click = (extra: Partial<Parameters<typeof routeOfClick>[0]> = {}) => ({ defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...extra });
const link = (attrs: Record<string, string>) => ({ getAttribute: (k: string) => attrs[k] ?? null, hasAttribute: (k: string) => k in attrs });

describe('clics en enlaces sueltos', () => {
  it('una ruta de la app va por el router, con su filtro', () => {
    expect(routeOfClick(click(), link({ href: '#/e/a/cuentas/b' }))).toBe('/e/a/cuentas/b');
    expect(routeOfClick(click(), link({ href: '#/e/a/movimientos?q=venta', target: '_self' }))).toBe('/e/a/movimientos?q=venta');
  });

  it('lo que ya atendió otro no se navega dos veces', () => {
    expect(routeOfClick(click({ defaultPrevented: true }), link({ href: '#/e/a' }))).toBeNull();
  });

  it('abrir aparte sigue siendo del navegador', () => {
    for (const extra of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      expect(routeOfClick(click(extra), link({ href: '#/e/a' }))).toBeNull();
    }
    expect(routeOfClick(click(), link({ href: '#/e/a', target: '_blank' }))).toBeNull();
  });

  it('saltos dentro de la página, descargas y sitios de fuera no son rutas', () => {
    expect(routeOfClick(click(), null)).toBeNull();
    expect(routeOfClick(click(), link({}))).toBeNull();
    expect(routeOfClick(click(), link({ href: '#main' }))).toBeNull();
    expect(routeOfClick(click(), link({ href: 'https://example.com/#/e/a' }))).toBeNull();
    expect(routeOfClick(click(), link({ href: 'blob:x', download: 'recibo.pdf' }))).toBeNull();
  });
});
