// El historial contado como pasó: varias ediciones seguidas de lo mismo son una, y lo que se hizo de una vez es una
// sola entrada que se despliega. Lógica pura: entran las entradas de lo más reciente a lo más antiguo, y así salen.
import type { AuditEntry, IsoDate } from '../../core';
import { foldFixes, type Fix } from '../../app/data/fold';
import { localDay, undoOf } from './model';

/** Dos cosas más juntas que esto no se hacen a mano: salieron del mismo gesto. */
const SAME_GESTURE_MS = 2_000;

export interface Story extends Fix {
  /** Lo que se hizo de una vez: se despliega. Vacío si es una sola cosa. */
  parts: readonly Story[];
}

const ms = (e: AuditEntry): number => new Date(e.at).getTime();

/** Lo que ya es un gesto entero y se deshace entero va solo: junto a otro perdería su «Deshacer». */
const gestureOf = (e: AuditEntry): string => (undoOf(e) === null ? e.message : e.id);

/** Lo mismo hecho a varias cosas en el mismo gesto, junto donde estaba la primera. Lo distinto se queda como está. */
function foldGestures(stories: readonly Story[]): Story[] {
  const out: Story[] = [];
  for (let i = 0; i < stories.length; ) {
    let end = i + 1;
    while (end < stories.length && ms(stories[end - 1]!.head) - ms(stories[end]!.head) <= SAME_GESTURE_MS) end += 1;
    const alike = new Map<string, Story[]>();
    for (const s of stories.slice(i, end)) alike.set(gestureOf(s.head), [...(alike.get(gestureOf(s.head)) ?? []), s]);
    for (const same of alike.values()) {
      const [top] = same;
      out.push(same.length === 1 ? top! : { key: `g:${top!.key}`, head: top!.head, times: same.reduce((n, s) => n + s.times, 0), parts: same });
    }
    i = end;
  }
  return out;
}

export const tell = (entries: readonly AuditEntry[]): Story[] => foldGestures(foldFixes(entries).map((fix) => ({ ...fix, parts: [] })));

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
