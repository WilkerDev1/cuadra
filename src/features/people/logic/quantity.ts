// Cantidades en milésimas: «1.5», «0,250», «12». Nunca pasan por un flotante.
import { getLocale } from '../../../i18n/format';

const separators = (locale: string) => {
  const parts = new Intl.NumberFormat(locale).formatToParts(1000.5);
  return { decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.', group: parts.find((p) => p.type === 'group')?.value ?? ',' };
};

export function formatQuantity(milli: number, locale: string = getLocale()): string {
  const whole = Math.trunc(milli / 1000);
  const rest = String(milli % 1000).padStart(3, '0').replace(/0+$/, '');
  const int = new Intl.NumberFormat(locale).format(whole);
  return rest === '' ? int : `${int}${separators(locale).decimal}${rest}`;
}

/** null: no es una cantidad, es cero o trae más de tres decimales. */
export function parseQuantity(text: string, locale: string = getLocale()): number | null {
  const { group } = separators(locale);
  let s = text.trim().replace(/\s/g, '');
  // «1,500» son mil quinientos; «1,5», uno y medio.
  if (new RegExp(`^\\d{1,3}(\\${group}\\d{3})+(\\D\\d{1,3})?$`).test(s)) s = s.replaceAll(group, '');
  const m = /^(\d{0,9})(?:[.,](\d{0,3}))?$/.exec(s);
  if (m === null || (m[1] === '' && (m[2] ?? '') === '')) return null;
  const milli = Number(m[1] === '' ? '0' : m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0'));
  return milli > 0 ? milli : null;
}
