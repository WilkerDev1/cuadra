import { describe, expect, it } from 'vitest';
import type { Destination } from '../registry/select';
import type { DestinationId, NavEntry, SettingsSectionDef } from '../registry/types';
import { buildMoreGroups } from './more';

const icon = (() => null) as unknown as NavEntry['icon'];
const dest = (id: DestinationId, ...to: string[]): Destination => {
  const sections = to.map((path, i): NavEntry => ({ id: path, destination: id, to: path, labelKey: path, icon, order: i }));
  return { id, labelKey: `d.${id}`, icon, sections, landing: sections[0] as NavEntry };
};
const section = (id: string, to: string, scope: 'root' | 'workspace' = 'workspace'): SettingsSectionDef => ({ id, scope, labelKey: id, icon, to, order: 1 });

describe('buildMoreGroups', () => {
  it('los destinos de una pantalla van juntos; los de varias, con su nombre y todas sus pantallas', () => {
    const groups = buildMoreGroups([dest('accounts', 'cuentas'), dest('control', 'cierres', 'historial')], []);
    expect(groups.map((g) => [g.labelKey, g.items.map((i) => i.to)])).toEqual([
      [null, ['cuentas']],
      ['d.control', ['cierres', 'historial']],
    ]);
    expect(groups[0]?.items[0]?.labelKey).toBe('d.accounts');
  });
  it('de Ajustes salen sus secciones, no su índice: nada queda a más de dos toques', () => {
    const groups = buildMoreGroups([dest('settings', 'ajustes')], [section('campos', 'ajustes/campos'), section('respaldo', 'respaldo', 'root')]);
    expect(groups.map((g) => g.items.map((i) => [i.scope, i.to]))).toEqual([[['workspace', 'ajustes/campos'], ['root', 'respaldo']]]);
  });
  it('sin nada que mostrar devuelve una lista vacía', () => {
    expect(buildMoreGroups([], [section('x', 'x')])).toEqual([]);
  });
});
