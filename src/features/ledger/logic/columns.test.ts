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
  it('en una cuenta, el saldo en lugar de la cuenta', () => {
    expect(keys(80, true)).toEqual(['cat', 'proyecto', 'persona', 'seq', 'amount', 'balance']);
    expect(keys(40, true)).toEqual(['amount', 'balance']);
  });
});
