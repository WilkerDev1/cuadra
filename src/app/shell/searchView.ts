// Qué se ve en Buscar y en qué orden. Puro: junta lo del libro (`Found`) con lo de la app (`AppHit`) en bloques de
// entradas, que es lo que se pinta y lo que recorren las flechas.
import type { Found, FoundHit, FoundKind, UnderstoodPiece } from '../data/search';
import type { AppHit, PaletteItem } from './palette';

export type Entry =
  | { type: 'hit'; id: string; hit: FoundHit }
  | { type: 'app'; id: string; app: AppHit }
  /** Todas las de una clase: su lista con el mismo filtro (`to`) o, si no la hay, aquí mismo. */
  | { type: 'more'; id: string; kind: FoundKind; total: number; to: string | null }
  /** Con todo no hay nada: lo mismo sin el trozo que sobra. */
  | { type: 'without'; id: string; query: string; dropped: UnderstoodPiece; total: number }
  /** Nada de la clase elegida: lo mismo en todo. */
  | { type: 'everywhere'; id: string }
  | { type: 'capture'; id: string; text: string; to: string };

export interface Block {
  id: string;
  /** `null`: no hace falta título, lo de dentro se explica solo. */
  title: { kind: FoundKind; total: number } | 'app' | 'spaces' | 'recent' | 'frequent' | 'fresh' | null;
  entries: readonly Entry[];
}

export interface View {
  /** De qué se busca todo esto. */
  query: string;
  /** Los montos y las fechas que se entendieron. */
  pieces: readonly UnderstoodPiece[];
  /** Las clases entre las que elegir: solo si no cabe todo a la vista. */
  kinds: ReadonlyArray<{ kind: FoundKind; total: number }>;
  only: FoundKind | null;
  /** La cosa que se llama así. En ancho va en la lista; en estrecho, en su pieza. */
  best: FoundHit | null;
  blocks: readonly Block[];
  total: number;
  /** Ni en el libro ni en la app. */
  nothing: boolean;
}

/** Por clase: con varias, unas pocas de cada una; si es la única, más. */
const FEW = 3;
const MANY = 8;
/** De la app: pocas detrás de lo del libro; si es lo único que hay, más. */
const APP_FEW = 4;
const APP_MANY = 8;
/** Con menos de esto a la vista no hace falta elegir clase. */
const PLENTY = 8;

export const hitId = (hit: Pick<FoundHit, 'kind' | 'id'>): string => `${hit.kind}:${hit.id}`;
const hitEntry = (hit: FoundHit): Entry => ({ type: 'hit', id: hitId(hit), hit });
const appEntry = (app: AppHit): Entry => ({ type: 'app', id: app.item.id, app });

export interface ViewSources {
  query: string;
  /** `undefined`: sin espacio abierto, o el libro no se pudo leer. */
  found: Found | undefined;
  app: readonly AppHit[];
  only: FoundKind | null;
}

export function viewOf({ query, found, app, only }: ViewSources): View {
  const groups = (found?.groups ?? []).filter((g) => g.hits.length > 0);
  const best = found?.best ?? null;
  const blocks: Block[] = [];

  const without: Entry[] = found?.without == null ? [] : [{ type: 'without', id: 'without', ...found.without }];
  const capture: Entry[] = found?.capture == null ? [] : [{ type: 'capture', id: 'capture', ...found.capture }];
  // Lo de la app que se llama justo así va delante; lo demás, detrás del libro.
  const whole = only === null ? app.filter((a) => a.whole) : [];
  if (whole.length > 0) blocks.push({ id: 'whole', title: null, entries: whole.map(appEntry) });

  const room = only !== null ? Infinity : groups.length + (best === null ? 0 : 1) > 1 ? FEW : MANY;
  /** Cuántos se dicen de cada clase: los que hay o, si ya están todos a la vista, las filas. */
  const said = new Map<FoundKind, number>();
  for (const g of groups) {
    const rows = g.total - (g.folded ?? 0);
    // Una fila que dijera «Ver los 4» ocupa lo mismo que el cuarto.
    const hits = g.hits.slice(0, rows === room + 1 ? rows : room);
    const cropped = rows > hits.length;
    const rest = cropped && (only === null || g.more !== null);
    const total = cropped ? g.total : hits.length;
    said.set(g.kind, total);
    blocks.push({
      id: g.kind,
      title: { kind: g.kind, total },
      entries: [...hits.map(hitEntry), ...(rest ? [{ type: 'more', id: `more:${g.kind}`, kind: g.kind, total, to: g.more } as const] : [])],
    });
  }

  const counted = [...said.values()].reduce((n, total) => n + total, 0);
  const cut = blocks.some((b) => b.entries.some((e) => e.type === 'more')) || counted > PLENTY;
  const inBook = best !== null || groups.length > 0;
  // Un espacio es un libro, no una pantalla: va en su grupo.
  const rest = only === null ? app.filter((a) => !a.whole) : [];
  const spaces = rest.filter((a) => a.item.section === 'workspaces').slice(0, inBook ? FEW : MANY);
  if (spaces.length > 0) blocks.push({ id: 'spaces', title: 'spaces', entries: spaces.map(appEntry) });
  const others = rest.filter((a) => a.item.section !== 'workspaces').slice(0, inBook ? APP_FEW : APP_MANY);
  if (others.length > 0) blocks.push({ id: 'app', title: 'app', entries: others.map(appEntry) });
  const everywhere: Entry[] = only !== null && found !== undefined && !inBook ? [{ type: 'everywhere', id: 'everywhere' }] : [];
  const next = [...everywhere, ...without, ...capture];
  // Sin nada en el libro, lo que se puede hacer va delante de lo que haya en la app.
  if (next.length > 0) blocks.splice(inBook ? blocks.length : whole.length > 0 ? 1 : 0, 0, { id: 'next', title: null, entries: next });

  const shown = whole.length + spaces.length + others.length;
  const nothing = !inBook && shown === 0;
  return {
    query,
    // Sin nada, lo que sobra ya se quita desde la lista.
    pieces: nothing ? [] : (found?.pieces ?? []).filter((p) => p.type !== 'word'),
    // La clase elegida se queda a la vista aunque no tenga nada: si no, no hay cómo quitarla ni saber que está puesta.
    kinds: only !== null ? [{ kind: only, total: said.get(only) ?? 0 }] : groups.length > 1 && cut ? groups.map(({ kind }) => ({ kind, total: said.get(kind)! })) : [],
    only,
    best,
    blocks,
    total: (best === null ? 0 : 1) + counted + shown,
    nothing,
  };
}

export interface StartSources {
  start: { recent: readonly FoundHit[]; frequent: readonly FoundHit[] };
  items: readonly PaletteItem[];
  hasSpace: boolean;
  /** No hay nada anotado, o ya se sabe que en este libro nada se mueve: lo que falta no está de camino. */
  quiet: boolean;
}

/** Espacios que se enseñan sin espacio abierto. */
const SPACES = 8;
const FIRST_STEPS = 4;
/** Piezas de «lo que más mueves»: llenan dos filas de tres o tres de dos. */
const FREQUENT = 6;

/** Sin escribir: lo último que se abrió y lo que más se mueve. Sin espacio, los espacios; con el libro vacío, anotar. */
export function startOf({ start, items, hasSpace, quiet }: StartSources): Block[] {
  const plain = (item: PaletteItem): Entry => appEntry({ item, marks: [], via: null, named: true, whole: false });
  if (!hasSpace) {
    const spaces = items.filter((i) => i.section === 'workspaces').slice(0, SPACES);
    return [{ id: 'spaces', title: 'spaces', entries: [...spaces, ...items.filter((i) => i.id === 'app:new-space')].map(plain) }];
  }
  const recent = start.recent.map(hitEntry);
  // Lo que ya sale en «lo último» no se repite.
  const seen = new Set(recent.map((e) => e.id));
  const frequent = start.frequent.map(hitEntry).filter((e) => !seen.has(e.id)).slice(0, FREQUENT);
  const blocks: Block[] = [];
  if (recent.length > 0) blocks.push({ id: 'recent', title: 'recent', entries: recent });
  if (frequent.length > 0) blocks.push({ id: 'frequent', title: 'frequent', entries: frequent });
  if (blocks.length === 0 && quiet) blocks.push({ id: 'fresh', title: 'fresh', entries: items.filter((i) => i.section === 'actions').slice(0, FIRST_STEPS).map(plain) });
  return blocks;
}

/** Las entradas en el orden en que se ven: por aquí pasan las flechas. */
export const entriesOf = (best: FoundHit | null, blocks: readonly Block[]): Entry[] => [...(best === null ? [] : [hitEntry(best)]), ...blocks.flatMap((b) => b.entries)];
