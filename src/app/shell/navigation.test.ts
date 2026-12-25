import { describe, expect, it } from 'vitest';
import type { Destination } from '../registry/select';
import type { DestinationId, NavEntry, SettingsSectionDef } from '../registry/types';
import { locate, tabFor, tabHref, tabsOf } from './navigation';

const icon = (() => null) as unknown as NavEntry['icon'];
const dest = (id: DestinationId, ...to: string[]): Destination => {
  const sections = to.map((path, i): NavEntry => ({ id: path || 'inicio', destination: id, to: path, labelKey: path, icon, order: i }));
  return { id, labelKey: id, icon, sections, landing: sections[0] as NavEntry };
};
const all = [dest('home', ''), dest('movements', 'movimientos', 'lotes'), dest('accounts', 'cuentas'), dest('settings', 'ajustes')];
const settings: SettingsSectionDef[] = [
  { id: 'import', scope: 'workspace', labelKey: 'i', icon, to: 'importar', order: 1 },
  { id: 'backup', scope: 'root', labelKey: 'b', icon, to: 'respaldo', order: 2 },
];
const at = (path: string) => {
  const place = locate(all, settings, path, 'w');
  return place === null ? null : [place.destination, place.section?.id ?? null];
};

describe('locate', () => {
  it('la pantalla de una sección es esa sección', () => {
    expect(at('/e/w')).toEqual(['home', 'inicio']);
    expect(at('/e/w/lotes')).toEqual(['movements', 'lotes']);
    expect(at('/e/w/lotes/')).toEqual(['movements', 'lotes']);
  });
  it('un detalle pertenece al destino, pero no es la sección (sin pestañas)', () => {
    expect(at('/e/w/lotes/b1')).toEqual(['movements', null]);
    expect(at('/e/w/cuentas/c1')).toEqual(['accounts', null]);
  });
  it('lo registrado en Ajustes cuenta como Ajustes, esté en el espacio o en la raíz', () => {
    expect(at('/e/w/importar')).toEqual(['settings', null]);
    expect(at('/respaldo')).toEqual(['settings', null]);
    expect(at('/e/w/ajustes/campos')).toEqual(['settings', null]);
  });
  it('lo desconocido no es ningún destino', () => {
    expect(at('/e/w/mas')).toBeNull();
  });
});

describe('lo que cubre y lo que comparte una sección', () => {
  const books = dest('analysis', 'resumen', 'libros');
  books.sections[1]!.covers = ['mayor', 'asientos'];
  it('una ruta cubierta es de su destino, sin pestañas', () => {
    const where = (path: string) => locate([...all, books], settings, path, 'w');
    expect(where('/e/w/mayor/a1')).toEqual({ destination: 'analysis', section: null });
    expect(where('/e/w/mayoreo')).toBeNull();
  });
  it('las pestañas se pasan solo lo que el destino comparte', () => {
    const shared = { ...books, carries: ['periodo'] };
    const search = new URLSearchParams('periodo=2026-01-01..2026-03-31&vista=v1');
    expect(tabHref(shared, shared.sections[1]!, 'w', search)).toBe('/e/w/libros?periodo=2026-01-01..2026-03-31');
    expect(tabHref(books, books.sections[1]!, 'w', search)).toBe('/e/w/libros');
    expect(tabHref(shared, shared.sections[1]!, 'w', new URLSearchParams())).toBe('/e/w/libros');
  });
});

describe('tabsOf', () => {
  it('solo con dos pantallas o más, y nunca en Ajustes', () => {
    expect(tabsOf(all[1]).map((s) => s.id)).toEqual(['movimientos', 'lotes']);
    expect(tabsOf(all[2])).toEqual([]);
    expect(tabsOf(dest('settings', 'a', 'b'))).toEqual([]);
    expect(tabsOf(undefined)).toEqual([]);
  });
  it('una pantalla que vive dentro de otra no lleva pestaña: marca la de quien la contiene', () => {
    const upcoming = dest('upcoming', 'agenda', 'fijos', 'suscripciones');
    const [, fixed, subs] = upcoming.sections as [NavEntry, NavEntry, NavEntry];
    subs.within = 'fijos';
    const tabs = tabsOf(upcoming);
    expect(tabs.map((s) => s.id)).toEqual(['agenda', 'fijos']);
    expect(tabFor(tabs, subs)).toBe(fixed);
    expect(tabFor(tabs, fixed)).toBe(fixed);
  });
  it('lo que se abre desde otro sitio no es pestaña, pero sigue en su destino', () => {
    const [first, second] = dest('movements', 'movimientos', 'lotes').sections as [NavEntry, NavEntry];
    const third: NavEntry = { ...second, id: 'x', to: 'x' };
    const tabs = (...sections: NavEntry[]) => tabsOf({ ...dest('movements', 'movimientos'), sections }).map((s) => s.id);
    expect(tabs(first, { ...second, tab: false })).toEqual([]);
    expect(tabs(first, { ...second, tab: false }, third)).toEqual(['movimientos', 'x']);
  });
  it('la sección que aún no tiene nada no lleva pestaña, salvo que la persona ya esté en ella', () => {
    const control = dest('control', 'cierres', 'senales', 'preguntas');
    const asked = control.sections[2]!;
    asked.needs = 'questions';
    const gaps = new Set(['questions'] as const);
    expect(tabsOf(control).map((s) => s.id)).toEqual(['cierres', 'senales', 'preguntas']);
    expect(tabsOf(control, gaps).map((s) => s.id)).toEqual(['cierres', 'senales']);
    expect(tabsOf(control, gaps, asked).map((s) => s.id)).toEqual(['cierres', 'senales', 'preguntas']);
  });
});
