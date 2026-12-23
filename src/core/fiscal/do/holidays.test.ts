import { describe, expect, it } from 'vitest';
import { deriveHolidays, easterSunday, holidayOn, holidaysOf, isBusinessDay, lastBusinessDay, nthBusinessDay, OFFICIAL_HOLIDAYS, onOrNextBusinessDay, shiftMonth } from './holidays';

describe('feriados', () => {
  it.each([
    [2024, '2024-03-31'],
    [2025, '2025-04-20'],
    [2026, '2026-04-05'],
    [2027, '2027-03-28'],
    [2028, '2028-04-16'],
    [2038, '2038-04-25'], // la más tardía posible
  ])('Pascua de %i: %s', (y, date) => {
    expect(easterSunday(y)).toBe(date);
  });

  it.each(Object.keys(OFFICIAL_HOLIDAYS).map(Number))('la regla de la Ley 139-97 da la lista oficial de %i', (y) => {
    expect(deriveHolidays(y)).toEqual(OFFICIAL_HOLIDAYS[y]!.holidays);
  });

  it.each([
    // [feriado, año, se celebra]
    ['kings', 2026, '2026-01-05'], // martes: lunes anterior
    ['kings', 2027, '2027-01-04'], // miércoles: lunes anterior
    ['labor', 2025, '2025-05-05'], // jueves: lunes siguiente
    ['constitution', 2026, '2026-11-09'], // viernes: lunes siguiente
    ['constitution', 2027, '2027-11-06'], // sábado: se queda
    ['labor', 2033, '2033-05-02'], // el 1 de mayo en domingo pasa al lunes
    ['restoration', 2026, '2026-08-16'], // los demás en domingo se quedan
    ['restoration', 2028, '2028-08-16'], // miércoles, pero hay toma de posesión: se queda
    ['restoration', 2029, '2029-08-20'], // jueves de un año cualquiera
    ['mercedes', 2026, '2026-09-24'], // jueves: no se traslada nunca
  ] as const)('%s de %i: %s', (key, y, date) => {
    expect(deriveHolidays(y).find((h) => h.key === key)?.date).toBe(date);
  });

  it('un año sin lista publicada sale sin confirmar', () => {
    expect(holidaysOf(2026).confirmed).toBe(true);
    expect(holidaysOf(2031)).toMatchObject({ confirmed: false, source: expect.stringContaining('139-97') });
    expect(holidaysOf(2031)).toBe(holidaysOf(2031));
  });
  it('ningún feriado trasladado cae en otro año', () => {
    for (let y = 2020; y < 2060; y += 1) for (const h of deriveHolidays(y)) expect(h.date.startsWith(`${y}-`)).toBe(true);
  });
});

describe('días laborables', () => {
  it.each([
    ['2026-01-10', '2026-01-12'], // sábado
    ['2027-01-10', '2027-01-11'], // domingo
    ['2026-02-27', '2026-03-02'], // viernes feriado
    ['2026-06-04', '2026-06-05'], // Corpus
    ['2026-08-15', '2026-08-17'], // sábado, y el domingo es feriado
    ['2026-12-25', '2026-12-28'],
    ['2026-12-10', '2026-12-10'],
  ])('%s pasa a %s', (from, to) => {
    expect(onOrNextBusinessDay(from)).toBe(to);
  });
  it('último laborable del mes', () => {
    expect(lastBusinessDay('2026-02')).toBe('2026-02-26'); // el 27 es feriado
    expect(lastBusinessDay('2027-02')).toBe('2027-02-26');
    expect(lastBusinessDay('2026-08')).toBe('2026-08-31');
  });
  it('tercer laborable: el calendario 2027 de la TSS', () => {
    const days = Array.from({ length: 12 }, (_, i) => Number(nthBusinessDay(`2027-${String(i + 1).padStart(2, '0')}`, 3).slice(8)));
    expect(days).toEqual([7, 3, 3, 5, 5, 3, 5, 4, 3, 5, 3, 3]);
  });
  it('holidayOn y isBusinessDay', () => {
    expect(holidayOn('2026-04-03')?.key).toBe('good_friday');
    expect(holidayOn('2026-04-02')).toBeNull(); // Jueves Santo no está en la lista
    expect(isBusinessDay('2026-04-02')).toBe(true);
    expect(() => holidayOn('2026-13-01')).toThrow(RangeError);
  });
  it('shiftMonth cruza años', () => {
    expect([shiftMonth('2026-12', 1), shiftMonth('2027-01', -1), shiftMonth('2026-03', -14)]).toEqual(['2027-01', '2026-12', '2025-01']);
  });
});
