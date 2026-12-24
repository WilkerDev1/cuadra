// El ritmo del periodo, sin React: qué tramo está elegido en el dibujo, cuánto suma y cómo se dice.
import type { IsoDate, LedgerRhythm, RhythmStep, TxFilter } from '../../../core';
import { isIsoDate } from '../../../core';
import { dayDiff, formatDate, formatDayMonth, formatMonthName, formatPeriod, formatWeekdayShort } from '../../../i18n/format';

/** Un tramo del periodo: unos días o los de unos pasos del dibujo. */
export interface Stretch {
  from: IsoDate;
  to: IsoDate;
}
/** De qué paso a qué paso, los dos incluidos. */
export type StepRange = readonly [first: number, last: number];

export const parseStretch = (value: string | null): Stretch | null => {
  const [from, to, ...rest] = (value ?? '').split('..');
  return isIsoDate(from) && isIsoDate(to) && rest.length === 0 && from <= to ? { from, to } : null;
};
export const formatStretch = ({ from, to }: Stretch): string => `${from}..${to}`;

/** El mismo filtro, solo en ese tramo. */
export const within = (filter: TxFilter, stretch: Stretch | null): TxFilter => (stretch === null ? filter : { ...filter, period: { from: stretch.from, to: stretch.to } });

/** Los pasos que toca un tramo. `null` si cae fuera: el enlace es de otro periodo. */
export function rangeOf(steps: readonly RhythmStep[], stretch: Stretch | null): StepRange | null {
  if (stretch === null) return null;
  const first = steps.findIndex((s) => s.to >= stretch.from);
  const last = steps.findLastIndex((s) => s.from <= stretch.to);
  return first < 0 || last < first ? null : [first, last];
}
export const stretchOf = (steps: readonly RhythmStep[], [a, b]: StepRange): Stretch => ({ from: steps[a]!.from, to: steps[b]!.to });

/** Lo que entró y salió en un tramo. Lo fechado después de hoy no cuenta, salvo que todo el tramo lo sea: como en la lista (`cashEnd`). */
export function sumOf(steps: readonly RhythmStep[], [a, b]: StepRange, today: IsoDate): { inMinor: number; outMinor: number } {
  const ahead = steps[a]!.from > today;
  return steps.slice(a, b + 1).reduce(
    (sum, { inMinor, outMinor, later }) => ({ inMinor: sum.inMinor + inMinor + (ahead ? (later?.inMinor ?? 0) : 0), outMinor: sum.outMinor + outMinor + (ahead ? (later?.outMinor ?? 0) : 0) }),
    { inMinor: 0, outMinor: 0 },
  );
}

/** El tramo de al lado, igual de largo. `null` si no queda. */
export function nextTo([a, b]: StepRange, way: 1 | -1, count: number): StepRange | null {
  const [x, y] = [a + way, b + way];
  return x < 0 || y >= count ? null : [x, y];
}

const cap = (text: string): string => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** «Hoy», «mié 23 dic», «19 al 20 dic», «marzo 2026», «marzo a mayo 2026», «2025». */
export function stretchLabel(unit: LedgerRhythm['unit'], { from, to }: Stretch, today: IsoDate): string {
  if (unit === 'month' || unit === 'year') {
    const [a, b] = [formatPeriod(from, unit), formatPeriod(to, unit)];
    if (a === b) return a;
    return unit === 'month' && from.slice(0, 4) === to.slice(0, 4) ? `${formatMonthName(Number(from.slice(5, 7)))} a ${b}` : `${a} a ${b}`;
  }
  if (from === to) {
    const away = dayDiff(from, today);
    return away === 0 ? 'hoy' : away === -1 ? 'ayer' : `${formatWeekdayShort(from)} ${formatDayMonth(from)}`;
  }
  const end = to.slice(0, 4) === today.slice(0, 4) ? formatDayMonth(to) : formatDate(to);
  return from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))} al ${end}` : `${formatDayMonth(from)} al ${end}`;
}

/** Lo escrito bajo cada paso: pocos, los que orientan. `null` donde no se escribe nada. El de hoy va siempre. */
export function ticksOf({ unit, steps }: LedgerRhythm, today: IsoDate): Array<string | null> {
  const now = steps.findIndex((s) => s.from <= today && today <= s.to);
  const month = (iso: IsoDate) => cap(formatMonthName(Number(iso.slice(5, 7))).slice(0, 3));
  const text = (s: RhythmStep, i: number): string | null => {
    const before = steps[i - 1];
    if (unit === 'year') return s.from.slice(0, 4);
    // Con más de año y medio, solo el año, donde empieza.
    // Con más de doce, uno sí y uno no, contando desde el último: en el teléfono no caben todos.
    if (unit === 'month') return steps.length <= 18 ? (steps.length > 12 && (steps.length - 1 - i) % 2 === 1 ? null : month(s.from)) : before === undefined || before.from.slice(0, 4) !== s.from.slice(0, 4) ? s.from.slice(0, 4) : null;
    if (unit === 'week') return before === undefined || before.to.slice(0, 7) !== s.to.slice(0, 7) ? month(s.to) : null;
    const day = Number(s.from.slice(8));
    if (steps.length <= 10) return `${formatWeekdayShort(s.from)} ${day}`;
    return day === 1 && i > 0 ? month(s.from) : day % 7 === 1 && day < 29 + (i === 0 ? 7 : 0) ? String(day) : null;
  };
  const room = unit === 'day' && steps.length > 10 ? 2 : unit === 'week' ? 2 : 0;
  return steps.map((s, i) => {
    if (i === now) return unit === 'day' ? (steps.length <= 10 ? text(s, i) : String(Number(s.from.slice(8)))) : text(s, i);
    return now >= 0 && Math.abs(i - now) <= room && unit === 'day' ? null : text(s, i);
  });
}

/** Sábado o domingo. */
export const isWeekend = (iso: IsoDate): boolean => [0, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay());

/** ¿Hay algo que comparar? Un solo paso, o ninguno con dinero, no se dibuja. */
export const isDrawn = ({ steps }: LedgerRhythm): boolean => steps.length > 1 && steps.some((s) => s.inMinor > 0 || s.outMinor > 0 || s.later !== null);

