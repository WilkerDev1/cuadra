// El periodo de Análisis: uno solo para Resumen, Informes, Libros e Impuestos. Vive en la dirección (`?periodo=`) y las
// pestañas lo llevan de una a otra (`carries` en `registry/destinations.ts`).
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { addMonths, cashEnd, monthKey, monthRange, presetRange, type DateRange, type IsoDate, type PeriodPreset, type PeriodRules } from '../../core';
import { dateStyle } from '../../core/dates';
import { t } from '../../i18n';
import { formatDate, formatDayMonth, formatPeriod } from '../../i18n/format';
import { useSpaceClock } from './hooks';
import { formatPeriodParam, PARAM, parsePeriodParam } from './txFilterUrl';

/** Mientras nadie elija otro. */
export const ANALYSIS_PERIOD: DateRange = { preset: 'this_year' };
export const ANALYSIS_PRESETS: readonly PeriodPreset[] = ['this_month', 'last_month', 'this_quarter', 'last_quarter', 'this_year', 'last_year', 'last_12_months', 'all'];

/** Fechas concretas de un periodo, con el mes del espacio (`rules`). Sin `to`, hoy: un documento siempre dice hasta cuándo. */
export function periodDates(period: DateRange, today: IsoDate, rules?: PeriodRules): { from: IsoDate | null; to: IsoDate } {
  const { from, to } = 'preset' in period ? presetRange(period.preset, today, rules) : { from: period.from ?? null, to: period.to ?? null };
  return { from, to: to ?? (from !== null && from > today ? from : today) };
}

/**
 * Unas fechas que son las de «Este año» se llaman «Este año», también cortadas en hoy, que es hasta donde se cuenta:
 * una cifra abre su mayor con las fechas que contó y el rótulo no cambia.
 */
export function namedPeriod(range: DateRange, today: IsoDate, rules?: PeriodRules): DateRange {
  if ('preset' in range) return range;
  const dates = periodDates(range, today, rules);
  const preset = ANALYSIS_PRESETS.find((p) => {
    const of = periodDates({ preset: p }, today, rules);
    return of.from === dates.from && (of.to === dates.to || cashEnd(of, today) === dates.to);
  });
  return preset === undefined ? range : { preset };
}

export interface AnalysisPeriod {
  period: DateRange;
  from: IsoDate | null;
  to: IsoDate;
  setPeriod: (next: DateRange) => void;
}

/** El periodo de la pantalla, leído de la dirección. Cambiarlo no deja una entrada en el historial. */
export function useAnalysisPeriod(): AnalysisPeriod {
  const [search, setSearch] = useSearchParams();
  const clock = useSpaceClock();
  const raw = search.get(PARAM.period);
  const setPeriod = useCallback(
    (next: DateRange) =>
      setSearch(
        (now) => {
          const out = new URLSearchParams(now);
          out.set(PARAM.period, formatPeriodParam(next));
          return out;
        },
        { replace: true },
      ),
    [setSearch],
  );
  return useMemo(() => {
    const today = clock.today();
    const period = namedPeriod(parsePeriodParam(raw) ?? ANALYSIS_PERIOD, today, clock.rules);
    return { period, ...periodDates(period, today, clock.rules), setPeriod };
  }, [raw, clock, setPeriod]);
}

/**
 * «2026», «noviembre 2026», «T4 2026», «1–23 dic 2026», «1 mar al 15 abr 2026» o «hasta el 30 jun 2026».
 * Con `today`, unas fechas sueltas de este año no lo repiten: «1–23 dic».
 */
export function periodText(from: IsoDate | null, to: IsoDate, today?: IsoDate): string {
  if (from === null) return t('ui.period.until', { to: formatDate(to) });
  if (from.endsWith('-01-01') && to === `${from.slice(0, 4)}-12-31`) return formatPeriod(from, 'year');
  if (from.endsWith('-01') && monthRange(monthKey(to)).to === to) {
    if (from.slice(0, 7) === to.slice(0, 7)) return formatPeriod(from, 'month');
    if (Number(from.slice(5, 7)) % 3 === 1 && addMonths(from, 2).slice(0, 7) === to.slice(0, 7)) return formatPeriod(from, 'quarter');
  }
  if (from === to) return formatDate(from);
  // Con la fecha en letras, el año va una sola vez.
  if (from.slice(0, 4) !== to.slice(0, 4) || dateStyle() !== 'words') return t('ui.period.range', { from: formatDate(from), to: formatDate(to) });
  const year = today?.slice(0, 4) === to.slice(0, 4) ? '' : ` ${to.slice(0, 4)}`;
  const end = `${formatDayMonth(to)}${year}`;
  return from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))}–${end}` : t('ui.period.range', { from: formatDayMonth(from), to: end });
}
