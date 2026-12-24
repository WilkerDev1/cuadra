// Qué enseña un Combobox para lo que se ha escrito, en qué orden y qué fila elige Enter. Sin DOM: se prueba solo.
import { normalizeForSearch } from './text';

export interface Rankable {
  value: string;
  label: string;
  /** Desactivada: no se ofrece. */
  inactive?: boolean;
  /** Cuántas veces se ha usado: lo más usado, primero. */
  uses?: number;
  /** Otros nombres por los que se la busca: el de antes de juntar dos fichas. `hint` ocupa la segunda línea si es por él que sale. */
  aliases?: readonly { text: string; hint?: unknown }[];
}

export interface Ranked<O> {
  rows: O[];
  /** Última fila: «Crear «X»». */
  canCreate: boolean;
  /** La fila que elige Enter sin mover las flechas. `rows.length` es la de crear; -1, ninguna. */
  initial: number;
}

/** Letras de diferencia que aún se toman por un descuido: ninguna en palabras muy cortas, dos como mucho. */
const slips = (length: number): number => Math.min(2, Math.floor(length / 3));

/** ¿Se escribe casi igual? Distancia de edición con tope (el núcleo tiene la suya, que la interfaz no importa). */
function near(a: string, b: string): boolean {
  const max = slips(b.length);
  if (max === 0 || Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      row.push(Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    prev = row;
  }
  return (prev[b.length] ?? 0) <= max;
}

/** Más filas no ayudan a elegir: se escribe una letra más. */
const MAX_ROWS = 100;

const EXACT = 0;
const PREFIX = 1;
const WORD = 2;
const INSIDE = 3;
const NEAR = 4;

function tier(label: string, query: string): number | null {
  if (label === query) return EXACT;
  if (label.startsWith(query)) return PREFIX;
  if (label.includes(` ${query}`)) return WORD;
  if (label.includes(query)) return INSIDE;
  return near(label, query) ? NEAR : null;
}

const spaced = (text: string): string => normalizeForSearch(text).replace(/\s+/g, ' ');

/** El mejor de sus nombres. Por uno de antes cuenta medio escalón menos, y la fila dice cuál fue. */
function ranked<O extends Rankable>(option: O, query: string): { option: O; rank: number } | null {
  let best = tier(spaced(option.label), query);
  let via: { hint?: unknown } | undefined;
  for (const alias of option.aliases ?? []) {
    const own = tier(spaced(alias.text), query);
    if (own !== null && (best === null || own + 0.5 < best)) {
      best = own + 0.5;
      via = alias;
    }
  }
  if (best === null) return null;
  return { option: via?.hint === undefined ? option : ({ ...option, hint: via.hint } as O), rank: best };
}

/**
 * Sin texto, todas, lo más usado primero. Con texto: lo que empieza así, lo que lo contiene y lo que se escribe casi
 * igual, sin tildes ni mayúsculas. Enter elige la primera que empieza (ella o una de sus palabras) por lo escrito; si
 * ninguna, «Crear», con las parecidas a la vista encima por si era una de ellas.
 */
export function rankOptions<O extends Rankable>(options: readonly O[], text: string, opts: { create: boolean; value: string | null }): Ranked<O> {
  const query = spaced(text);
  const usable = options.filter((o) => o.inactive !== true);
  const byUse = (a: O, b: O) => (b.uses ?? 0) - (a.uses ?? 0);
  if (query === '') {
    const rows = usable.toSorted(byUse).slice(0, MAX_ROWS);
    return { rows, canCreate: false, initial: rows.length === 0 ? -1 : Math.max(0, rows.findIndex((o) => o.value === opts.value)) };
  }
  const found = usable
    .map((option) => ranked(option, query))
    .filter((x): x is { option: O; rank: number } => x !== null)
    .sort((a, b) => a.rank - b.rank || byUse(a.option, b.option));
  // El medio escalón de un nombre de antes solo ordena.
  const best = Math.floor(found[0]?.rank ?? Infinity);
  const canCreate = opts.create && best !== EXACT;
  const rows = found.slice(0, MAX_ROWS).map((x) => x.option);
  const initial = canCreate && best > WORD ? rows.length : rows.length > 0 ? 0 : -1;
  return { rows, canCreate, initial };
}

/** La opción que se llama justo así; si ninguna, la que se llamaba así. */
export function exactOption<O extends Rankable>(options: readonly O[], text: string): O | undefined {
  const query = normalizeForSearch(text);
  if (query === '') return undefined;
  const usable = options.filter((o) => o.inactive !== true);
  return usable.find((o) => normalizeForSearch(o.label) === query) ?? usable.find((o) => o.aliases?.some((a) => normalizeForSearch(a.text) === query));
}
