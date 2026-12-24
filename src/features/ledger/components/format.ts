// Textos de fecha del libro: «Martes 24 nov 2026», la marca con hora y el día local de una marca.
import { formatDate, formatLongDay, getLocale } from '../../../i18n/format';

const capital = (s: string) => s.charAt(0).toLocaleUpperCase(getLocale()) + s.slice(1);

/** «Martes 24 nov 2026». */
export function longDate(iso: string): string {
  return capital(formatLongDay(iso, { year: true }));
}

/** «26 nov 2026, 14:32» en la hora local del equipo. */
export function dateTime(ts: string): string {
  const d = new Date(ts);
  const time = new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return `${formatDate(localDay(ts))}, ${time}`;
}

/** Fecha local (AAAA-MM-DD) de una marca de tiempo. */
export function localDay(ts: string): string {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}
