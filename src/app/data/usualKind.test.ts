import { expect, it } from 'vitest';
import { usualKind } from './queryDefs';

it('Nuevo abre con el tipo de la mayoría de lo último anotado; un cobro suelto no lo cambia', () => {
  const mix = (income: number, expense: number) => [...Array<'income'>(income).fill('income'), ...Array<'expense'>(expense).fill('expense')];
  expect(usualKind([])).toBe('expense');
  expect(usualKind(mix(1, 9))).toBe('expense');
  expect(usualKind(mix(5, 5))).toBe('expense');
  expect(usualKind(mix(6, 4))).toBe('income');
});
