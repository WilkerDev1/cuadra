// Doble sueldo: la doceava parte de lo ganado en el año.
import { describe, expect, it } from 'vitest';
import { christmasBonus, isBonusText, isSalaryText } from './salary-bonus';

const months = (from: number, to: number, amountMinor: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ date: `2026-${String(from + i).padStart(2, '0')}-28`, amountMinor }));

describe('doble sueldo', () => {
  it('lo ganado más lo que falta del año, entre doce', () => {
    const b = christmasBonus({ earned: months(1, 6, 4_200_000), expected: months(7, 12, 4_200_000), today: '2026-06-30' });
    expect(b).toEqual({ year: 2026, date: '2026-12-20', amountMinor: 4_200_000, earnedMinor: 50_400_000, since: '2026-01-28', state: 'expected' });
  });
  it('un aumento a mitad de año pesa lo que pesa', () => {
    expect(christmasBonus({ earned: months(1, 6, 4_000_000), expected: months(7, 12, 4_600_000), today: '2026-06-30' })!.amountMinor).toBe(4_300_000);
  });
  it('quien empezó en septiembre cobra la parte de esos meses, y se dice desde cuándo', () => {
    expect(christmasBonus({ earned: [], expected: months(9, 12, 3_000_000), today: '2026-08-30' })).toMatchObject({ amountMinor: 1_000_000, since: '2026-09-28' });
  });
  it('el resto se redondea al centavo', () => {
    expect(christmasBonus({ earned: [{ date: '2026-01-30', amountMinor: 100 }], expected: [], today: '2026-02-01' })!.amountMinor).toBe(8);
    expect(christmasBonus({ earned: [{ date: '2026-01-30', amountMinor: 102 }], expected: [], today: '2026-02-01' })!.amountMinor).toBe(9); // 8.5
  });
  it('lo de otro año no cuenta', () => {
    expect(christmasBonus({ earned: [{ date: '2025-12-30', amountMinor: 9_999 }, ...months(1, 1, 1_200)], expected: [{ date: '2027-01-30', amountMinor: 9_999 }], today: '2026-02-01' })).toMatchObject({ earnedMinor: 1_200, amountMinor: 100 });
  });
  it('pasado el 20 sigue esperándose hasta fin de año; en enero ya mira al siguiente', () => {
    expect(christmasBonus({ earned: months(1, 11, 100), expected: months(12, 12, 100), today: '2026-12-22' })).toMatchObject({ state: 'late' });
    expect(christmasBonus({ earned: months(1, 12, 100), expected: [], today: '2027-01-02' })).toBeNull();
  });
  it('sin sueldo no hay nada que estimar', () => expect(christmasBonus({ earned: [], expected: [], today: '2026-06-30' })).toBeNull());
});

describe('reconocer las palabras', () => {
  it.each(['Doble sueldo', 'Regalía pascual', 'regalia', 'Salario de Navidad', 'DOBLE SUELDO 2026', 'Sueldo 13'])('«%s» es el doble sueldo', (t) => expect(isBonusText(t)).toBe(true));
  it.each(['Sueldo', 'Salario', 'Regalo de Navidad', 'Regalos', 'Bono'])('«%s» no lo es', (t) => expect(isBonusText(t)).toBe(false));
  it.each(['Sueldo', 'Salario quincenal', 'Nómina', 'nomina empresa', 'Quincena'])('«%s» es el sueldo', (t) => expect(isSalaryText(t)).toBe(true));
  it.each(['Doble sueldo', 'Venta', 'Alquiler cobrado', 'Regalía'])('«%s» no es el sueldo', (t) => expect(isSalaryText(t)).toBe(false));
});
