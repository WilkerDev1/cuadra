// De lo que ya está anotado a lo que se dibuja en la ficha de Buscar. Puro: elige, ordena y rotula; ningún monto se calcula.
import { diffDays, normalizeSearch, type Direction, type Id, type IsoDate, type Minor, type SummaryGroup } from '../../core';
import { shortMonth } from '../../i18n/format';

/** Lo que hace falta de un movimiento. */
export interface Time {
  id: Id;
  date: IsoDate;
  seq: number;
  direction: Direction;
  description: string;
  amountMinor: Minor;
}

const MAX = 8;
/** De las que vinieron después de la marcada, las que se enseñan: lo de antes explica más. */
const AFTER = 3;

/**
 * Las veces que se llamó igual, de la más vieja a la más nueva, con la marcada dentro. `null` si es la única: una sola
 * columna no dibuja nada. `rows` puede traer otras cosas que solo contienen ese nombre.
 */
export function timesLike(rows: readonly Time[], name: string, marked: Id | null): Time[] | null {
  const said = normalizeSearch(name);
  const same = [...new Map(rows.filter((r) => normalizeSearch(r.description) === said).map((r) => [r.id, r])).values()];
  // Una transferencia son dos movimientos: se cuenta el lado de la marcada o, sin ninguna, el que sale.
  const side = same.find((r) => r.id === marked)?.direction ?? (same.some((r) => r.direction === 'out') ? 'out' : 'in');
  return around(same.filter((r) => r.direction === side), marked);
}

/** Las últimas, o las de alrededor de la marcada si no está entre ellas. */
export function around(rows: readonly Time[], marked: Id | null): Time[] | null {
  const all = [...rows].sort((a, b) => (a.date === b.date ? a.seq - b.seq : a.date < b.date ? -1 : 1));
  if (all.length < 2) return null;
  const at = marked === null ? all.length - 1 : all.findIndex((r) => r.id === marked);
  if (at < 0) return null;
  const end = Math.min(all.length, Math.max(at + 1 + AFTER, Math.min(MAX, all.length)));
  return all.slice(Math.max(0, end - MAX), end);
}

/** «dic» si cada columna es de un mes distinto; si no, el día y debajo su mes. Lo que se repite se dice una vez. */
export function columnLabels(dates: readonly IsoDate[]): Array<{ label: string; under?: string }> {
  const month = (d: IsoDate | undefined) => d?.slice(0, 7);
  if (new Set(dates.map(month)).size === dates.length) return dates.map((d) => ({ label: shortMonth(d) }));
  return dates.map((d, i) => ({ label: d === dates[i - 1] ? '' : String(Number(d.slice(8, 10))), under: month(d) === month(dates[i - 1]) ? '' : shortMonth(d) }));
}

export interface Balance {
  date: IsoDate;
  minor: Minor;
}

export interface Path {
  points: Array<Balance & { at: number }>;
  from: IsoDate;
  to: IsoDate;
}

/** Un saldo que cambia a saltos, colocado por fecha hasta hoy o hasta que quedó en cero. `null` si no llegó a cambiar: no hay camino que dibujar. */
export function pathOf(lines: readonly Balance[], today: IsoDate): Path | null {
  // De cada día, cómo quedó. Con lo reciente basta: cada saldo ya cuenta lo de antes.
  const seen = lines.filter((l, i) => l.date <= today && l.date !== lines[i + 1]?.date).slice(-STEPS);
  const first = seen[0];
  const last = seen.at(-1);
  if (first === undefined || last === undefined || new Set(seen.map((l) => l.minor)).size < 2) return null;
  const to = last.minor === 0 ? last.date : today;
  const span = diffDays(first.date, to);
  return span <= 0 ? null : { points: seen.map((l) => ({ ...l, at: diffDays(first.date, l.date) / span })), from: first.date, to };
}
const STEPS = 24;

/** Con más cambios que estos, la línea día a día es un temblor que no dice nada. */
const BUSY = 40;

/**
 * Un saldo día a día, desde que la cuenta tiene algo; si se mueve mucho, cómo cerró cada semana, contando hacia atrás
 * desde hoy. `null` si no se movió.
 */
export function daysOf(series: ReadonlyArray<{ key: string; balanceMinor: Minor }>): Path | null {
  const days = series.slice(Math.max(0, series.findIndex((d) => d.balanceMinor !== 0)));
  if (new Set(days.map((d) => d.balanceMinor)).size < 2) return null;
  const changes = days.filter((d, i) => i > 0 && d.balanceMinor !== days[i - 1]!.balanceMinor).length;
  const last = days.length - 1;
  const points = days.map((d, i) => ({ date: d.key, minor: d.balanceMinor, at: i / last }));
  // El primer día se queda: ahí empieza la línea.
  return { points: changes > BUSY ? points.filter((_, i) => i === 0 || (last - i) % 7 === 0) : points, from: days[0]!.key, to: days.at(-1)!.key };
}

/** Los últimos meses de una categoría, del lado en que se mueve. `null` si solo hay uno: con él no se compara nada. */
export function monthsOf(groups: readonly SummaryGroup[], totals: { inMinor: Minor; outMinor: Minor }): { tone: 'in' | 'out'; months: Array<{ key: string; minor: Minor }> } | null {
  const tone = totals.inMinor > totals.outMinor ? 'in' : 'out';
  const all = groups.flatMap((g) => (g.key === null ? [] : [{ key: g.key, minor: tone === 'in' ? g.inMinor : g.outMinor }])).slice(-MAX);
  const months = all.slice(Math.max(0, all.findIndex((m) => m.minor > 0)));
  return months.filter((m) => m.minor > 0).length < 2 ? null : { tone, months };
}
