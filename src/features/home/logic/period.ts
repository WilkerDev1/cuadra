// Periodo del panel: tipo (semana, quincena, mes, trimestre, año, 12 meses) y desplazamiento hacia atrás desde hoy.
// Puro: recibe `today` y las reglas del espacio y devuelve rangos; nunca lee el reloj.
import {
  addDays, CALENDAR, halfRange, monthKey, monthRange, periodKey, periodKeyStart, shiftMonth, weekRange,
  type DashboardOptions, type DateRange, type IsoDate, type PayCadence, type PeriodPreset, type PeriodRules,
} from '../../../core';

export type PeriodKind = PayCadence | 'quarter' | 'year' | '12m';
const ALWAYS: readonly PeriodKind[] = ['month', 'quarter', 'year', '12m'];
/** Los tamaños que se ofrecen: los de siempre y, delante, el del espacio si es más corto que un mes. */
export const periodKinds = (unit: PayCadence): readonly PeriodKind[] => (unit === 'month' ? ALWAYS : [unit, ...ALWAYS]);

export interface PeriodSel {
  kind: PeriodKind;
  /** 0 = el periodo actual; −1 el anterior… Nunca positivo (no hay datos del futuro). */
  offset: number;
}

/** Rango cerrado [from, to] del periodo elegido. */
export function periodRange(sel: PeriodSel, today: IsoDate, rules: PeriodRules = CALENDAR): { from: IsoDate; to: IsoDate } {
  const off = Math.min(0, Math.trunc(sel.offset));
  const month = monthKey(today, rules);
  const months = (first: string, n: number) => ({ from: monthRange(first, rules).from, to: monthRange(shiftMonth(first, n - 1), rules).to });
  switch (sel.kind) {
    case 'week':
      return weekRange(addDays(today, off * 7), rules);
    case 'half_month': {
      let half = halfRange(today, rules);
      for (let i = off; i < 0; i += 1) half = halfRange(addDays(half.from, -1), rules);
      return half;
    }
    case 'month':
      return months(shiftMonth(month, off), 1);
    case 'quarter':
      return months(shiftMonth(monthKey(periodKeyStart(periodKey(today, 'quarter', rules), 'quarter', rules), rules), off * 3), 3);
    case 'year':
      return months(shiftMonth(`${month.slice(0, 4)}-01`, off * 12), 12);
    case '12m':
      return months(shiftMonth(month, off * 12 - 11), 12);
  }
}

/** La quincena no tiene nombre propio en los filtros: va con sus fechas. */
const PRESET: Record<Exclude<PeriodKind, 'half_month'>, PeriodPreset> = {
  week: 'this_week',
  month: 'this_month',
  quarter: 'this_quarter',
  year: 'this_year',
  '12m': 'last_12_months',
};

/** El preset equivalente cuando el periodo es el actual (para `?periodo=`), si no `null`. */
export function presetFor(sel: PeriodSel): PeriodPreset | null {
  return sel.offset === 0 && sel.kind !== 'half_month' ? PRESET[sel.kind] : null;
}

/** DateRange del filtro: preset si es el actual (enlaces legibles), rango explícito si no. */
export function periodFilter(sel: PeriodSel, today: IsoDate, rules: PeriodRules = CALENDAR): DateRange {
  const preset = presetFor(sel);
  return preset === null ? periodRange(sel, today, rules) : { preset };
}

/** Los últimos movimientos que se piden, como poco. */
export const RECENT = 9;

/** Opciones de `queries.dashboard` para el escritorio. */
export function desktopOptions(sel: PeriodSel, today: IsoDate, extra: Pick<DashboardOptions, 'breakdown' | 'measure'> = {}, rules: PeriodRules = CALENDAR): DashboardOptions {
  return {
    period: periodFilter(sel, today, rules),
    months: 12,
    seriesUnit: 'week',
    topLimit: 5,
    recentLimit: RECENT,
    ...extra,
  };
}

/** Opciones del inicio móvil: el periodo en curso del espacio y su saldo día a día. */
export function mobileOptions(unit: PayCadence, today: IsoDate, rules: PeriodRules): DashboardOptions {
  return { period: periodFilter({ kind: unit, offset: 0 }, today, rules), months: 2, seriesUnit: 'day', topLimit: 1, recentLimit: 14 };
}

/** ¿El mes `key` (`YYYY-MM`) cae dentro del rango? */
export function monthInRange(key: string, range: { from: IsoDate | null; to: IsoDate | null }): boolean {
  const { from, to } = monthRange(key);
  return (range.from === null || to >= range.from) && (range.to === null || from <= range.to);
}

/** Lee `?p=month:-1` (estado del panel en la URL); sin él, o con valores raros, el periodo en curso del espacio. */
export function parsePeriodParam(raw: string | null, unit: PayCadence = 'month'): PeriodSel {
  if (raw === null) return { kind: unit, offset: 0 };
  const [kind, off] = raw.split(':');
  const k = periodKinds(unit).find((x) => x === kind) ?? unit;
  const n = Number(off ?? '0');
  return { kind: k, offset: Number.isInteger(n) && n <= 0 && n >= -120 ? n : 0 };
}

export function formatPeriodParam(sel: PeriodSel): string {
  return sel.offset === 0 ? sel.kind : `${sel.kind}:${sel.offset}`;
}

/** «octubre 2026» → «octubre» si es del mismo año que `current` (comparaciones más cortas). */
export function shortPeriodLabel(label: string, current: string): string {
  const year = /(\d{4})$/.exec(label)?.[1];
  const curYear = /(\d{4})$/.exec(current)?.[1];
  return year !== undefined && year === curYear && /\D/.test(label.slice(0, -4).trim()) ? label.slice(0, -4).trim() : label;
}
