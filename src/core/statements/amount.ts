// Montos y fechas sueltos, para los formatos que no son una tabla con su idioma (OFX, QIF, CAMT, MT940 y texto).
import { addDays, isIsoDate } from '../dates';
import { Money } from '../money';
import type { IsoDate, Minor } from '../types';

/**
 * Un número escrito → unidad menor con signo, o null. Con los dos separadores, el último es el decimal; con uno solo
 * repetido, agrupa miles; una coma con tres cifras detrás también («1,500»), salvo en monedas de tres decimales.
 */
export function readAmount(text: string, minorDigits: number): Minor | null {
  let s = text.replace(/[\s'’]/g, '').replace(/−/g, '-');
  if (s.length === 0 || s.length > 40) return null;
  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (/^[+-]/.test(s)) {
    negative ||= s.startsWith('-');
    s = s.slice(1);
  } else if (/[+-]$/.test(s)) {
    negative ||= s.endsWith('-');
    s = s.slice(0, -1);
  }
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const comma = s.lastIndexOf(',');
  const dot = s.lastIndexOf('.');
  let int = s;
  let frac = '';
  if (comma >= 0 && dot >= 0) {
    const at = Math.max(comma, dot);
    int = s.slice(0, at).split(comma > dot ? '.' : ',').join('');
    frac = s.slice(at + 1);
  } else if (comma >= 0 || dot >= 0) {
    const parts = s.split(comma >= 0 ? ',' : '.');
    const thousands = parts.slice(1).every((p) => p.length === 3) && /^[1-9]\d{0,2}$/.test(parts[0]!);
    if (parts.length > 2 || (comma >= 0 && thousands && minorDigits !== 3)) {
      if (!thousands) return null;
      int = parts.join('');
    } else [int = '', frac = ''] = parts;
  }
  if (!/^\d*$/.test(int)) return null;
  const r = Money.fromDecimalString(`${negative ? '-' : ''}${int === '' ? '0' : int}${frac === '' ? '' : `.${frac}`}`, minorDigits);
  return r.ok ? r.value : null;
}

/** 'AAAAMMDD…' (OFX) → fecha. */
export function compactDate(text: string | undefined): IsoDate | null {
  const m = /^\s*(\d{4})(\d{2})(\d{2})/.exec(text ?? '');
  return m === null ? null : validDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

export function validDate(year: number, month: number, day: number): IsoDate | null {
  const y = year < 100 ? (year > 79 ? 1900 : 2000) + year : year;
  if (y < 1900 || y > 2999) return null;
  const iso = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isIsoDate(iso) ? iso : null;
}

export type DayParts = readonly [first: number, second: number, year: number];
export const dayMonth = ([a, b, y]: DayParts): IsoDate | null => validDate(y, b, a);
export const monthDay = ([a, b, y]: DayParts): IsoDate | null => validDate(y, a, b);

/**
 * ¿Día/mes o mes/día? Decide el archivo entero: gana el orden que deja menos fechas imposibles; luego, el que las deja
 * en orden (un extracto va de vieja a nueva o al revés) y sin fechas futuras. Si nada lo dice, día primero.
 */
export function isMonthFirst(dates: readonly DayParts[], today: IsoDate): boolean {
  const limit = addDays(today, 3);
  const score = (read: (d: DayParts) => IsoDate | null): [bad: number, turns: number, future: number] => {
    const out = dates.map(read);
    const real = out.filter((d): d is IsoDate => d !== null);
    let up = 0;
    let down = 0;
    for (let i = 1; i < real.length; i++) {
      if (real[i]! > real[i - 1]!) up += 1;
      else if (real[i]! < real[i - 1]!) down += 1;
    }
    return [out.length - real.length, Math.min(up, down), real.filter((d) => d > limit).length];
  };
  const dmy = score(dayMonth);
  const mdy = score(monthDay);
  for (let i = 0; i < dmy.length; i++) if (dmy[i] !== mdy[i]) return mdy[i]! < dmy[i]!;
  return false;
}
