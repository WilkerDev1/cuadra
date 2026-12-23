// Textos de fecha del libro: «Hoy», «Ayer», «Martes 24 nov», con año si no es el actual.
import { formatDate, formatDayMonth, formatLongDay, getLocale } from '../../../i18n/format';

const capital = (s: string) => s.charAt(0).toLocaleUpperCase(getLocale()) + s.slice(1);

export function dayHeader(iso: string, today: string, t: (k: string) => string): string {
  if (iso === today) return t('ledger.day.today');
  const y = new Date(`${today}T12:00:00Z`);
  y.setUTCDate(y.getUTCDate() - 1);
  if (iso === y.toISOString().slice(0, 10)) return t('ledger.day.yesterday');
  return capital(formatLongDay(iso, { year: iso.slice(0, 4) !== today.slice(0, 4) }));
}

/** «Martes 24 nov 2026». */
export function longDate(iso: string): string {
  return capital(formatLongDay(iso, { year: true }));
}

/** «24 nov», con año («24 nov 2025») si no es el de `today`: para metas de fila que deben caber en móvil. */
export function shortDate(iso: string, today: string): string {
  return iso.slice(0, 4) === today.slice(0, 4) ? formatDayMonth(iso) : formatDate(iso);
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
