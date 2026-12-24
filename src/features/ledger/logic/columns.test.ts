import { describe, expect, it } from 'vitest';
import type { Field } from '../../../core';
import { columnsFor } from './columns';

const field = (id: string, role: Field['role'] = null, showInList = true) => ({ id, role, type: 'list', showInList, label: id }) as Field;
const fields = [field('proyecto'), field('cat', 'category'), field('persona', 'contact'), field('oculto', null, false), field('vacio')];
const filled = new Set(['proyecto', 'cat', 'persona', 'oculto']);
const keys = (width: number, single = false) => columnsFor({ width, single, fields, filled }).map((c) => (c.key === 'field' ? c.field.id : c.key));

describe('columnas de la tabla', () => {
  it('a lo ancho caben todas; ni las quitadas ni las que están vacías', () => {
    expect(keys(80)).toEqual(['cat', 'proyecto', 'persona', 'account', 'seq', 'amount']);
  });
  it('al estrecharse se caen por importancia, y el monto nunca', () => {
    expect(keys(70)).toEqual(['cat', 'proyecto', 'persona', 'account', 'amount']);
    expect(keys(60)).toEqual(['cat', 'proyecto', 'account', 'amount']);
    expect(keys(50)).toEqual(['cat', 'account', 'amount']);
    expect(keys(40)).toEqual(['cat', 'amount']);
    expect(keys(20)).toEqual(['amount']);
  });
  it('la categoría se ensancha para su icono con lo que sobra, sin quitarle el sitio a nadie', () => {
    const cat = (width: number) => columnsFor({ width, single: false, fields, filled })[0]!.width;
    expect(cat(80)).toBeGreaterThan(cat(70));
    expect(cat(70)).toBeGreaterThanOrEqual(9.5);
    expect(columnsFor({ width: 80, single: false, fields, filled }).reduce((sum, c) => sum + c.width, 0)).toBeLessThanOrEqual(80 - 2.75 - 18);
  });
  it('en una cuenta, el saldo en lugar de la cuenta', () => {
    expect(keys(80, true)).toEqual(['cat', 'proyecto', 'persona', 'seq', 'amount', 'balance']);
    expect(keys(40, true)).toEqual(['amount', 'balance']);
  });
  it('sin días en la lista, la fecha sale la primera y, por falta de sitio, solo le gana el monto', () => {
    const dated = (width: number, single = false) => columnsFor({ width, single, dated: true, fields, filled }).map((c) => (c.key === 'field' ? c.field.id : c.key));
    expect(dated(90)).toEqual(['date', 'cat', 'proyecto', 'persona', 'account', 'seq', 'amount']);
    // Donde sin fecha cabía la categoría, ahora va la fecha.
    expect(dated(40)).toEqual(['date', 'amount']);
    expect(dated(47, true)).toEqual(['date', 'amount', 'balance']);
    expect(dated(40, true)).toEqual(['date', 'amount']);
    expect(dated(37)).toEqual(['amount']);
  });
});
