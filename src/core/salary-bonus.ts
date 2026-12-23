// Doble sueldo (regalía pascual): la duodécima parte del salario ordinario ganado en el año, a más tardar el 20 de
// diciembre (Código de Trabajo, arts. 219 y 220). Es una estimación con lo que hay anotado: se dice desde qué fecha se
// cuenta y nunca entra en el promedio del mes. Módulo puro.
import { normalizeSearch } from './text';
import type { IsoDate, Minor } from './types';

export interface ChristmasBonus {
  year: number;
  date: IsoDate;
  amountMinor: Minor;
  /** Lo ganado y por ganar en el año. */
  earnedMinor: Minor;
  /** El primer sueldo del año que se conoce. */
  since: IsoDate;
  /** late: pasó el 20 y no consta que llegara. */
  state: 'expected' | 'late';
}

type Pay = { date: IsoDate; amountMinor: Minor };

/** `earned`: sueldos ya anotados. `expected`: los que faltan, según el fijo. */
export function christmasBonus(input: { earned: readonly Pay[]; expected: readonly Pay[]; today: IsoDate }): ChristmasBonus | null {
  const year = input.today.slice(0, 4);
  const pays = [...input.earned, ...input.expected].filter((p) => p.date.startsWith(year)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const first = pays[0];
  if (first === undefined) return null;
  const earnedMinor = pays.reduce((s, p) => s + p.amountMinor, 0);
  const amountMinor = Math.floor((earnedMinor + 6) / 12);
  if (amountMinor === 0) return null;
  const date = `${year}-12-20`;
  return { year: Number(year), date, amountMinor, earnedMinor, since: first.date, state: input.today > date ? 'late' : 'expected' };
}

const BONUS = /\b(?:doble sueldo|sueldo doble|regalia(?: pascual)?|salario (?:de )?navidad|sueldo (?:13|trece)|decimotercer sueldo)\b/;
const SALARY = /\b(?:sueldo|salario|nomina|quincena)\b/;
export const isBonusText = (description: string): boolean => BONUS.test(normalizeSearch(description));
export const isSalaryText = (description: string): boolean => SALARY.test(normalizeSearch(description)) && !isBonusText(description);
