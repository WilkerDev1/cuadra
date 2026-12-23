// El historial contado como pasó: varias ediciones seguidas de lo mismo son una, y lo que se hizo de una vez es una
// sola entrada que se despliega. Lógica pura: entran las entradas de lo más reciente a lo más antiguo, y así salen.
import type { AuditEntry, IsoDate } from '../../core';
import { localDay } from './model';

/** Seguir tocando lo mismo dentro de este rato es el mismo arreglo. */
const SAME_FIX_MS = 60_000;
/** Dos cosas más juntas que esto no se hacen a mano: salieron del mismo gesto. */
const SAME_GESTURE_MS = 2_000;

export interface Story {
  key: string;
  /** La que da la cara: con varias ediciones seguidas, la última, con el antes de la primera. */
  head: AuditEntry;
  /** Cuántas entradas del historial cuenta. */
  times: number;
  /** Lo que se hizo de una vez: se despliega. Vacío si es una sola cosa. */
  parts: readonly Story[];
}

const ms = (e: AuditEntry): number => new Date(e.at).getTime();
const sameThing = (a: AuditEntry, b: AuditEntry): boolean => a.entityId !== null && a.entityId === b.entityId && a.entityType === b.entityType;

/** ¿`newer` sigue contando lo mismo que `older`? El que da la cara de los dos, o `null` si son cosas distintas. */
function faceOf(newer: AuditEntry, older: AuditEntry): AuditEntry | null {
  if (!sameThing(newer, older)) return null;
  // Solo corregir lo mismo: enlazar seis abonos a una deuda son seis hechos, aunque también sean «ediciones» de ella.
  if (/\.(edit|change)$/.test(newer.message) && newer.message === older.message) return newer;
  // El motivo se escribe justo después de anular: es parte de la anulación.
  if (newer.message.endsWith('.void_reason') && older.action === 'void') return older;
  // Empezar y terminar en el acto es una sola cosa: haber conciliado, haber emitido la factura.
  if ((newer.action === 'reconcile' && older.message === 'audit.statement.start') || (newer.action === 'issue' && older.message.endsWith('.create'))) return newer;
  return null;
}

type Change = AuditEntry['changes'][number];

/** De cada dato, lo que valía antes de la primera y lo que quedó con la última. Lo que volvió a su sitio no cambió. */
export function mergeChanges(newer: readonly Change[], older: readonly Change[]): Change[] {
  const keyOf = (c: Change) => `${c.entityId ?? ''} ${c.path}`;
  const first = new Map(older.map((c) => [keyOf(c), c]));
  const last = new Map(newer.map((c) => [keyOf(c), c]));
  return [...new Set([...first.keys(), ...last.keys()])].flatMap((k) => {
    const a = first.get(k);
    const b = last.get(k);
    const c = a === undefined ? b! : b === undefined ? a : { ...b, old: a.old };
    return JSON.stringify(c.old ?? null) === JSON.stringify(c.new ?? null) ? [] : [c];
  });
}

/** Ediciones seguidas de la misma cosa, en una: aunque entre medias se tocara otra. */
function foldFixes(entries: readonly AuditEntry[]): Story[] {
  const out: (Story & { oldest: number })[] = [];
  for (const e of entries) {
    let into: (typeof out)[number] | undefined;
    let face: AuditEntry | null = null;
    for (let i = out.length - 1; i >= 0 && face === null; i -= 1) {
      const s = out[i]!;
      if (s.oldest - ms(e) > SAME_FIX_MS) break;
      face = faceOf(s.head, e);
      if (face !== null) into = s;
    }
    if (into === undefined || face === null) out.push({ key: e.id, head: e, times: 1, parts: [], oldest: ms(e) });
    else {
      into.head = { ...face, changes: mergeChanges(into.head.changes, e.changes) };
      into.times += 1;
      into.oldest = ms(e);
    }
  }
  return out.map(({ key, head, times }) => ({ key, head, times, parts: [] }));
}

/** Lo mismo hecho a varias cosas en el mismo gesto, junto donde estaba la primera. Lo distinto se queda como está. */
function foldGestures(stories: readonly Story[]): Story[] {
  const out: Story[] = [];
  for (let i = 0; i < stories.length; ) {
    let end = i + 1;
    while (end < stories.length && ms(stories[end - 1]!.head) - ms(stories[end]!.head) <= SAME_GESTURE_MS) end += 1;
    const alike = new Map<string, Story[]>();
    for (const s of stories.slice(i, end)) alike.set(s.head.message, [...(alike.get(s.head.message) ?? []), s]);
    for (const same of alike.values()) {
      const [top] = same;
      out.push(same.length === 1 ? top! : { key: `g:${top!.key}`, head: top!.head, times: same.reduce((n, s) => n + s.times, 0), parts: same });
    }
    i = end;
  }
  return out;
}

export const tell = (entries: readonly AuditEntry[]): Story[] => foldGestures(foldFixes(entries));

export type StoryItem =
  | { type: 'day'; key: string; day: IsoDate }
  | { type: 'story'; key: string; story: Story }
  /** Una de las partes de lo que está desplegado. */
  | { type: 'part'; key: string; story: Story };

/** Aplanado para la lista: cada día con su cabecera y, de lo desplegado, sus partes debajo. */
export function flatten(stories: readonly Story[], open: ReadonlySet<string>): StoryItem[] {
  const out: StoryItem[] = [];
  let day: IsoDate | null = null;
  for (const story of stories) {
    const on = localDay(story.head.at);
    if (on !== day) out.push({ type: 'day', key: `d:${on}`, day: on });
    day = on;
    out.push({ type: 'story', key: story.key, story });
    if (open.has(story.key)) out.push(...story.parts.map((part): StoryItem => ({ type: 'part', key: `p:${part.key}`, story: part })));
  }
  return out;
}

/** Lo que otra entrada deshizo: su «Deshacer» ya no hace falta. */
export const undoneBy = (entries: readonly AuditEntry[]): ReadonlySet<string> => new Set(entries.flatMap((e) => (typeof e.params?.['reverts'] === 'string' ? [e.params['reverts']] : [])));

/** Si la frase ya dice ese valor, tal cual y no como trozo de otro («20» no está en «2026»). */
export const says = (sentence: string, value: string): boolean =>
  ` ${sentence} `.split(value).some((before, i, all) => i < all.length - 1 && !/[\p{L}\p{N}]$/u.test(before) && !/^[\p{L}\p{N}]/u.test(all[i + 1]!));
