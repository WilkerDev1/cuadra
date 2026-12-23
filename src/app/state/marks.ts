// Lo marcado en una lista. Sin React: se prueba solo. Dos formas: las filas que se tocaron, o todas las del filtro
// menos unas cuantas (aunque la mayoría no se haya cargado todavía).

export interface Marks {
  /** Se está eligiendo, aunque todavía no haya nada marcado (⋯ «Seleccionar»). */
  picking: boolean;
  ids: ReadonlySet<string>;
  /** Todo el filtro; `except` son las que se quitaron. */
  all: boolean;
  except: ReadonlySet<string>;
  /** La última que se tocó: de ahí parte Mayús + clic. */
  anchor: string | null;
}

export const NO_MARKS: Marks = { picking: false, ids: new Set(), all: false, except: new Set(), anchor: null };

/** A qué se aplica una acción en bloque: lo que espera `BulkService`. */
export type MarkTarget<F> = { ids: string[] } | { filter: F; except: string[]; expectedCount: number };

const flip = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
};

export const isMarked = (m: Marks, id: string): boolean => (m.all ? !m.except.has(id) : m.ids.has(id));

/** Quitar la última marca termina: nadie se queda en un modo sin nada que hacer. */
export function toggleMark(m: Marks, id: string): Marks {
  if (m.all) return { ...m, except: flip(m.except, id), anchor: id };
  const ids = flip(m.ids, id);
  return ids.size === 0 ? NO_MARKS : { ...m, picking: true, ids, anchor: id };
}

/** Marca desde la última tocada hasta esta, en el orden de la lista. */
export function extendMarks(m: Marks, rows: readonly string[], id: string): Marks {
  const to = rows.indexOf(id);
  if (to < 0) return m;
  const from = m.anchor === null ? -1 : rows.indexOf(m.anchor);
  const range = from < 0 ? [id] : rows.slice(Math.min(from, to), Math.max(from, to) + 1);
  const anchor = from < 0 ? id : m.anchor;
  if (m.all) return { ...m, except: new Set([...m.except].filter((x) => !range.includes(x))), anchor };
  return { ...m, picking: true, ids: new Set([...m.ids, ...range]), anchor };
}

/** Todo lo cargado. */
export function markRows(rows: readonly string[]): Marks {
  return rows.length === 0 ? NO_MARKS : { ...NO_MARKS, picking: true, ids: new Set(rows), anchor: rows[0] ?? null };
}

/** Todo el filtro, también lo que no se ha cargado. */
export const markFilter = (): Marks => ({ ...NO_MARKS, picking: true, all: true });

export const countMarks = (m: Marks, total: number): number => (m.all ? Math.max(0, total - m.except.size) : m.ids.size);

/** ¿Están marcadas todas las filas cargadas? Entonces se ofrece marcar el filtro entero. */
export const allRowsMarked = (m: Marks, rows: readonly string[]): boolean => rows.length > 0 && rows.every((id) => isMarked(m, id));

export function targetOf<F>(m: Marks, filter: F, total: number): MarkTarget<F> {
  return m.all ? { filter, except: [...m.except], expectedCount: countMarks(m, total) } : { ids: [...m.ids] };
}
