import { describe, expect, it } from 'vitest';
import { dropIndex, mergeOrder, moveTo } from './order';

describe('ordenar', () => {
  it('mueve una pieza y nunca se sale de la lista', () => {
    expect(moveTo(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveTo(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveTo(['a', 'b', 'c'], 1, 9)).toEqual(['a', 'c', 'b']);
    expect(moveTo(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
  });

  it('cae donde su centro pasa el de la vecina', () => {
    const middles = [10, 30, 50, 70];
    expect(dropIndex(middles, 0, 12)).toBe(0);
    expect(dropIndex(middles, 0, 31)).toBe(1);
    expect(dropIndex(middles, 0, 200)).toBe(3);
    expect(dropIndex(middles, 3, 29)).toBe(1);
    expect(dropIndex(middles, 3, -5)).toBe(0);
  });

  it('no pasa por delante de las fijas', () => {
    expect(dropIndex([10, 30, 50], 2, -5, 1)).toBe(1);
  });

  it('lo que no se ve se queda detrás de su vecino', () => {
    // «facturas» es de un módulo apagado: al ordenar lo demás sigue detrás de «cuentas».
    expect(mergeOrder(['mes', 'cuentas', 'facturas', 'ultimos'], ['mes', 'cuentas', 'ultimos'], ['cuentas', 'mes', 'ultimos'])).toEqual(['cuentas', 'facturas', 'mes', 'ultimos']);
    expect(mergeOrder(['oculta', 'a', 'b'], ['a', 'b'], ['b', 'a'])).toEqual(['oculta', 'b', 'a']);
    // Quitar una no arrastra a la oculta que la seguía.
    expect(mergeOrder(['a', 'b', 'oculta'], ['a', 'b'], ['a'])).toEqual(['a', 'oculta']);
    expect(mergeOrder([], ['a', 'b'], ['b', 'a'])).toEqual(['b', 'a']);
  });
});
