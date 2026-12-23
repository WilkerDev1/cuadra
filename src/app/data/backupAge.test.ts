import { describe, expect, it } from 'vitest';
import { ageText, backupAge, calendarDaysBetween } from './backupAge';

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h, 0, 0);

describe('cuánto hace del último respaldo', () => {
  const now = at(2026, 11, 27);
  it('sin respaldo, o con una fecha que no se lee, nunca se hizo y ya toca', () => {
    expect(backupAge(null, now, 30)).toEqual({ days: null, overdue: true });
    expect(backupAge('no-es-fecha', now, 30)).toEqual({ days: null, overdue: true });
  });
  it('cuenta días de calendario, no 24 horas', () => {
    expect(backupAge(at(2026, 11, 27, 0).toISOString(), at(2026, 11, 27, 23), 30)).toEqual({ days: 0, overdue: false });
    expect(backupAge(at(2026, 11, 26, 23).toISOString(), at(2026, 11, 27, 1), 30).days).toBe(1);
    expect(calendarDaysBetween(at(2026, 11, 24), at(2026, 11, 27))).toBe(3);
  });
  it('toca otro al cumplirse el plazo del recordatorio', () => {
    expect(backupAge(at(2026, 10, 28).toISOString(), now, 30)).toEqual({ days: 30, overdue: true });
    expect(backupAge(at(2026, 10, 29).toISOString(), now, 30)).toEqual({ days: 29, overdue: false });
    expect(backupAge(at(2026, 11, 20).toISOString(), now, 7).overdue).toBe(true);
  });
  it('un respaldo «del futuro» cuenta como hoy', () => {
    expect(backupAge(at(2026, 12, 5).toISOString(), now, 30).days).toBe(0);
  });
  it('en palabras: días, semanas y meses', () => {
    expect([null, 0, 1, 13, 14, 41, 59, 60, 95].map(ageText)).toEqual(['Nunca', 'Hoy', 'Hace 1 día', 'Hace 13 días', 'Hace 2 semanas', 'Hace 5 semanas', 'Hace 8 semanas', 'Hace 2 meses', 'Hace 3 meses']);
  });
});
