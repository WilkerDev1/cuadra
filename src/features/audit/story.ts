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
  /** Entró (o salió) con su papel: es una sola cosa, y la frase lo dice. */
  paper?: Paper;
}

/** `invoice`: con los datos de su factura. Lo demás, lo que es el archivo. */
export interface Paper {
  what: 'invoice' | 'photo' | 'pdf' | 'file';
  n: number;
}

const ms = (e: AuditEntry): number => new Date(e.at).getTime();

/** Lo de un asistente se aceptó junto, tardara lo que tardara. Lo de la persona, por lo seguido que va. */
const sameGesture = (newer: AuditEntry, older: AuditEntry): boolean =>
  newer.group === older.group && (newer.group !== undefined || ms(newer) - ms(older) <= SAME_GESTURE_MS);

/** Lo de un asistente va junto. Lo que ya es un gesto entero y se deshace entero va solo: junto a otro perdería su «Deshacer». */
const gestureOf = (e: AuditEntry): string => e.group ?? (wholeGesture(e) ? e.id : e.message);

/** Lo que anota dinero con papel y, si se deshizo, lo que lo anula. */
const RECORDED = /^audit\.(tx\.create|split\.create|transferTax|batch\.(capture|append))$/;
const TAKEN_BACK = /^audit\.((tx|split)\.void|batch\.void)$/;
const ATTACHMENT = /^audit\.attachment\.(add|remove)$/;
const VOUCHER = /^audit\.voucher\.(add|none|edit)$/;

/** Lo que solo existe porque había un papel: sus archivos, su factura, el RNC que dio y el número que se escribió al leerla. */
const comesWithPaper = (e: AuditEntry, recorded: ReadonlySet<string | null>): boolean =>
  ATTACHMENT.test(e.message) ||
  VOUCHER.test(e.message) ||
  (e.message === 'audit.contact.edit' && e.changes.every((c) => c.path === 'contact:tax_id' || c.path === 'contact:tax_id_kind')) ||
  (e.message === 'audit.tx.edit' && recorded.has(e.entityId) && e.changes.every((c) => c.path.startsWith('field:')));

const mimesOf = (e: AuditEntry): string[] =>
  e.changes.flatMap((c) => {
    const file = (c.new ?? c.old) as { mime?: unknown } | null;
    return c.path.startsWith('attachment:') && typeof file?.mime === 'string' ? [file.mime] : [];
  });

/** Un grupo que es un solo apunte con su papel: el apunte que da la cara y qué traía. `null`: es otra cosa. */
function withPaperOf(same: readonly Story[]): { main: Story; paper: Paper } | null {
  if (same.some((s) => s.head.group === undefined)) return null;
  const pattern = same[0]!.head.undoes === undefined ? RECORDED : TAKEN_BACK;
  const mains = same.filter((s) => pattern.test(s.head.message));
  if (mains.length !== 1) return null;
  const main = mains[0]!;
  const rest = same.filter((s) => s !== main).map((s) => s.head);
  // De un lote, los movimientos son los que llevan archivo.
  const recorded = new Set([main.head.entityId, ...rest.filter((e) => ATTACHMENT.test(e.message)).map((e) => e.entityId)]);
  if (!rest.every((e) => comesWithPaper(e, recorded))) return null;
  const invoices = new Set(rest.filter((e) => VOUCHER.test(e.message)).map((e) => e.entityId)).size;
  if (invoices > 0) return { main, paper: { what: 'invoice', n: invoices } };
  const mimes = rest.flatMap(mimesOf);
  if (mimes.length === 0) return null;
  const what = mimes.every((m) => m.startsWith('image/')) ? 'photo' : mimes.every((m) => m === 'application/pdf') ? 'pdf' : 'file';
  return { main, paper: { what, n: mimes.length } };
}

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
      const paper = same.length > 1 ? withPaperOf(same) : null;
      if (paper !== null) {
        out.push({ ...paper.main, paper: paper.paper });
        continue;
      }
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
