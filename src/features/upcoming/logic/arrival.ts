// Cuándo se llena un apartado: las marcas de su pared, y cuánto se puede probar a apartar.
import { arrivalMonth, paceToArrive, shiftMonth, type GoalView, type Minor } from '../../../core';

type Filling = Pick<GoalView, 'savedMinor' | 'targetMinor' | 'remainingMinor' | 'thisMonthMinor' | 'paceMinor' | 'targetDate' | 'months'>;

/** Metiendo `monthlyMinor` al mes, en qué mes se llega. */
export const arrivesAt = (g: Pick<Filling, 'remainingMinor' | 'thisMonthMinor'>, monthlyMinor: Minor, month: string): string | null =>
  arrivalMonth({ remainingMinor: g.remainingMinor ?? 0, monthlyMinor, thisMonthMinor: g.thisMonthMinor, month });

const monthsTo = (from: string, to: string): number => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5)) - Number(from.slice(5));

/** Cuántos meses antes se llega; en negativo, después. */
export const monthsSooner = (before: string | null, after: string | null): number => (before === null || after === null ? 0 : monthsTo(after, before));

/** Tres cifras y lo demás en cero: «5,530», no «5,533.33». Hacia arriba, lo que hace falta para llegar a tiempo. */
const saidAs = (minor: Minor, round: (n: number) => number = Math.round): Minor => {
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, minor))) - 2);
  return round(minor / unit) * unit;
};
export const saidNeed = (minor: Minor): Minor => saidAs(minor, Math.ceil);

/** Cada cuántos meses va una marca. */
const STEPS = [1, 2, 3, 6, 12, 24, 60, 120] as const;

export interface WallMark {
  month: string;
  /** Altura, de 0 a 1. */
  at: number;
  /** El mes para el que se quería: hasta dónde estará lleno entonces. */
  due?: true;
  /** Va de año en año: se dice el año, no el mes. */
  yearly?: true;
}
/** Más cerca que esto, dos marcas se pisan. */
const APART = 0.16;
/** Arriba va escrito el mes en que se llega, y ocupa más. */
const BRIM = 0.26;
/**
 * Hasta dónde estará lleno mes a mes a ese paso, como las rayas de un vaso de medir. Unas pocas y a la misma distancia; la
 * última es el borde: el mes en que se llega. Si la fecha que se quería cae antes, va marcada, y manda sobre las demás.
 */
export function wallMarks(g: Pick<Filling, 'savedMinor' | 'targetMinor' | 'remainingMinor' | 'thisMonthMinor' | 'targetDate'>, monthlyMinor: Minor, month: string, { most = 4, dueAside = false }: { most?: number; /** La fecha que se quería va en la otra pared: ni pisa ni la pisan. */ dueAside?: boolean } = {}): WallMark[] {
  const arrives = arrivesAt(g, monthlyMinor, month);
  if (arrives === null || g.targetMinor === null) return [];
  const all = monthsTo(month, arrives);
  const step = STEPS.find((n) => Math.ceil(all / n) <= most) ?? STEPS.at(-1)!;
  const now = g.savedMinor + Math.max(0, monthlyMinor - Math.max(0, g.thisMonthMinor));
  const target = g.targetMinor;
  const at = (n: number) => (now + n * monthlyMinor) / target;
  const by = g.targetDate === null ? 0 : monthsTo(month, g.targetDate.slice(0, 7));
  const due: WallMark[] = by > 0 && by < all && (dueAside || at(by) <= 1 - BRIM) ? [{ month: shiftMonth(month, by), at: at(by), due: true }] : [];
  const marks: WallMark[] = [];
  for (let n = step; n < all; n += step) marks.push({ month: shiftMonth(month, n), at: at(n), ...(step < 12 ? {} : { yearly: true as const }) });
  return [...marks.filter((m) => m.at <= 1 - BRIM && (dueAside || due.every((d) => Math.abs(d.at - m.at) >= APART))), ...due, { month: arrives, at: 1 }].sort((a, b) => a.at - b.at);
}

/** Lo ya metido, mes a mes, como capas: la altura de cada una, de abajo arriba. */
export function layers(g: Pick<Filling, 'months' | 'targetMinor' | 'savedMinor'>, most = 12): number[] {
  const whole = g.targetMinor ?? g.savedMinor;
  if (whole <= 0) return [];
  let sum = 0;
  const tops = g.months.map((m) => (sum += m.minor) / whole).filter((at) => at > 0);
  return tops.slice(-most - 1, -1);
}

/** El mes para el que se quería, si a este paso no llega: lo que habría que apartar para sí llegar. */
export function shortBy(g: Pick<Filling, 'remainingMinor' | 'thisMonthMinor' | 'targetDate'>, monthlyMinor: Minor | null, month: string): Minor | null {
  const by = g.targetDate?.slice(0, 7);
  if (by === undefined || by < month || (g.remainingMinor ?? 0) <= 0) return null;
  const need = paceToArrive({ remainingMinor: g.remainingMinor!, thisMonthMinor: g.thisMonthMinor, month, by });
  return monthlyMinor !== null && monthlyMinor >= need ? null : saidNeed(need);
}

/** Un monto que se dice: 1, 1.5, 2, 2.5… de su orden. */
const niceStep = (minor: Minor): Minor => {
  const size = 10 ** Math.max(0, Math.floor(Math.log10(minor)));
  return Math.max(1, minor >= 5 * size ? size : size / 2);
};

/** Sin paso que seguir se parte de esto: llegar en un año. */
const FIRST_MONTHS = 12;
const TIMES = 5;

/**
 * Lo que se puede probar, de menos a más y en montos que se dicen: desde la mitad de lo que se viene metiendo hasta cinco
 * veces, o hasta llegar este mismo mes. Entran el paso de ahora y el que hace falta para la fecha.
 */
export function tryAmounts(g: Pick<Filling, 'remainingMinor' | 'thisMonthMinor' | 'paceMinor' | 'targetDate'>, month: string): { amounts: Minor[]; from: number } {
  const left = g.remainingMinor ?? 0;
  if (left <= 0) return { amounts: [], from: 0 };
  const need = shortBy(g, g.paceMinor, month);
  const year = Math.max(1, left / FIRST_MONTHS);
  const base = g.paceMinor !== null ? saidAs(g.paceMinor) : need ?? Math.ceil(year / niceStep(year)) * niceStep(year);
  const top = Math.min(left + Math.max(0, g.thisMonthMinor), Math.max(base * TIMES, (need ?? 0) * 1.5));
  const set = new Set<Minor>([Math.min(base, top)]);
  if (need !== null && need <= top) set.add(need);
  for (let x = niceStep(base); x <= top; x += niceStep(Math.max(base, x))) if (x >= base / 2) set.add(Math.round(x));
  set.add(Math.round(top));
  const amounts = [...set].sort((a, b) => a - b);
  return { amounts, from: amounts.indexOf(Math.min(base, top)) };
}
