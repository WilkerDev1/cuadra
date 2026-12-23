// El registro real (todas las features de src/features): sin choques y sin entradas huérfanas.
import { describe, expect, it } from 'vitest';
import { TEMPLATE_DESTINATIONS } from '../../templates';
import { dictionary } from '../../i18n/es/index';
import { features } from './collect';
import { DESTINATIONS } from './destinations';
import { findRegistryProblems, selectDestinations, selectNav, splitBottomBar } from './select';

const real = features.filter((f) => !f.id.startsWith('_'));
const routes = real.flatMap((f) => f.routes ?? []);
const hasRoute = (scope: 'root' | 'workspace', to: string) => {
  const path = to.split('?')[0] ?? '';
  return routes.some((r) => r.scope === scope && r.path === path);
};

describe('registro real', () => {
  it('no tiene ids, rutas ni atajos repetidos', () => {
    expect(findRegistryProblems(features)).toEqual([]);
  });
  it('cada entrada de navegación, sección y acción rápida apunta a una ruta registrada', () => {
    for (const f of real) {
      for (const n of f.nav ?? []) expect(hasRoute('workspace', n.to), `${f.id}/${n.id} → ${n.to}`).toBe(true);
      for (const s of f.settingsSections ?? []) expect(hasRoute(s.scope, s.to), `${f.id}/${s.id} → ${s.to}`).toBe(true);
      for (const q of f.quickActions ?? []) expect(hasRoute('workspace', q.to), `${f.id}/${q.id} → ${q.to}`).toBe(true);
    }
  });
  it('todas las claves de texto del registro existen', () => {
    const keys = real.flatMap((f) => [
      ...(f.routes ?? []).flatMap((r) => (r.titleKey === undefined ? [] : [r.titleKey])),
      ...(f.nav ?? []).flatMap((n) => (n.tabKey === undefined ? [n.labelKey] : [n.labelKey, n.tabKey])),
      ...(f.quickActions ?? []).map((q) => q.labelKey),
      ...(f.settingsSections ?? []).map((s) => s.labelKey),
    ]);
    keys.push(...DESTINATIONS.map((d) => d.labelKey));
    expect(keys.filter((k) => dictionary[k] === undefined)).toEqual([]);
  });
  it('son ocho, en el orden del mapa, y las plantillas conocen los mismos', () => {
    expect(DESTINATIONS.map((d) => d.id)).toEqual(['home', 'movements', 'upcoming', 'accounts', 'people', 'analysis', 'control', 'settings']);
    expect(TEMPLATE_DESTINATIONS).toEqual(DESTINATIONS.map((d) => d.id));
  });
  it('los destinos siguen el mapa de la app y llevan a su primera pantalla', () => {
    const landing = Object.fromEntries(selectDestinations(real).map((d) => [d.id, d.landing.to]));
    expect(landing).toMatchObject({ home: '', movements: 'movimientos', analysis: 'resumen', accounts: 'cuentas', settings: 'ajustes' });
    expect(Object.keys(landing)).toContain('control');
  });
  it('la barra inferior empieza por Inicio y Movimientos y nunca pasa de cinco sitios', () => {
    const { tabs, overflow } = splitBottomBar(selectDestinations(real));
    expect(tabs.slice(0, 2).map((d) => d.id)).toEqual(['home', 'movements']);
    expect(tabs.length + (overflow.length > 0 ? 1 : 0)).toBeLessThanOrEqual(5);
  });
  it('los atajos g + letra llevan a su destino', () => {
    const go = Object.fromEntries(selectNav(real).flatMap((n) => (n.goKey === undefined ? [] : [[n.goKey, n.to]])));
    expect(go).toMatchObject({ i: '', m: 'movimientos', c: 'cuentas', r: 'resumen' });
  });
});
