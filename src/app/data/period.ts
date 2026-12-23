// El periodo de Análisis: uno solo para Resumen, Informes, Libros e Impuestos. Vive en la dirección (`?periodo=`) y las
// pestañas lo llevan de una a otra (`carries` en `registry/destinations.ts`).
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { presetRange, type DateRange, type IsoDate, type PeriodPreset } from '../../core';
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
    const period = parsePeriodParam(raw) ?? ANALYSIS_PERIOD;
    return { period, ...periodDates(period, today), setPeriod };
  }, [raw, today, setPeriod]);
}
