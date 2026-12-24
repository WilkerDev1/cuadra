// De lo que entendió `parseQuickText` al formulario: qué se rellena, qué trozo del texto dio cada dato y cómo se
// deshace. Puro: la entrada de texto (components/QuickText.tsx) solo pinta esto.
import type {
  Confidence,
  Field,
  FieldValue,
  FieldValues,
  Id,
  QuickDraft,
  QuickKind,
  QuickSuggestion,
  QuickTextResult,
  Span,
} from '../../../core';
import { normalizeSearch } from '../../../core';
import { exprFromMinor } from './amount';
import { fieldValueEquals, type EntryKind, type EntryState } from './entry';
import { choose, type TransferPair } from './transfer';

/** Lo leído, con los campos con que se leyó (para nombrar y filtrar valores). */
export interface Reading {
  result: QuickTextResult;
  fields: readonly Field[];
}

export type QuickPart = 'amount' | 'kind' | 'date' | 'account' | 'to_account' | 'description' | `field:${Id}`;

const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

interface Piece {
  part: QuickPart;
  spans: readonly Span[];
  source: 'text' | 'history';
  confidence: Confidence;
}

function pieces(d: QuickDraft): Piece[] {
  const out: Piece[] = [];
  const add = (part: QuickPart, u: { spans: Span[]; source: 'text' | 'history'; confidence: Confidence } | null) => {
    if (u !== null) out.push({ part, spans: u.spans, source: u.source, confidence: u.confidence });
  };
  add('amount', d.amountMinor);
  add('kind', d.kind);
  add('date', d.date);
  add('account', d.accountId);
  add('to_account', d.toAccountId);
  for (const [id, v] of Object.entries(d.values)) add(`field:${id}`, v);
  add('description', d.description);
  return out;
}

/** Lo que viene de la costumbre o del mensaje entero no tiene un trozo que señalar: se cuenta aparte (`unseen`). */
const shows = (d: QuickDraft, p: Piece, s: Span) => p.source === 'text' && (p.part === 'description' || s.start > d.span.start || s.end < d.span.end);

export interface EchoPiece {
  text: string;
  /** Datos que salieron de este trozo; el primero es el que conviene mirar antes. Vacío: no se usó. */
  parts: QuickPart[];
  /** La menor seguridad entre ellos. */
  confidence: Confidence;
}

/** El texto partido en trozos, cada uno con los datos que dio. */
export function echo(text: string, d: QuickDraft): EchoPiece[] {
  const marks = pieces(d).flatMap((p) => p.spans.filter((s) => shows(d, p, s)).map((s) => ({ ...p, start: s.start, end: s.end })));
  const cuts = new Set([0, text.length]);
  for (const m of marks) cuts.add(m.start).add(m.end);
  const at = [...cuts].filter((c) => c >= 0 && c <= text.length).sort((a, b) => a - b);
  const out: EchoPiece[] = [];
  for (let i = 0; i + 1 < at.length; i += 1) {
    const [start, end] = [at[i]!, at[i + 1]!];
    const here = marks.filter((m) => m.start <= start && m.end >= end).sort((a, b) => RANK[a.confidence] - RANK[b.confidence]);
    const parts = [...new Set(here.map((m) => m.part))];
    const slice = text.slice(start, end);
    const last = out.at(-1);
    if (last !== undefined && last.parts.join() === parts.join()) last.text += slice;
    else out.push({ text: slice, parts, confidence: here[0]?.confidence ?? 'high' });
  }
  return out;
}

/** Datos que rellenamos sin un trozo que los señale: por costumbre, o por el mensaje entero. */
export function unseen(d: QuickDraft): Array<{ part: QuickPart; source: 'text' | 'history' }> {
  return pieces(d)
    .filter((p) => p.part !== 'description' && !p.spans.some((s) => shows(d, p, s)))
    .map(({ part, source }) => ({ part, source }));
}

// ── Rellenar ─────────────────────────────────────────────────────────────────────────

const fits = (applies: Field['appliesTo'], kind: QuickKind) => applies === 'both' || kind === 'transfer' || (applies === 'in') === (kind === 'income');

/** ¿Sale este campo en el formulario de ese tipo? */
export const fitsKind = (f: Field, kind: QuickKind): boolean => f.active && fits(f.appliesTo, kind);

/** ¿Sirve este valor para este tipo? (el campo y, si es una lista, la opción). */
export function valueFits(fields: readonly Field[], id: Id, value: FieldValue, kind: QuickKind): boolean {
  const f = fields.find((x) => x.id === id);
  if (f === undefined || !f.active || !fits(f.appliesTo, kind)) return false;
  if (value.type !== 'list') return true;
  const o = f.options.find((x) => x.id === value.optionId);
  return o !== undefined && o.active && fits(o.appliesTo, kind);
}

/** El formulario con lo entendido encima. Lo que el texto no dice (notas incluidas) se queda como estaba. */
export function fillEntry(state: EntryState, d: QuickDraft, fields: readonly Field[], minorDigits: number): EntryState {
  const kind: EntryKind = d.kind === null || d.kind.value === 'transfer' ? state.kind : d.kind.value;
  // Como al cambiar el tipo a mano: las categorías de un tipo no sirven para el otro.
  const values: FieldValues = kind === state.kind ? { ...state.values } : {};
  for (const [id, v] of Object.entries(d.values)) if (valueFits(fields, id, v.value, kind)) values[id] = v.value;
  return {
    ...state,
    kind,
    values,
    ...(d.amountMinor === null ? {} : { expr: exprFromMinor(d.amountMinor.value, minorDigits) }),
    ...(d.date === null ? {} : { date: d.date.value }),
    ...(d.accountId === null ? {} : { accountId: d.accountId.value }),
    ...(d.description === null ? {} : { description: d.description.value }),
  };
}

export interface TransferState extends TransferPair {
  expr: string;
  date: string;
  description: string;
}

/** Lo mismo para una transferencia. Si la cuenta dicha ya está en el otro lado, se intercambian. */
export function fillTransfer(state: TransferState, d: QuickDraft, minorDigits: number): TransferState {
  let pair: TransferPair = { fromId: state.fromId, toId: state.toId };
  if (d.accountId !== null) pair = choose(pair, 'from', d.accountId.value);
  if (d.toAccountId !== null) pair = choose(pair, 'to', d.toAccountId.value);
  return {
    ...pair,
    expr: d.amountMinor === null ? state.expr : exprFromMinor(d.amountMinor.value, minorDigits),
    date: d.date?.value ?? state.date,
    description: d.description?.value ?? state.description,
  };
}

/** Quita lo que puso una lectura y no se ha tocado después: así releer un texto corregido no arrastra lo anterior. */
export function unfill<S extends object>(current: S, before: S, after: S): S {
  const out: S = { ...current };
  // También lo que la lectura añadió y antes no estaba (los impuestos que dijo un papel).
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof S & string>) {
    if (k === 'values') continue;
    if (Object.is(current[k], after[k])) out[k] = before[k];
  }
  const all = [current, before, after].map((s) => (s as { values?: FieldValues }).values);
  const [cur, was, put] = all;
  if (cur === undefined || was === undefined || put === undefined) return out;
  const values: FieldValues = { ...cur };
  for (const id of new Set([...Object.keys(was), ...Object.keys(put)])) {
    if (!fieldValueEquals(cur[id], put[id])) continue;
    const back = was[id];
    if (back === undefined) delete values[id];
    else values[id] = back;
  }
  return { ...out, values };
}

// ── Costumbres ───────────────────────────────────────────────────────────────────────

export const MAX_LOOKUPS = 12;

/** Conceptos leídos cuyo uso anterior no está entre las sugerencias que ya se tenían. */
export function conceptsToLookUp(result: QuickTextResult, known: readonly QuickSuggestion[]): string[] {
  const seen = new Set(known.map((s) => normalizeSearch(s.description)));
  const out: string[] = [];
  for (const d of result.drafts) {
    const concept = d.description?.value ?? '';
    const key = normalizeSearch(concept);
    if (key === '' || seen.has(key)) continue;
    seen.add(key);
    out.push(concept);
    if (out.length >= MAX_LOOKUPS) break;
  }
  return out;
}

export function mergeSuggestions(...lists: ReadonlyArray<readonly QuickSuggestion[]>): QuickSuggestion[] {
  const byKey = new Map<string, QuickSuggestion>();
  for (const s of lists.flat()) {
    const key = `${s.kind}|${normalizeSearch(s.description)}`;
    if (!byKey.has(key)) byKey.set(key, s);
  }
  return [...byKey.values()];
}

/** A qué pantalla va lo leído desde el formulario `form`. `null`: a ninguna, no hay nada que rellenar. */
export function destination(result: QuickTextResult, form: 'entry' | 'transfer'): 'stay' | 'entry' | 'transfer' | 'review' | null {
  const [first] = result.drafts;
  if (first === undefined) return null;
  if (result.drafts.length > 1) return 'review';
  const kind = first.kind?.value ?? null;
  const target = kind === null ? form : kind === 'transfer' ? 'transfer' : 'entry';
  return target === form ? 'stay' : target;
}
