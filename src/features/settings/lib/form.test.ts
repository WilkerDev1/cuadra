import { describe, expect, it } from 'vitest';
import { bornShape, sameShape, shapeOf } from './form';

const f = (id: string, active = true) => ({ id, key: `k_${id}`, active });

describe('el formulario como venía', () => {
  it('los de la plantilla vuelven en su orden y puestos; los propios van detrás', () => {
    const now = [f('propio'), f('fecha'), f('categoria'), f('fondo', false), f('viejo', false)];
    expect(bornShape(now, ['k_categoria', 'k_fondo', 'k_fecha'])).toEqual({ shown: ['categoria', 'fondo', 'fecha', 'propio'], hidden: ['viejo'] });
  });
  it('sin plantilla no hay a qué volver', () => {
    const now = [f('a'), f('b', false)];
    expect(bornShape(now, [])).toEqual(shapeOf(now));
    expect(bornShape(now, ['k_borrado'])).toEqual({ shown: ['a'], hidden: ['b'] });
  });
  it('compara lo que se ve y su orden', () => {
    expect(sameShape(shapeOf([f('a'), f('b')]), shapeOf([f('b'), f('a')]))).toBe(false);
    expect(sameShape(shapeOf([f('a'), f('b', false)]), shapeOf([f('a')]))).toBe(true);
  });
});
