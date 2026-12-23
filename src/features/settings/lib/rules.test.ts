import { describe, expect, it } from 'vitest';
import { Money } from '../../../core';
import { signalFloor } from './rules';

const floor = (typed: string) =>
  signalFloor(typed, (text) => {
    const r = Money.parse(text, { locale: 'es-DO', currency: { code: 'DOP', symbol: 'RD$', minorDigits: 2 } });
    return r.ok ? r.value : null;
  });

describe('el monto desde el que avisa una señal', () => {
  it('vacío o cero: desde cualquiera', () => {
    expect(floor('')).toBe(0);
    expect(floor('  ')).toBe(0);
    expect(floor('0')).toBe(0);
  });
  it('se lee en céntimos, con sus miles', () => {
    expect(floor('1,500.50')).toBe(150_050);
  });
  it('lo que no es un monto, o es negativo, no se guarda', () => {
    expect(floor('mil')).toBeNull();
    expect(floor('-20')).toBeNull();
  });
});
