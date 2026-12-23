import { describe, expect, it } from 'vitest';
import { dayLabel, dayMonthLabel, setDateStyle } from '../../core/dates';
import { formatDate, formatDayMonth, formatLongDay } from '../../i18n/format';
import { stillQuery } from './lessMotion';
import { DEFAULT_PREFS, readPrefs } from './prefs';

describe('preferencias del aparato', () => {
  it('lo guardado vale si cumple; lo raro vuelve a lo de siempre', () => {
    expect(readPrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(readPrefs('basura')).toEqual(DEFAULT_PREFS);
    expect(readPrefs({ textSize: 'larger', tableDensity: 'enorme', hideAmounts: 1, otra: true })).toEqual({ ...DEFAULT_PREFS, textSize: 'larger' });
  });

  it('«Menos movimiento» hace que se cumplan las consultas de movimiento reducido', () => {
    expect(stillQuery('(prefers-reduced-motion: reduce)')).toBe('(min-width: 0px)');
    expect(stillQuery('(width >= 600px) and (prefers-reduced-motion:no-preference)')).toBe('(width >= 600px) and (max-width: 0px)');
    expect(stillQuery('(width >= 600px)')).toBe('(width >= 600px)');
  });

  it('la fecha se escribe igual en el núcleo y en las pantallas', () => {
    const all = () => [dayLabel('2026-03-04'), formatDate('2026-03-04'), dayMonthLabel('2026-03-04'), formatDayMonth('2026-03-04'), formatLongDay('2026-03-04')];
    try {
      expect(all()).toEqual(['4 mar 2026', '4 mar 2026', '4 mar', '4 mar', 'miércoles 4 mar']);
      setDateStyle('numbers');
      expect(all()).toEqual(['04/03/2026', '04/03/2026', '04/03', '04/03', 'miércoles 04/03']);
      setDateStyle('iso');
      expect(all()).toEqual(['2026-03-04', '2026-03-04', '03-04', '03-04', 'miércoles 03-04']);
    } finally {
      setDateStyle('words');
    }
  });
});
