// Revisar lo leído antes de guardarlo: qué hay que mirar, corregir una fila y las que son como ella. Funciones puras: cada
// decisión es una `Decision`, y las mismas sobre otra lectura del mismo archivo dan lo mismo.
import { normalizeSearch } from '../text';
import type { Field, FieldValue, Id, IsoDate } from '../types';
import { conceptOf } from './table';
import type { ImportIssue, ImportPreview, ImportPreviewRow } from './types';

/** `value: null` deja el campo vacío, también lo propuesto. */
export type RowChange = { kind: 'income' | 'expense' } | { fieldId: Id; value: FieldValue | null } | { date: IsoDate };

export type Decision =
  | { do: 'change'; rows: readonly number[]; change: RowChange }
  /** Dar por bueno lo que solo se parece. */
  | { do: 'accept'; rows: readonly number[] }
  /** Ya se miró: deja de ser una duda. */
  | { do: 'settle'; rows: readonly number[]; issues: readonly ImportIssue[] }
  | { do: 'include'; rows: readonly number[]; on: boolean };

export interface Review {
  rows: readonly ImportPreviewRow[];
  /** Lo que se va a traer. */
  include: ReadonlySet<number>;
}

/** Lo que pide una mirada, en el orden en que conviene resolverlo. */
export const DOUBTS = ['unread', 'kind', 'known', 'twice', 'date', 'alike', 'other'] as const;
export type Doubt = (typeof DOUBTS)[number];

/** Los avisos de cada duda. `unread` son las filas con error y `alike`, lo propuesto por parecido. */
export const DOUBT_ISSUES: Readonly<Partial<Record<Doubt, readonly ImportIssue[]>>> = {
  kind: ['unclear_kind'],
  known: ['possible_duplicate'],
  twice: ['duplicate_in_file'],
  date: ['date_from_above', 'date_assumed'],
};
const NAMED = new Set<ImportIssue>(Object.values(DOUBT_ISSUES).flat());

export const canBring = (r: ImportPreviewRow): boolean => r.draft !== null && r.status !== 'error' && r.status !== 'empty' && r.status !== 'ignored';

export const startReview = (preview: Pick<ImportPreview, 'rows'>): Review => ({
  rows: preview.rows,
  include: new Set(preview.rows.filter((r) => canBring(r) && !r.skipByDefault).map((r) => r.index)),
});

/** Campos que se proponen solo por parecido y nadie ha confirmado. */
export function alikeFields(r: ImportPreviewRow): Id[] {
  return Object.entries(r.filled?.values ?? {}).flatMap(([id, v]) => (v.source !== 'said' && v.confidence === 'low' ? [id] : []));
}

/** Lo que tendrá la fila en un campo: lo que dice el archivo, lo que se va a crear o lo propuesto. */
export type RowValue = { value: FieldValue; from: 'said' | 'filled' | 'alike' } | { label: string; from: 'new' };
export function valueOf(r: ImportPreviewRow, fieldId: Id): RowValue | null {
  const created = r.pendingOptions.find((p) => p.fieldId === fieldId);
  if (created !== undefined) return { label: created.label, from: 'new' };
  const said = r.draft?.values?.[fieldId];
  if (said !== undefined) return { value: said, from: 'said' };
  const filled = r.filled?.values[fieldId];
  if (filled === undefined) return null;
  return { value: filled.value, from: filled.source === 'said' ? 'said' : filled.confidence === 'low' ? 'alike' : 'filled' };
}

const sameValue = (a: RowValue | null, b: RowValue | null): boolean =>
  a === null || b === null ? a === b : 'label' in a || 'label' in b ? 'label' in a && 'label' in b && a.label === b.label : JSON.stringify(a.value) === JSON.stringify(b.value);

/**
 * La fila y las que son como ella: mismo concepto, mismo lado y lo mismo puesto en lo que se corrige. Una que ya se
 * corrigió de otro modo no se toca. Una fecha es de su fila.
 */
export function equalRows(rows: readonly ImportPreviewRow[], index: number, change: RowChange): number[] {
  const one = rows.find((r) => r.index === index);
  if (one?.draft == null) return [];
  if ('date' in change) return [index];
  const concept = conceptOf(one.draft.description);
  const mine = 'fieldId' in change ? valueOf(one, change.fieldId) : null;
  return rows.flatMap((r) =>
    r.index === index ||
    (canBring(r) && r.transfer === null && r.status !== 'opening_suspect' && r.status !== 'duplicate' && r.draft?.kind === one.draft?.kind &&
      (!('fieldId' in change) || sameValue(valueOf(r, change.fieldId), mine)) && concept !== '' && conceptOf(r.draft!.description) === concept)
      ? [r.index]
      : [],
  );
}

const without = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

/** Sin esos avisos; si era lo único, la fila queda lista. */
function calm(r: ImportPreviewRow, issues: readonly ImportIssue[]): ImportPreviewRow {
  const left = r.issues.filter((i) => !issues.includes(i));
  return { ...r, issues: left, status: r.status === 'warning' && left.length === 0 ? 'ok' : r.status };
}

function changed(r: ImportPreviewRow, change: RowChange, fields: readonly Field[]): ImportPreviewRow {
  if (r.draft === null) return r;
  if ('date' in change) return calm({ ...r, draft: { ...r.draft, date: change.date } }, ['date_from_above', 'date_assumed', 'far_date']);
  if ('kind' in change) {
    if (r.transfer !== null) return r;
    const side = change.kind === 'income' ? 'in' : 'out';
    // Una categoría de gasto no vale para una entrada: lo propuesto que ya no encaja se va; lo que dice el archivo, no.
    const fits = (id: Id, v: FieldValue) => {
      const applies = v.type === 'list' ? fields.find((f) => f.id === id)?.options.find((o) => o.id === v.optionId)?.appliesTo : undefined;
      return applies === undefined || applies === 'both' || applies === side;
    };
    const filled = r.filled && r.draft.kind !== change.kind
      ? { ...r.filled, taxIds: null, values: Object.fromEntries(Object.entries(r.filled.values).filter(([id, v]) => v.source === 'said' || fits(id, v.value))) }
      : r.filled;
    return calm({ ...r, draft: { ...r.draft, kind: change.kind }, ...(filled === undefined ? {} : { filled }) }, ['unclear_kind']);
  }
  const { fieldId, value } = change;
  const values = without(r.draft.values ?? {}, fieldId);
  const filled = r.filled ? { ...r.filled, values: without(r.filled.values, fieldId) } : r.filled;
  return {
    ...r,
    pendingOptions: r.pendingOptions.filter((p) => p.fieldId !== fieldId),
    draft: { ...r.draft, values: value === null ? values : { ...values, [fieldId]: value } },
    ...(filled === undefined ? {} : { filled }),
  };
}

function accepted(r: ImportPreviewRow): ImportPreviewRow {
  const alike = alikeFields(r);
  if (alike.length === 0 || !r.filled) return r;
  return { ...r, filled: { ...r.filled, values: Object.fromEntries(Object.entries(r.filled.values).map(([id, v]) => [id, alike.includes(id) ? { ...v, confidence: 'medium' as const } : v])) } };
}

export function decide(review: Review, d: Decision, fields: readonly Field[]): Review {
  const which = new Set(d.rows);
  if (d.do === 'include') {
    const include = new Set(review.include);
    for (const r of review.rows) if (which.has(r.index)) (d.on && canBring(r) ? include.add(r.index) : include.delete(r.index));
    return { ...review, include };
  }
  const next = (r: ImportPreviewRow) => (d.do === 'change' ? changed(r, d.change, fields) : d.do === 'accept' ? accepted(r) : calm(r, d.issues));
  return { ...review, rows: review.rows.map((r) => (which.has(r.index) ? next(r) : r)) };
}

/** Qué queda por mirar. Lo que no se va a traer ya no es una duda, salvo lo que no se pudo leer. */
export function doubtsOf({ rows, include }: Review): Array<{ doubt: Doubt; rows: number[] }> {
  const groups = new Map(DOUBTS.map((d) => [d, [] as number[]]));
  for (const r of rows) {
    // Sin saber de qué cuenta es, lo que se pregunta es la cuenta, una vez para todas las filas.
    if (r.status === 'error' && r.issues.some((i) => i !== 'unknown_account')) groups.get('unread')!.push(r.index);
    if (!include.has(r.index)) continue;
    for (const [doubt, issues] of Object.entries(DOUBT_ISSUES) as Array<[Doubt, readonly ImportIssue[]]>) if (issues.some((i) => r.issues.includes(i))) groups.get(doubt)!.push(r.index);
    if (alikeFields(r).length > 0) groups.get('alike')!.push(r.index);
    if (r.issues.some((i) => !NAMED.has(i) && i !== 'opening_suspect')) groups.get('other')!.push(r.index);
  }
  return DOUBTS.flatMap((doubt) => (groups.get(doubt)!.length > 0 ? [{ doubt, rows: groups.get(doubt)! }] : []));
}

/** Las opciones que se crearían, con las que ya hay y se escriben casi igual. */
export function newOptionsOf({ rows, include }: Review, preview: Pick<ImportPreview, 'newOptions'>): Array<ImportPreview['newOptions'][number] & { rows: number[] }> {
  const keyOf = (o: { fieldId: Id; label: string }) => `${o.fieldId}|${normalizeSearch(o.label)}`;
  const uses = new Map(preview.newOptions.map((o) => [keyOf(o), [] as number[]]));
  for (const r of rows) if (include.has(r.index)) for (const p of r.pendingOptions) uses.get(keyOf(p))?.push(r.index);
  return preview.newOptions.flatMap((o) => {
    const at = uses.get(keyOf(o)) ?? [];
    return at.length === 0 ? [] : [{ ...o, rowCount: at.length, rows: at }];
  });
}
