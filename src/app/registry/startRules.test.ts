import { describe, expect, it } from 'vitest';
import { canStart, inSpace } from './startRules';

const FREE = { hidden: false, lent: false, archived: false };

describe('Si una pantalla vacía invita a crear', () => {
  it('invita cuando nada lo impide', () => expect(canStart(FREE)).toBe(true));
  it.each([['los montos tapados', { hidden: true }], ['el aparato prestado', { lent: true }], ['el espacio archivado', { archived: true }]])('con %s, no', (_, why) => {
    expect(canStart({ ...FREE, ...why })).toBe(false);
  });
});

describe('Las piezas de cada espacio', () => {
  const items = [{ id: 'fixed' }, { id: 'invoice', module: 'invoices' }, { id: 'san', module: 'san' }];
  it('las de un módulo apagado no se ofrecen y las demás siguen en su orden', () => expect(inSpace(items, ['san']).map((i) => i.id)).toEqual(['fixed', 'san']));
  it('sin ningún módulo quedan las de siempre', () => expect(inSpace(items, []).map((i) => i.id)).toEqual(['fixed']));
});
