import { describe, expect, it } from 'vitest';
import { formatProblem, phoneText, tidy, whileTyping } from './formats';

describe('datos con forma', () => {
  it('el teléfono se parte solo, y lo de otro país se respeta', () => {
    expect(['8095550143', '(809) 555-0143', '809 555', '18095550143', '+34 600 000 000', '809-555-0143 ext. 4', '080955501437'].map(phoneText)).toEqual([
      '809-555-0143', '809-555-0143', '809-555', '1-809-555-0143', '+34 600 000 000', '809-555-0143 ext. 4', '080955501437',
    ]);
    expect(whileTyping('phone', '809')).toBe('809');
    expect(whileTyping('phone', '8095')).toBe('809-5');
  });
  it('el RNC y la cédula, al terminar', () => {
    expect(tidy('taxId', ' 101010632 ')).toBe('1-01-01063-2');
    expect(whileTyping('taxId', '101010632')).toBe('101010632');
    expect(whileTyping('taxId', '40212345678')).toBe('402-1234567-8');
    expect(tidy('taxId', 'AB123')).toBe('AB123');
  });
  it('dice qué falta, y vacío no falta nada', () => {
    expect(formatProblem('phone', '809-555')).toBe('phone.short');
    expect(formatProblem('phone', '+34 600')).toBeNull();
    expect(formatProblem('email', 'ventas')).toBe('email.at');
    expect(formatProblem('email', 'ventas@negocio')).toBe('email.end');
    expect(formatProblem('email', 'ventas@negocio.do')).toBeNull();
    expect(formatProblem('taxId', '1234')).toBe('taxId.length');
    expect(formatProblem('taxId', '1-01-01063-3')).toBe('taxId.digit');
    expect(formatProblem('taxId', '1-01-01063-2')).toBeNull();
    expect((['phone', 'email', 'taxId'] as const).map((f) => formatProblem(f, ' '))).toEqual([null, null, null]);
  });
});
