// Revisar lo leído antes de guardarlo: qué hay que mirar, corregir una fila y las que son como ella. Funciones puras: cada
// decisión es una `Decision`, y las mismas sobre otra lectura del mismo archivo dan lo mismo.
import { usualTaxes, type TaxDefaults } from '../tax-defaults';
import { normalizeSearch } from '../text';
import type { Field, FieldValue, Id, IsoDate } from '../types';
import { conceptOf, openingOf } from './table';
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
  /** Con qué se vuelven a calcular los impuestos de una fila corregida. */
  taxDefaults?: TaxDefaults | undefined;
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

/** Un saldo que la cuenta ya tiene no se puede traer: no es un movimiento. */
export const canBring = (r: ImportPreviewRow): boolean =>
  r.draft !== null && r.status !== 'error' && r.status !== 'empty' && r.status !== 'ignored' && !(r.status === 'opening_suspect' && r.opening === null);

export const startReview = (preview: Pick<ImportPreview, 'rows'> & Partial<Pick<ImportPreview, 'taxDefaults'>>): Review => ({
  rows: preview.rows,
  include: new Set(preview.rows.filter((r) => canBring(r) && !r.skipByDefault).map((r) => r.index)),
  taxDefaults: preview.taxDefaults,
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
 * corrigió de otro modo no se toca. Una fecha es de su fila, y el lado de una transferencia también.
 */
export function equalRows(rows: readonly ImportPreviewRow[], index: number, change: RowChange): number[] {
  const one = rows.find((r) => r.index === index);
  if (one?.draft == null) return [];
  if ('date' in change || one.transfer !== null) return [index];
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

/** Una categoría de gasto no vale para una entrada. */
function fits(fields: readonly Field[], fieldId: Id, v: FieldValue, kind: 'income' | 'expense'): boolean {
  const applies = v.type === 'list' ? fields.find((f) => f.id === fieldId)?.options.find((o) => o.id === v.optionId)?.appliesTo : undefined;
  return applies === undefined || applies === 'both' || applies === (kind === 'income' ? 'in' : 'out');
}

/** Lo que se esperaba era de otra persona: ofrecer su pago le bajaría la deuda a quien no es. */
function ofAnother({ match }: ImportPreviewRow, fieldId: Id, value: FieldValue | null, fields: readonly Field[]): boolean {
  if (match == null || fields.find((f) => f.id === fieldId)?.role !== 'contact') return false;
  const own = match.as === 'debt' ? match.contactId : (match.values[fieldId]?.type === 'list' ? match.values[fieldId].optionId : null);
  return own !== null && !(value?.type === 'list' && value.optionId === own);
}

function changed(r: ImportPreviewRow, change: RowChange, fields: readonly Field[]): ImportPreviewRow {
  if (r.draft === null) return r;
  if ('date' in change) return calm({ ...r, draft: { ...r.draft, date: change.date } }, ['date_from_above', 'date_assumed', 'far_date']);
  if ('kind' in change) {
    if (r.transfer !== null) {
      // Decir que entró o salió en una transferencia es decir de qué lado está la cuenta de la fila.
      const { fromAccountId, toAccountId } = r.transfer;
      const turned = change.kind === r.draft.kind ? {} : { match: null, transfer: { fromAccountId: toAccountId, toAccountId: fromAccountId }, draft: { ...r.draft, kind: change.kind } };
      return calm({ ...r, ...turned }, ['unclear_kind']);
    }
    // Lo propuesto que ya no encaja se va; lo que dice el archivo, no.
    const filled = r.filled && r.draft.kind !== change.kind
      ? { ...r.filled, taxIds: null, values: Object.fromEntries(Object.entries(r.filled.values).filter(([id, v]) => v.source === 'said' || fits(fields, id, v.value, change.kind))) }
      : r.filled;
    // Lo que se esperaba era del otro lado: ya no es su pago.
    const match = r.match && r.draft.kind !== change.kind ? { match: null } : {};
    return calm({ ...r, ...match, draft: { ...r.draft, kind: change.kind }, ...(filled === undefined ? {} : { filled }) }, ['unclear_kind']);
  }
  const { fieldId, value } = change;
  // Repetido sobre otra lectura, puede tocar una fila que ahora es del otro lado.
  if (value !== null && !fits(fields, fieldId, value, r.draft.kind === 'income' ? 'income' : 'expense')) return r;
  const values = without(r.draft.values ?? {}, fieldId);
  const filled = r.filled ? { ...r.filled, values: without(r.filled.values, fieldId) } : r.filled;
  return {
    ...r,
    pendingOptions: r.pendingOptions.filter((p) => p.fieldId !== fieldId),
    draft: { ...r.draft, values: value === null ? values : { ...values, [fieldId]: value } },
    ...(ofAnother(r, fieldId, value, fields) ? { match: null } : {}),
    ...(filled === undefined ? {} : { filled }),
  };
}

function accepted(r: ImportPreviewRow): ImportPreviewRow {
  const alike = alikeFields(r);
  if (alike.length === 0 || !r.filled) return r;
  return { ...r, filled: { ...r.filled, values: Object.fromEntries(Object.entries(r.filled.values).map(([id, v]) => [id, alike.includes(id) ? { ...v, confidence: 'medium' as const } : v])) } };
}

/**
 * Los impuestos de siempre de una fila. Van con su categoría: si solo se parece, se proponen con ella y con la misma
 * confianza, y al guardar entran solo si ella entra. Una persona que solo se parece no los decide.
 */
export function withTaxes(r: ImportPreviewRow, defaults: TaxDefaults, fields: readonly Field[]): ImportPreviewRow {
  const { draft } = r;
  if (draft === null) return r;
  const found = (role: 'category' | 'contact') => {
    const field = fields.find((f) => f.role === role && f.type === 'list');
    return field === undefined ? null : valueOf(r, field.id);
  };
  const optionOf = (v: RowValue | null) => (v !== null && 'value' in v && v.value.type === 'list' ? v.value.optionId : null);
  const category = found('category');
  const contact = found('contact');
  const reference = fields.find((f) => f.role === 'reference');
  const voucher = reference === undefined ? null : valueOf(r, reference.id);
  // Una transferencia o un saldo inicial no llevan; una categoría recién creada, todavía tampoco.
  const none = r.transfer !== null || r.opening !== null || r.status === 'opening_suspect' || draft.amountMinor === 0 || category?.from === 'new';
  const ids = none
    ? []
    : usualTaxes(defaults, {
        direction: draft.kind === 'income' ? 'in' : 'out', date: draft.date, categoryOptionId: optionOf(category), contactId: contact?.from === 'alike' ? null : optionOf(contact),
        voucher: voucher !== null && 'value' in voucher && voucher.value.type === 'text' ? voucher.value.value : null,
      });
  if (ids.length === 0) return r.filled == null ? r : { ...r, filled: { ...r.filled, taxIds: null } };
  const filled = r.filled ?? { kind: null, accountId: null, values: {}, taxIds: null, concept: null, last: null };
  return { ...r, filled: { ...filled, taxIds: { value: ids, source: 'default', confidence: category?.from === 'alike' ? 'low' : 'medium', why: 'usual_tax' } } };
}

export function decide(review: Review, d: Decision, fields: readonly Field[]): Review {
  const which = new Set(d.rows);
  if (d.do === 'include') {
    const include = new Set(review.include);
    for (const r of review.rows) if (which.has(r.index)) (d.on && canBring(r) ? include.add(r.index) : include.delete(r.index));
    return { ...review, include };
  }
  const next = (r: ImportPreviewRow) => {
    if (d.do === 'settle') return calm(r, d.issues);
    let out = d.do === 'change' ? changed(r, d.change, fields) : accepted(r);
    // Lo que se corrige en un saldo inicial es lo que se guarda.
    if (out.opening !== null && out.draft !== null) out = { ...out, opening: openingOf(out.draft, out.opening.description) };
    return review.taxDefaults === undefined ? out : withTaxes(out, review.taxDefaults, fields);
  };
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
