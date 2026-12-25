import { describe, expect, it } from 'vitest';
import { byDays, ORDERS, parseOrder, type Order } from './order';

const names = Object.keys(ORDERS) as Order[];

describe('el orden en la dirección', () => {
  it('cada palabra se lee como ella misma', () => {
    expect(names).toEqual(['recientes', 'antiguos', 'mayor', 'menor', 'anotados']);
    for (const name of names) expect(parseOrder(name)).toBe(name);
  });
  it('sin nada o con basura, los recientes', () => {
    for (const bad of [null, '', 'Mayor', 'mayor ', 'monto', 'toString', '__proto__']) expect(parseOrder(bad)).toBe('recientes');
  });
  it('solo por fecha va en días', () => {
    expect(names.filter(byDays)).toEqual(['recientes', 'antiguos']);
  });
  it('cada uno pide al núcleo lo suyo', () => {
    expect(ORDERS).toEqual({
      recientes: { by: 'date', dir: 'desc' },
      antiguos: { by: 'date', dir: 'asc' },
      mayor: { by: 'amount', dir: 'desc' },
      menor: { by: 'amount', dir: 'asc' },
      anotados: { by: 'recorded_at', dir: 'desc' },
    });
  });
});
