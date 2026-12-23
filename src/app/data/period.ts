// El periodo de Análisis: uno solo para Resumen, Informes, Libros e Impuestos. Vive en la dirección (`?periodo=`) y las
// pestañas lo llevan de una a otra (`carries` en `registry/destinations.ts`).
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { addMonths, monthKey, monthRange, presetRange, type DateRange, type IsoDate, type PeriodPreset } from '../../core';
import { t } from '../../i18n';
import { formatDate, formatPeriod } from '../../i18n/format';
import { useToday } from '../state/day';
import { formatPeriodParam, PARAM, parsePeriodParam } from './txFilterUrl';

/** Mientras nadie elija otro. */
export const ANALYSIS_PERIOD: DateRange = { preset: 'this_year' };
export const ANALYSIS_PRESETS: readonly PeriodPreset[] = ['this_month', 'last_month', 'this_quarter', 'last_quarter', 'this_year', 'last_year', 'last_12_months', 'all'];

/** Fechas concretas de un periodo. Sin `to`, hoy: un documento siempre dice hasta cuándo. */
export function periodDates(period: DateRange, today: IsoDate): { from: IsoDate | null; to: IsoDate } {
  const { from, to } = 'preset' in period ? presetRange(period.preset, today) : { from: period.from ?? null, to: period.to ?? null };
  return { from, to: to ?? (from !== null && from > today ? from : today) };
}

/** Unas fechas que son las de «Este año» se llaman «Este año»: una cifra abre su mayor con fechas y el rótulo no cambia. */
export function namedPeriod(range: DateRange, today: IsoDate): DateRange {
  if ('preset' in range) return range;
  const dates = periodDates(range, today);
  const preset = ANALYSIS_PRESETS.find((p) => {
    const of = periodDates({ preset: p }, today);
    return of.from === dates.from && of.to === dates.to;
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
  const today = useToday();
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
    const period = namedPeriod(parsePeriodParam(raw) ?? ANALYSIS_PERIOD, today);
    return { period, ...periodDates(period, today), setPeriod };
  }, [raw, today, setPeriod]);
}

/** «2026», «noviembre 2026», «T4 2026», «1 mar 2026 al 15 abr 2026» o «hasta el 30 jun 2026». */
export function periodText(from: IsoDate | null, to: IsoDate): string {
  if (from === null) return t('ui.period.until', { to: formatDate(to) });
  if (from.endsWith('-01-01') && to === `${from.slice(0, 4)}-12-31`) return formatPeriod(from, 'year');
  if (from.endsWith('-01') && monthRange(monthKey(to)).to === to) {
    if (from.slice(0, 7) === to.slice(0, 7)) return formatPeriod(from, 'month');
    if (Number(from.slice(5, 7)) % 3 === 1 && addMonths(from, 2).slice(0, 7) === to.slice(0, 7)) return formatPeriod(from, 'quarter');
  }
  return from === to ? formatDate(from) : t('ui.period.range', { from: formatDate(from), to: formatDate(to) });
}
