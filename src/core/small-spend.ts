// Gastos hormiga (docs/PLAN-0.2.md §9.4): compras pequeñas que se repiten. Módulo puro.
//
// - Pequeño depende de cada quien: el uno por ciento de lo que gasta en un mes corriente, en cifra redonda. Se puede
//   poner a mano. Con menos de dos semanas anotadas no se inventa.
// - Se agrupa por lo que ES, no por cómo se escribió: «Café», «cafesito» y «café con leche» son lo mismo.
// - Es un dato. Aquí no hay juicio: ni «demasiado», ni consejo, ni meta.
import { addDays, addMonths, diffDays, monthKey, monthRange } from './dates';
import { editDistance, normalizeSearch } from './text';
import type { Id, IsoDate, Minor } from './types';

export interface SmallTx {
  id: Id;
  date: IsoDate;
  amountMinor: Minor;
  description: string;
  categoryId: Id | null;
}
export interface SmallGroup {
  /** Estable: sirve de clave en la lista y para nombrar los grupos conocidos (ver GROUPS). */
  key: string;
  /** Cómo lo escribe la persona. null en los grupos conocidos: el nombre lo pone la interfaz. */
  label: string | null;
  count: number;
  totalMinor: Minor;
  averageMinor: Minor;
  /** Al ritmo de los últimos 90 días (o los que haya anotados). */
  yearlyMinor: Minor;
  /** Contra los mismos días del período anterior. null: no estaba anotado. */
  trend: { direction: 'up' | 'down' | 'same'; previousMinor: Minor } | null;
  /** La categoría que más lleva, para ponerle un tope. */
  categoryId: Id | null;
  /** De la más nueva a la más vieja. */
  transactionIds: Id[];
}
export interface SmallSpend {
  /** Hasta cuánto es pequeño. null: aún no hay con qué saberlo. */
  capMinor: Minor | null;
  /** Lo puso la persona. */
  capIsOwn: boolean;
  autoCapMinor: Minor | null;
  /** Los que más suman. */
  groups: SmallGroup[];
  moreGroups: number;
  /** De todos los grupos, también los que no caben en la lista. */
  count: number;
  totalMinor: Minor;
  yearlyMinor: Minor;
}

// ── Cuánto es pequeño ────────────────────────────────────────────────────────────────

/** Lo que gasta cada mes. El servicio lo suma en SQL; no hace falta traer el libro entero. */
export interface SpendStats {
  /** Fecha del primer gasto. */
  first: IsoDate | null;
  months: ReadonlyArray<{ month: string; totalMinor: Minor }>;
}

export function spendStats(transactions: readonly SmallTx[]): SpendStats {
  const months = new Map<string, Minor>();
  let first: IsoDate | null = null;
  for (const t of transactions) {
    if (first === null || t.date < first) first = t.date;
    months.set(monthKey(t.date), (months.get(monthKey(t.date)) ?? 0) + t.amountMinor);
  }
  return { first, months: [...months].map(([month, totalMinor]) => ({ month, totalMinor })) };
}

const MIN_DAYS = 14;
const MAX_MONTHS = 6;
/** Cifras redondas, en décimas de la potencia de diez. */
const ROUND = [10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100];

function roundNumber(n: Minor): Minor {
  if (n < 10) return Math.max(1, n);
  const unit = 10 ** (String(n).length - 2);
  const tens = n / unit;
  return ROUND.reduce((best, r) => (Math.abs(r - tens) < Math.abs(best - tens) ? r : best)) * unit;
}

/** El tope que le toca a cada quien. El mes corriente es el de en medio: una compra enorme no lo mueve. */
export function capFrom({ first, months }: SpendStats, today: IsoDate): Minor | null {
  if (first === null) return null;
  const days = diffDays(first, today) + 1;
  if (days < MIN_DAYS) return null;
  const whole = months
    .filter((m) => monthRange(m.month).from >= first && m.month < monthKey(today) && m.totalMinor > 0)
    .sort((a, b) => (a.month < b.month ? 1 : -1))
    .slice(0, MAX_MONTHS)
    .map((m) => m.totalMinor)
    .sort((a, b) => a - b);
  // Sin un mes entero, lo que hay llevado a treinta días.
  const month = whole[Math.floor((whole.length - 1) / 2)] ?? Math.round((months.reduce((s, m) => s + m.totalMinor, 0) / days) * 30);
  return month === 0 ? null : roundNumber(Math.round(month / 100));
}
export const autoCap = (transactions: readonly SmallTx[], today: IsoDate): Minor | null => capFrom(spendStats(transactions), today);

// ── Qué es lo mismo ──────────────────────────────────────────────────────────────────

/** Los de siempre. Cada entrada es una palabra o una frase; se comparan por cómo suenan y en singular. */
export const GROUPS = {
  coffee: ['cafe', 'cafecito', 'capuchino', 'cappuccino', 'expreso', 'espresso', 'latte', 'starbucks', 'cafeteria'],
  drinks: ['refresco', 'agua', 'botella de agua', 'jugo', 'malta', 'gatorade', 'powerade', 'batida', 'te frio', 'energizante', 'red bull', 'monster', 'frappe', 'chinola'],
  pastries: ['empanada', 'pastelito', 'quipe', 'kipe', 'croqueta', 'catibia', 'panecico', 'dona', 'croissant'],
  snacks: ['chicle', 'menta', 'galleta', 'papita', 'papitas', 'doritos', 'platanito', 'chocolate', 'dulce', 'picadera', 'snack', 'mani', 'palomita'],
  ice_cream: ['helado', 'yogen', 'paleta', 'barquilla', 'esquimalito', 'yun yun', 'frio frio'],
  street_food: ['chimi', 'hot dog', 'pica pollo', 'yaroa', 'hamburguesa', 'burger', 'sandwich', 'tostada', 'pizza', 'fritura', 'tripleta comida'],
  meals: ['almuerzo', 'desayuno', 'cena', 'comida', 'comedor', 'plato del dia', 'merienda', 'mofongo', 'mangu'],
  corner_store: ['colmado', 'colmadon', 'bodega', 'pulperia'],
  bakery: ['pan', 'panaderia', 'reposteria', 'bizcocho'],
  beer: ['cerveza', 'fria', 'trago', 'romo', 'ron', 'presidente', 'vino'],
  smoking: ['cigarrillo', 'cigarro', 'hookah', 'juca', 'vape', 'cajetilla'],
  lottery: ['loteria', 'loto', 'banca', 'quiniela', 'pale', 'tripleta', 'numerito', 'jugada', 'leidsa', 'loteka', 'apuesta', 'raspadita'],
  fares: ['concho', 'pasaje', 'guagua', 'motoconcho', 'voladora', 'carro publico', 'metro', 'omsa', 'teleferico', 'motor de ida'],
  rides: ['uber', 'indrive', 'didi', 'taxi', 'apolo taxi', 'cabify'],
  parking: ['parqueo', 'peaje', 'paso rapido', 'parquimetro'],
  topup: ['recarga', 'paquetico', 'paquete de datos', 'minutos'],
  delivery: ['delivery', 'pedidos ya', 'uber eats', 'envio'],
  tips: ['propina'],
  apps: ['google play', 'app store', 'monedas del juego', 'roblox', 'free fire'],
  copies: ['copia', 'fotocopia', 'impresion'],
} as const satisfies Record<string, readonly string[]>;
export type KnownGroup = keyof typeof GROUPS;
export const isKnownGroup = (key: string): key is KnownGroup => Object.hasOwn(GROUPS, key);

const LINKS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'un', 'una', 'unos', 'unas', 'y', 'e', 'o', 'con', 'en', 'a', 'al', 'por', 'para', 'pa', 'mi', 'su', 'mas', 'lo']);
/** No dicen de qué fue. */
const VAGUE = new Set(['salida', 'compra', 'gasto', 'pago', 'vario', 'varia', 'cosa', 'otro', 'otra', 'nada', 'efectivo', 'dinero', 'gastito', 'consumo', 'pos', 'com', 'sd', 'rd', 'trip']);

const singular = (w: string): string => (w.length > 4 && /[^aeiou]es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
/** Cómo suena: «cafesito» y «cafecito», «kipe» y «quipe», «colmao» y «colmado». */
const sound = (w: string): string =>
  w.replace(/ado$/, 'ao').replace(/ch/g, 'X').replace(/qu(?=[ei])/g, 'k').replace(/c(?=[ei])/g, 's').replace(/[cq]/g, 'k').replace(/z/g, 's').replace(/v/g, 'b').replace(/ll/g, 'y').replace(/h/g, '').replace(/(.)\1/g, '$1');
const tokensOf = (text: string): string[] =>
  normalizeSearch(text).split(/[^a-z0-9]+/).filter((w) => w !== '' && !/\d/.test(w)).map((w) => sound(singular(w)));

const PHRASES: ReadonlyArray<{ key: KnownGroup; words: string[] }> = Object.entries(GROUPS)
  .flatMap(([key, list]) => list.map((phrase) => ({ key: key as KnownGroup, words: tokensOf(phrase) })))
  .sort((a, b) => b.words.length - a.words.length);
const LINK_SOUNDS = new Set([...LINKS].map(sound));
const VAGUE_SOUNDS = new Set([...VAGUE].map((w) => sound(singular(w))));

/** El grupo de una descripción, o null si no dice de qué fue. Manda lo primero que se nombra. */
export function groupOf(description: string): { key: string; known: boolean } | null {
  const words = tokensOf(description);
  for (let i = 0; i < words.length; i += 1) {
    const hit = PHRASES.find((p) => p.words.every((w, k) => words[i + k] === w));
    if (hit) return { key: hit.key, known: true };
  }
  const rest = words.filter((w) => w.length > 1 && !LINK_SOUNDS.has(w) && !VAGUE_SOUNDS.has(w));
  return rest.length === 0 ? null : { key: `~${rest.join(' ')}`, known: false };
}

const closeEnough = (a: string, b: string): boolean => Math.min(a.length, b.length) >= 6 && Math.abs(a.length - b.length) <= 1 && editDistance(a, b) <= 1;

/** La etiqueta que más se escribió, sin los números del final. En empate, la de siempre primero en el abecedario. */
function labelOf(list: readonly SmallTx[]): string {
  const uses = new Map<string, number>();
  for (const t of list) {
    const clean = t.description.replace(/[\s#*]*\d[\d\s.,/-]*$/u, '').trim() || t.description.trim();
    uses.set(clean, (uses.get(clean) ?? 0) + 1);
  }
  const [best = ''] = [...uses].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] ?? [];
  return best.charAt(0).toLocaleUpperCase('es') + best.slice(1);
}

// ── La lista ─────────────────────────────────────────────────────────────────────────

/** Menos veces que estas no es una costumbre. En un período largo, lo de una vez al mes es un fijo, no una hormiga. */
const MIN_TIMES = 3;
const timesFor = (days: number): number => Math.max(MIN_TIMES, Math.floor(days / 30) + 2);
const YEAR_WINDOW = 90;

/** a × num ÷ den, exacto, con un redondeo (la mitad sube). */
const ratio = (a: Minor, num: number, den: number): Minor => Number((BigInt(a) * BigInt(num) * 2n + BigInt(den)) / (BigInt(den) * 2n));

/** Los mismos días del período anterior: del 1 al 15 de mayo si hoy es 15 de junio. */
function previousRange(range: { from: IsoDate; to: IsoDate }, end: IsoDate): { from: IsoDate; to: IsoDate } {
  const elapsed = diffDays(range.from, end);
  const month = monthRange(monthKey(range.from));
  if (range.from === month.from && range.to === month.to) {
    const from = addMonths(range.from, -1);
    const last = monthRange(monthKey(from)).to;
    // Un mes entero contra un mes entero, aunque uno tenga más días.
    const to = end === range.to ? last : addDays(from, elapsed);
    return { from, to: to < last ? to : last };
  }
  const from = addDays(range.from, -(diffDays(range.from, range.to) + 1));
  return { from, to: addDays(from, elapsed) };
}

/** Las fechas que hay que leer para contestar por `range`: el período, el anterior y los 90 días del ritmo. */
export function smallSpendWindow(range: { from: IsoDate; to: IsoDate }, today: IsoDate): { from: IsoDate; to: IsoDate } {
  const to = range.to < today ? range.to : today;
  const starts = [range.from, previousRange(range, to).from, addDays(to, 1 - YEAR_WINDOW)].sort();
  return { from: starts[0]!, to };
}

/**
 * `transactions`: salidas activas que no vienen de un fijo. Con `stats` basta traer las pequeñas de smallSpendWindow.
 */
export function smallSpend(input: {
  transactions: readonly SmallTx[];
  range: { from: IsoDate; to: IsoDate };
  today: IsoDate;
  /** El tope que puso la persona. */
  capMinor?: Minor | null;
  stats?: SpendStats;
  limit?: number;
}): SmallSpend {
  const { transactions, range, today } = input;
  const stats = input.stats ?? spendStats(transactions);
  const autoCapMinor = capFrom(stats, today);
  const own = input.capMinor ?? null;
  const capMinor = own ?? autoCapMinor;
  const empty: SmallSpend = { capMinor, capIsOwn: own !== null, autoCapMinor, groups: [], moreGroups: 0, count: 0, totalMinor: 0, yearlyMinor: 0 };
  const end = range.to < today ? range.to : today;
  if (capMinor === null || stats.first === null || end < range.from) return empty;

  // Por lo que son; después, las erratas con su grupo. El más usado manda, y a igualdad el primero del abecedario.
  const byKey = new Map<string, { known: boolean; list: SmallTx[] }>();
  for (const t of transactions) {
    if (t.amountMinor <= 0 || t.amountMinor > capMinor || t.date > end) continue;
    const group = groupOf(t.description);
    if (group === null) continue;
    const entry = byKey.get(group.key) ?? { known: group.known, list: [] };
    entry.list.push(t);
    byKey.set(group.key, entry);
  }
  const merged: Array<{ key: string; known: boolean; list: SmallTx[] }> = [];
  for (const [key, { known, list }] of [...byKey].sort((a, b) => b[1].list.length - a[1].list.length || (a[0] < b[0] ? -1 : 1))) {
    const home = known ? undefined : merged.find((m) => !m.known && closeEnough(m.key, key));
    if (home) home.list.push(...list);
    else merged.push({ key, known, list: [...list] });
  }

  const before = previousRange(range, end);
  const minTimes = timesFor(diffDays(range.from > stats.first ? range.from : stats.first, end) + 1);
  const paceFrom = [addDays(end, 1 - YEAR_WINDOW), stats.first].sort().at(-1)!;
  const paceDays = diffDays(paceFrom, end) + 1;
  const sum = (list: readonly SmallTx[]) => list.reduce((s, t) => s + t.amountMinor, 0);
  const groups = merged.flatMap(({ key, known, list }): SmallGroup[] => {
    const inside = list.filter((t) => t.date >= range.from);
    if (inside.length < minTimes) return [];
    const totalMinor = sum(inside);
    const previousMinor = sum(list.filter((t) => t.date >= before.from && t.date <= before.to));
    const categories = new Map<Id, number>();
    for (const t of inside) if (t.categoryId !== null) categories.set(t.categoryId, (categories.get(t.categoryId) ?? 0) + 1);
    return [{
      key,
      label: known ? null : labelOf(inside),
      count: inside.length,
      totalMinor,
      averageMinor: ratio(totalMinor, 1, inside.length),
      yearlyMinor: ratio(sum(list.filter((t) => t.date >= paceFrom)), 365, paceDays),
      trend:
        stats.first! > before.from
          ? null
          : { direction: 5 * totalMinor > 6 * previousMinor ? 'up' : 5 * totalMinor < 4 * previousMinor ? 'down' : 'same', previousMinor },
      categoryId: [...categories].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null,
      transactionIds: [...inside].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.id < b.id ? 1 : -1)).map((t) => t.id),
    }];
  });
  groups.sort((a, b) => b.totalMinor - a.totalMinor || (a.key < b.key ? -1 : 1));
  const shown = groups.slice(0, input.limit ?? 5);
  return {
    ...empty,
    groups: shown,
    moreGroups: groups.length - shown.length,
    count: groups.reduce((s, g) => s + g.count, 0),
    totalMinor: groups.reduce((s, g) => s + g.totalMinor, 0),
    yearlyMinor: groups.reduce((s, g) => s + g.yearlyMinor, 0),
  };
}
