import { describe, expect, it } from 'vitest';
import {
  canDeleteField,
  canDeleteOption,
  canReactivateOption,
  findDuplicateLabel,
  findOptions,
  NO_USE,
  rolesFor,
  splitActive,
  valuesBefore,
} from './fieldRules';

describe('splitActive', () => {
  it('separa activos e inactivos conservando el orden', () => {
    const items = [
      { id: 'a', active: true },
      { id: 'b', active: false },
      { id: 'c', active: true },
    ];
    const { active, inactive } = splitActive(items);
    expect(active.map((i) => i.id)).toEqual(['a', 'c']);
    expect(inactive.map((i) => i.id)).toEqual(['b']);
  });
});

describe('borrado', () => {
  it('un campo se borra solo sin ningún uso, anulados incluidos', () => {
    expect(canDeleteField({ total: 0, active: 0, voided: 0 })).toBe(true);
    expect(canDeleteField({ total: 1, active: 0, voided: 1 })).toBe(false);
    expect(canDeleteField(undefined)).toBe(false);
  });
  it('un campo que solo usa un fijo o una deuda tampoco se borra', () => {
    expect(canDeleteField({ total: 0, active: 0, voided: 0, elsewhere: true })).toBe(false);
  });
  it('una opción fusionada o usada no se borra', () => {
    expect(canDeleteOption({ mergedIntoId: null }, NO_USE)).toBe(true);
    expect(canDeleteOption({ mergedIntoId: null }, { movements: 3, elsewhere: false })).toBe(false);
    expect(canDeleteOption({ mergedIntoId: null }, { movements: 0, elsewhere: true })).toBe(false);
    expect(canDeleteOption({ mergedIntoId: 'x' }, NO_USE)).toBe(false);
    expect(canDeleteOption({ mergedIntoId: null }, undefined)).toBe(false);
  });
});

describe('valuesBefore', () => {
  it('solo guarda lo que el parche cambia, también si estaba vacío', () => {
    const option = { label: 'Vale', color: null as string | null, appliesTo: 'both' };
    expect(valuesBefore(option, { label: 'Bono' })).toEqual({ label: 'Vale' });
    expect(valuesBefore(option, { color: 'rojo' })).toEqual({ color: null });
  });
});

describe('findDuplicateLabel', () => {
  const fields = [
    { id: '1', label: 'Categoría', active: true },
    { id: '2', label: 'Fondo', active: false },
  ];
  it('compara sin tildes ni mayúsculas', () => {
    expect(findDuplicateLabel('categoria', fields)).toBe(true);
    expect(findDuplicateLabel('CATEGORÍA', fields, '1')).toBe(false);
  });
  it('los inactivos no cuentan', () => {
    expect(findDuplicateLabel('Fondo', fields)).toBe(false);
  });
  it('vacío no es duplicado', () => {
    expect(findDuplicateLabel('  ', fields)).toBe(false);
  });
});

describe('canReactivateOption', () => {
  it('vuelve lo desactivado, no lo que se fusionó', () => {
    expect(canReactivateOption({ active: false, mergedIntoId: null })).toBe(true);
    expect(canReactivateOption({ active: false, mergedIntoId: 'otra' })).toBe(false);
    expect(canReactivateOption({ active: true, mergedIntoId: null })).toBe(false);
  });
});

describe('rolesFor', () => {
  const campo = { id: 'a', type: 'list' as const, role: null };
  it('solo lo que va con el tipo y no hace ya otro campo activo', () => {
    const others = [
      { id: 'b', role: 'category' as const, active: true },
      { id: 'c', role: 'fund' as const, active: false },
    ];
    expect(rolesFor(campo, others)).toEqual(['contact', 'fund', 'cost_center', 'payment_method']);
    expect(rolesFor({ ...campo, type: 'text' }, others)).toEqual(['reference']);
    expect(rolesFor({ ...campo, type: 'date' }, others)).toEqual([]);
  });
  it('conserva el que ya tiene, aunque no sea de los suyos', () => {
    expect(rolesFor({ ...campo, role: 'reference' }, [])[0]).toBe('reference');
    expect(rolesFor({ ...campo, type: 'bool', role: 'reconciled' }, [])).toEqual([]);
  });
});

describe('findOptions', () => {
  const op = (label: string) => ({ id: label, label }) as never;
  const options = [op('Electricidad'), op('Café'), op('Cafetería')];
  it('sin nada escrito están todas y se pueden ordenar', () => {
    expect(findOptions(options, ' ')).toEqual({ options, exact: false, all: true });
  });
  it('busca sin tildes y avisa si ya hay una igual', () => {
    const { options: found, exact, all } = findOptions(options, 'CAFE');
    expect([found.map((o) => o.label), exact, all]).toEqual([['Café', 'Cafetería'], true, false]);
  });
});
