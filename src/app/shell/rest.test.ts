import { describe, expect, it } from 'vitest';
import type { Destination } from '../registry/select';
import type { DestinationId, NavEntry } from '../registry/types';
import { restGroups } from './rest';

const icon = (() => null) as unknown as NavEntry['icon'];
const dest = (id: DestinationId, ...to: string[]): Destination => {
  const sections = to.map((path, i): NavEntry => ({ id: path, destination: id, to: path, labelKey: path, icon, order: i }));
  return { id, labelKey: `d.${id}`, icon, sections, landing: sections[0] as NavEntry };
};

describe('restGroups', () => {
  it('los destinos de una pantalla van juntos; los de varias, con su nombre y todas sus pantallas', () => {
    const groups = restGroups([dest('accounts', 'cuentas'), dest('control', 'cierres', 'historial')]);
    expect(groups.map((g) => [g.labelKey, g.items.map((i) => i.to)])).toEqual([
      [null, ['cuentas']],
      ['d.control', ['cierres', 'historial']],
    ]);
    expect(groups[0]?.items[0]?.labelKey).toBe('d.accounts');
  });
  it('Ajustes es una fila: dentro está su lista, con el buscador', () => {
    const groups = restGroups([dest('accounts', 'cuentas'), dest('settings', 'ajustes')]);
    expect(groups.map((g) => g.items.map((i) => i.to))).toEqual([['cuentas', 'ajustes']]);
  });
  it('la sección que aún no tiene nada tampoco sale en la lista', () => {
    const control = dest('control', 'cierres', 'historial', 'preguntas');
    control.sections[2]!.needs = 'questions';
    expect(restGroups([control], new Set(['questions'] as const))[0]?.items.map((i) => i.to)).toEqual(['cierres', 'historial']);
  });
  it('sin nada que mostrar devuelve una lista vacía', () => {
    expect(restGroups([])).toEqual([]);
  });
});
