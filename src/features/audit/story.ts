// El historial contado como pasó: varias ediciones seguidas de lo mismo son una, y lo que se hizo de una vez es una
// sola entrada que se despliega. Lógica pura: entran las entradas de lo más reciente a lo más antiguo, y así salen.
import { undoOutlook, type AuditEntry, type IsoDate } from '../../core';
import { foldFixes, type Fix } from '../../app/data/fold';
import { localDay, undoOf, wholeGesture } from './model';

/** Dos cosas más juntas que esto no se hacen a mano: salieron del mismo gesto. */
const SAME_GESTURE_MS = 2_000;

export interface Story extends Fix {
  /** Lo que se hizo de una vez: se despliega. Vacío si es una sola cosa. */
  parts: readonly Story[];
}

const ms = (e: AuditEntry): number => new Date(e.at).getTime();

/** Lo de un asistente se aceptó junto, tardara lo que tardara. Lo de la persona, por lo seguido que va. */
const sameGesture = (newer: AuditEntry, older: AuditEntry): boolean =>
  newer.group === older.group && (newer.group !== undefined || ms(newer) - ms(older) <= SAME_GESTURE_MS);

/** Lo de un asistente va junto. Lo que ya es un gesto entero y se deshace entero va solo: junto a otro perdería su «Deshacer». */
const gestureOf = (e: AuditEntry): string => e.group ?? (wholeGesture(e) ? e.id : e.message);

/**
 * Lo mismo hecho a varias cosas en el mismo gesto, junto donde estaba la primera. Lo distinto se queda como está, salvo lo
 * de un asistente: se aceptó junto y se deshace junto.
 */
function foldGestures(stories: readonly Story[]): Story[] {
  const out: Story[] = [];
  for (let i = 0; i < stories.length; ) {
    let end = i + 1;
    while (end < stories.length && sameGesture(stories[end - 1]!.head, stories[end]!.head)) end += 1;
    const together = new Map<string, Story[]>();
    for (const s of stories.slice(i, end)) {
      const by = gestureOf(s.head);
      together.set(by, [...(together.get(by) ?? []), s]);
    }
    for (const same of together.values()) {
      const [top] = same;
      out.push(same.length === 1 ? top! : { key: `g:${top!.key}`, head: top!.head, times: same.reduce((n, s) => n + s.times, 0), parts: same });
    }
    i = end;
  }
  return out;
}

export const tell = (entries: readonly AuditEntry[]): Story[] => foldGestures(foldFixes(entries).map((fix) => ({ ...fix, parts: [] })));

/** Lo que cuenta una historia, entrada por entrada. */
export const entriesOf = (s: Story): AuditEntry[] => (s.parts.length === 0 ? [s.head] : s.parts.map((p) => p.head));

/** `all`: cuántos cambios se deshacen cuando la fila enseña menos. */
export type UndoOffer = { how: 'action' } | { how: 'group'; all: number | null } | { how: null; why: 'person' | 'missing' | 'nothing' };

/**
 * Qué ofrece la fila de una historia. De un grupo decide `whole`, entero: el filtro o la página pueden enseñar solo una
 * parte, y sin haberlo leído no se ofrece nada.
 */
export function undoOffer(story: Story, whole: readonly AuditEntry[] | undefined): UndoOffer | null {
  const shown = entriesOf(story);
  if (story.head.group === undefined) return undoOf(shown) === null ? null : { how: 'action' };
  if (whole === undefined || whole.length === 0 || whole[0]!.reverted === 'all') return null;
  const { why } = undoOutlook(whole);
  if (why !== null) return why === 'undo' ? null : { how: null, why };
  const total = tell(whole).reduce((n, s) => n + entriesOf(s).length, 0);
  return { how: 'group', all: total > entriesOf(story).length ? total : null };
}

export type StoryItem =
  | { type: 'day'; key: string; day: IsoDate }
  | { type: 'story'; key: string; story: Story }
  /** Una de las partes de lo que está desplegado. `said`: la de arriba ya dice qué se le hizo. */
  | { type: 'part'; key: string; story: Story; said: boolean };

/** Lo mismo hecho a varias cosas: una frase vale para todas. Un asistente hace cosas distintas de una vez. */
export const alike = (s: Story): boolean => s.head.undoes === undefined && s.parts.every((p) => p.head.message === s.head.message);

/** Aplanado para la lista: cada día con su cabecera y, de lo desplegado, sus partes debajo. */
export function flatten(stories: readonly Story[], open: ReadonlySet<string>): StoryItem[] {
  const out: StoryItem[] = [];
  let day: IsoDate | null = null;
  for (const story of stories) {
    const on = localDay(story.head.at);
    if (on !== day) out.push({ type: 'day', key: `d:${on}`, day: on });
    day = on;
    out.push({ type: 'story', key: story.key, story });
    if (open.has(story.key)) out.push(...story.parts.map((part): StoryItem => ({ type: 'part', key: `p:${part.key}`, story: part, said: alike(story) })));
  }
  return out;
}
