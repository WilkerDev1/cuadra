// Texto en español → borradores de movimiento (PLAN-0.2 §4). Determinista, sin red y sin dependencias: reglas y las
// costumbres del propio libro. Ante la duda deja el dato vacío; nunca inventa un monto y nunca guarda nada.
import { normalizeSearch } from '../text';
import type { AppliesTo, Field, FieldOption, FieldValue, Id } from '../types';
import { chooseAmount, scanAmounts, type AmountHit } from './amounts';
import { calmCaps, findParty, lastDigits } from './bank';
import { buildConcept, conceptWords, sentence } from './concept';
import { scanDates, scanMasks, type DateHit } from './dates';
import { pickVerb, scanVerbs, type VerbHit } from './kind';
import { MAX_TEXT } from './limits';
import { isTotalLine, splitEntries, type Entry } from './lines';
import { best, dropCovered, findAccounts, findCategoryWords, findNames, LEVEL_CONFIDENCE, type AccountHit, type NameHit } from './match';
import { extendBack, fold, overlaps, touchesAny } from './text';
import type { Confidence, QuickDraft, QuickKind, QuickMissing, QuickSuggestion, QuickTextContext, QuickTextResult, Span, Understood } from './types';

type Accounts = QuickTextContext['accounts'];
interface Hints {
  date: Understood<string> | null;
  kind: Understood<QuickKind> | null;
}

const said = <T>(value: T, spans: Span[], confidence: Confidence = 'high'): Understood<T> => ({ value, source: 'text', spans, confidence });
const bare = ({ start, end }: Span): Span => ({ start, end });

export function parseQuickText(input: string, ctx: QuickTextContext): QuickTextResult {
  const clean = input.replace(/\r\n?/g, '\n').normalize('NFC');
  const text = clean.slice(0, MAX_TEXT);
  const folded = fold(text);
  const accounts = ctx.accounts.filter((a) => a.archivedAt === null);
  const amountsIn = (s: Span): AmountHit[] => scanAmounts(folded, s, ctx.currency, [...scanMasks(folded, s), ...scanDates(folded, text, s, ctx.today)]);
  const split = splitEntries(folded, (s) => chooseAmount(amountsIn(s)).hit !== null);
  const drafts: QuickDraft[] = [];
  const ignored = [...split.ignored];
  const hints: Hints = { date: null, kind: null };

  for (const e of split.entries) {
    const line = folded.slice(e.start, e.end);
    if (split.entries.length > 1 && isTotalLine(line) && drafts.length > 1) {
      ignored.push({ span: bare(e), reason: 'total' });
      continue;
    }
    const cells = cellsOf(folded, e);
    if (cells !== null) {
      if (isHeaderRow(folded, cells)) ignored.push({ span: bare(e), reason: 'noise' });
      else drafts.push(finish(readCells(text, folded, e, cells, accounts, ctx), hints));
      continue;
    }
    if (split.entries.length > 1 && !e.bank && readHeader(text, folded, e, ctx, hints)) {
      ignored.push({ span: bare(e), reason: 'noise' });
      continue;
    }
    drafts.push(finish(readEntry(text, folded, e, accounts, ctx), hints));
  }
  return { text, drafts, ignored: ignored.sort((a, b) => a.span.start - b.span.start), truncated: split.truncated || clean.length > MAX_TEXT };
}

/** «Ayer:», «Gastos del lunes:»: vale para los renglones que siguen. */
function readHeader(text: string, folded: string, e: Entry, ctx: QuickTextContext, hints: Hints): boolean {
  const line = folded.slice(e.start, e.end);
  const dates = scanDates(folded, text, e, ctx.today).filter((d) => d.date !== null);
  const verbs = scanVerbs(folded, e).hits.filter((v) => v.strength === 2 && (v.kind === 'income' || v.kind === 'expense'));
  if (scanAmounts(folded, e, ctx.currency, [...dates, ...scanMasks(folded, e)]).length > 0) return false;
  const left = buildConcept(text, folded, e, [...dates, ...verbs]);
  if (!line.endsWith(':') && (left !== null || dates.length === 0)) return false;
  hints.date = dates.length === 0 ? hints.date : said(dates[0]!.date!, [bare(dates[0]!)], dates[0]!.confidence);
  const kinds = new Set(verbs.map((v) => v.kind));
  hints.kind = kinds.size === 1 ? said(verbs[0]!.kind as QuickKind, [bare(verbs[0]!)], 'medium') : dates.length > 0 ? hints.kind : null;
  return true;
}

/** Completa con lo que dijo el encabezado y anota lo que falta. */
function finish(d: QuickDraft, hints: Hints): QuickDraft {
  const date = d.date ?? (d.doubts.includes('several_dates') ? null : hints.date);
  const kind = d.kind ?? hints.kind;
  const missing: QuickMissing[] = [];
  if (d.amountMinor === null) missing.push('amount');
  if (kind === null) missing.push('kind');
  if (d.accountId === null) missing.push('account');
  if (kind?.value === 'transfer' && d.toAccountId === null) missing.push('to_account');
  if (kind?.value !== 'transfer' && d.description === null) missing.push('description');
  return { ...d, date, kind, missing };
}

const emptyDraft = (span: Span): QuickDraft => ({
  span: bare(span), kind: null, amountMinor: null, date: null, accountId: null, toAccountId: null, description: null, values: {}, missing: [], doubts: [], amountOptions: [],
});

// ── Una frase ─────────────────────────────────────────────────────────────────────────

/** Conectores que se van con el monto: «por 500», «fueron como 300». */
const AMOUNT_LEAD = /(?:(?<![a-z])(?:por|de|en|a|son|fue|fueron|eran|es|unos|unas|como|total|monto|importe|valor|la cantidad de|un total de)[ :]+)+$/;

function readEntry(text: string, folded: string, e: Entry, accounts: Accounts, ctx: QuickTextContext): QuickDraft {
  const d = emptyDraft(e);
  const line = folded.slice(e.start, e.end);
  const consumed: Span[] = [];

  // Fecha. Dos distintas en la misma frase («del 15/10 al 15/11») no dicen cuándo fue el movimiento.
  const dates = scanDates(folded, text, e, ctx.today);
  const usable = dates.filter((x) => x.date !== null);
  if (new Set(usable.map((x) => x.date)).size === 1) {
    const sure = usable.find((x) => x.confidence === 'high') ?? usable[0]!;
    d.date = said(sure.date!, usable.map(bare), sure.confidence);
    consumed.push(...usable);
  } else if (usable.length > 1) d.doubts.push('several_dates');
  else if (e.stamp !== null) {
    const stamp: DateHit | undefined = scanDates(folded, text, e.stamp, ctx.today)[0];
    if (stamp !== undefined && stamp.date !== null) d.date = said(stamp.date, [bare(stamp)], 'medium');
  }

  // Monto.
  const masks = [...scanMasks(folded, e), ...dates];
  const amounts = scanAmounts(folded, e, ctx.currency, masks);
  const choice = chooseAmount(amounts);
  if (choice.hit !== null) {
    d.amountMinor = said(choice.hit.minor, [bare(choice.hit)], choice.confidence);
    consumed.push(extendBack(folded, choice.hit, AMOUNT_LEAD, e.start));
  } else {
    if (choice.doubt !== null) d.doubts.push(choice.doubt);
    d.amountOptions = choice.options;
  }

  // Tipo y cuentas.
  const { hits: verbs, denied } = scanVerbs(folded, e);
  const verb = pickVerb(verbs);
  /** Verbos que se contradicen o niegan: el tipo no se deduce por otro lado. */
  const unclear = denied || (verbs.length > 0 && verb === null);
  const free = amounts.filter((a) => a.flag !== 'count');
  const found = findAccounts(folded, e, accounts, verbs.filter((v) => v.settles === true)).filter((a) => !touchesAny(a, free));
  const named = e.bank ? accountByDigits(line, accounts) : null;
  const move = resolveMove(verb, found, accounts, folded, e);
  d.kind = move.kind;
  d.accountId = move.from;
  d.toAccountId = move.to;
  if (e.bank && d.kind?.value !== 'transfer' && named !== null) d.accountId = said(named.id, [bare(e)], named.confidence);
  consumed.push(...move.used);
  if (d.kind === null && choice.hit !== null && choice.hit.sign !== 0) d.kind = said(choice.hit.sign < 0 ? 'expense' : 'income', [bare(choice.hit)], 'medium');
  // «gasto luz 500» no necesita la palabra; «Compra de fundas» se lee mejor entera.
  consumed.push(...verbs.filter((v) => v.drop && (v.strength === 3 || verb === null || v.kind === verb.kind)));

  // Campos.
  if (d.kind?.value !== 'transfer') {
    readLabelledFields(text, folded, e, ctx.fields, d, consumed);
    readLists(folded, e, ctx.fields, d, consumed, amounts, found, unclear);
    readReference(text, folded, e, ctx.fields, d, consumed);
  }

  // Concepto.
  const party = e.bank ? findParty(folded, e) : null;
  if (e.bank) {
    const span = party ?? verbs.find((v) => !v.drop) ?? null;
    if (span !== null) d.description = said(sentence(calmCaps(text.slice(span.start, span.end).trim())), [bare(span)], party === null ? 'low' : 'medium');
  } else {
    const all = buildConcept(text, folded, e, consumed);
    if (all !== null) d.description = said(all.value, all.spans, 'high');
    else describeFromContact(d, ctx.fields);
  }
  if (d.kind?.value !== 'transfer' && !(unclear && d.kind === null)) applyHistory(d, ctx);
  return d;
}

/** La cuenta cuyo nombre lleva los últimos dígitos que cita el mensaje. */
function accountByDigits(line: string, accounts: Accounts): { id: Id; confidence: Confidence } | null {
  const digits = lastDigits(line);
  if (digits !== null) {
    const byName = accounts.filter((a) => a.name.includes(digits));
    if (byName.length === 1) return { id: byName[0]!.id, confidence: 'high' };
  }
  // Sin dígitos en el nombre: si solo hay una tarjeta (o un banco), seguramente es esa, pero hay que mirarlo.
  const type = /(?<![a-z])tarjeta(?! de debito)/.test(line) ? 'card' : /(?<![a-z])(?:cuenta|cta)(?![a-z])|debito/.test(line) ? 'bank' : null;
  const of = type === null ? [] : accounts.filter((a) => a.type === type);
  return of.length === 1 ? { id: of[0]!.id, confidence: 'low' } : null;
}

interface Move {
  kind: Understood<QuickKind> | null;
  from: Understood<Id> | null;
  to: Understood<Id> | null;
  used: Span[];
}

const VERB_CONFIDENCE: Record<VerbHit['strength'], Confidence> = { 3: 'high', 2: 'medium', 1: 'low' };

function resolveMove(verb: VerbHit | null, found: readonly AccountHit[], accounts: Accounts, folded: string, e: Span): Move {
  const as = (h: AccountHit) => said(h.id, [bare(h)], LEVEL_CONFIDENCE[h.level]);
  const single = (kind: QuickKind | null, h: AccountHit | null): Move => ({
    kind: kind === null || verb === null ? null : said(kind, [bare(verb)], VERB_CONFIDENCE[verb.strength]),
    from: h === null ? null : as(h),
    to: null,
    used: h === null ? [] : [h.full],
  });
  const transfer = (from: AccountHit | null, to: AccountHit | null, confidence: Confidence, spans: Span[]): Move => ({
    kind: said('transfer', spans, confidence),
    from: from === null ? null : as(from),
    to: to === null ? null : as(to),
    used: [from, to].flatMap((h) => (h === null ? [] : [h.full])),
  });

  // Dos cuentas con su sentido: «de Caja a Banco».
  const to = found.find((h) => h.role === 'to');
  const from = found.find((h) => h.role === 'from' && h.id !== to?.id);
  const verbSpan = verb === null ? [] : [bare(verb)];
  const moving = verb?.kind === 'move' || verb?.kind === 'deposit' || verb?.kind === 'withdraw';
  if (to !== undefined && from !== undefined) {
    const paysCard = verb?.settles === true && accounts.find((a) => a.id === to.id)?.type === 'card';
    if (moving || verb === null || paysCard) return transfer(from, to, moving && verb?.strength === 3 ? 'high' : 'medium', [...verbSpan, bare(from), bare(to)]);
  }
  const distinct = new Set(found.map((h) => h.id));
  // Para un movimiento simple manda lo dicho con «con» o «desde»; si quedan varias cuentas posibles, ninguna.
  const direct = found.filter((h) => h.link === 'con' || h.link === 'desde' || h.link === 'usando');
  const only = distinct.size === 1 ? found[0]! : new Set(direct.map((h) => h.id)).size === 1 ? direct[0]! : null;

  if (verb?.settles === true && to !== undefined && accounts.find((a) => a.id === to.id)?.type === 'card') {
    const other = found.find((h) => h.id !== to.id) ?? null;
    return transfer(other, to, 'medium', [...verbSpan, bare(to)]);
  }
  // «pagué 5,000 de la tarjeta con Banco».
  const owed = found.find((h) => h.link === 'de' && accounts.find((a) => a.id === h.id)?.type === 'card');
  if (verb?.settles === true && owed !== undefined) {
    const payer = direct.find((h) => h.id !== owed.id);
    if (payer !== undefined) return transfer(payer, owed, 'medium', [...verbSpan, bare(owed)]);
  }
  if (verb === null) return single(null, only);
  if (verb.kind === 'income' || verb.kind === 'expense') return single(verb.kind, only);

  const plain = found.find((h) => h.role === 'plain');
  if (verb.kind === 'deposit') {
    const dest = to ?? plain ?? null;
    if (dest !== null && verb.strength === 3) return transfer(found.find((h) => h.id !== dest.id) ?? null, dest, 'medium', [...verbSpan, bare(dest)]);
    return single(null, only);
  }
  if (verb.kind === 'withdraw') {
    // Sacar efectivo del banco no es un gasto: pasa a la caja, si está claro cuál es.
    const source = from ?? plain ?? null;
    const sourceType = accounts.find((a) => a.id === source?.id)?.type;
    const cash = accounts.filter((a) => a.type === 'cash' || a.type === 'wallet');
    if (sourceType === 'cash' || sourceType === 'wallet' || cash.length === 0) return single('expense', only);
    const base = transfer(source, null, 'medium', verbSpan);
    return cash.length === 1 ? { ...base, to: { value: cash[0]!.id, source: 'text', spans: verbSpan, confidence: 'low' } } : base;
  }
  // «pasé 500 a Juan»: el destino no es una cuenta del libro, es una salida.
  if (to !== undefined && verb.strength === 3) return transfer(null, to, 'medium', [...verbSpan, bare(to)]);
  const toSomeone = /(?<![a-z])(?:a|al|para) (?!l[ao]s? \d)[a-z]/.test(folded.slice(verb.end, e.end));
  return verb.strength === 3 && toSomeone ? single('expense', only) : single(null, only);
}

// ── Campos ────────────────────────────────────────────────────────────────────────────

const usableOptions = (f: Field, kind: QuickKind | undefined): FieldOption[] =>
  f.options.filter((o) => o.active && o.mergedIntoId === null && fits(o.appliesTo, kind));
const fits = (a: AppliesTo, kind: QuickKind | undefined): boolean => a === 'both' || kind === undefined || kind === 'transfer' || (a === 'in') === (kind === 'income');
const fieldsFor = (fields: readonly Field[], kind: QuickKind | undefined): Field[] => fields.filter((f) => f.active && fits(f.appliesTo, kind));

/** «Categoría: Agua», «Cliente: Ana»: el nombre del campo y dos puntos. */
function readLabelledFields(text: string, folded: string, e: Span, fields: readonly Field[], d: QuickDraft, consumed: Span[]): void {
  for (const f of fieldsFor(fields, d.kind?.value)) {
    if (f.type !== 'list' && f.type !== 'text') continue;
    const names = [fold(f.label.normalize('NFC')), ...(f.role === 'category' ? ['categoria'] : [])].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const m = new RegExp(`(?<![a-z])(?:${names.join('|')}) ?: ?([^,;|\\n]+)`).exec(folded.slice(e.start, e.end));
    if (m === null) continue;
    const whole = { start: e.start + m.index, end: e.start + m.index + m[0].length };
    const at = { start: whole.end - m[1]!.length, end: whole.end };
    if (f.type === 'text') d.values[f.id] = said({ type: 'text', value: text.slice(at.start, at.end).trim() }, [at]);
    else {
      const hit = best(dropCovered(findNames(folded, at, usableOptions(f, d.kind?.value))));
      if (hit === null) continue;
      d.values[f.id] = said({ type: 'list', optionId: hit.id }, [bare(hit)], LEVEL_CONFIDENCE[hit.level]);
    }
    consumed.push(whole);
  }
}

const METHOD_LEAD = /(?:(?<![a-z])(?:en|con|por|mediante|via|a|la|el|un|una) )+$/;
const PERSON_LEAD = /(?<![a-z])(?:a|al|de|del|con|para|por) (?:(?:la|el) )?$/;

function readLists(folded: string, e: Span, fields: readonly Field[], d: QuickDraft, consumed: Span[], amounts: readonly AmountHit[], accounts: readonly AccountHit[], unclear = false): void {
  const busy = [...amounts.filter((a) => a.flag === null), ...(d.date?.spans ?? [])];
  for (const f of fieldsFor(fields, d.kind?.value)) {
    if (f.type !== 'list' || d.values[f.id] !== undefined) continue;
    const options = usableOptions(f, d.kind?.value);
    let hits: NameHit[] = findNames(folded, e, options).filter((h) => !touchesAny(h, busy));
    if (f.role === 'category') hits = [...hits, ...findCategoryWords(folded, e, options)].filter((h) => !accounts.some((a) => overlaps(a, h) && a.level >= h.level));
    if (f.role === 'contact') hits = hits.filter((h) => h.level > 1);
    const hit = best(dropCovered(hits));
    if (hit === null) continue;
    d.values[f.id] = said<FieldValue>({ type: 'list', optionId: hit.id }, [bare(hit)], LEVEL_CONFIDENCE[hit.level]);
    if (f.role === 'category' && d.kind === null && !unclear) {
      const applies = options.find((o) => o.id === hit.id)!.appliesTo;
      if (applies !== 'both') d.kind = said(applies === 'in' ? 'income' : 'expense', [bare(hit)], 'medium');
    }
    // «en efectivo» y «a Distribuidora Sol» ya están en su campo: en el concepto sobran.
    const lead = f.role === 'payment_method' ? METHOD_LEAD : f.role === 'contact' ? PERSON_LEAD : null;
    if (lead === null) continue;
    const full = extendBack(folded, hit, lead, e.start);
    if (full.start < hit.start && (hit.level === 3 || f.role === 'payment_method')) consumed.push(full);
  }
}

/** Número de factura o comprobante, si el espacio tiene ese campo. */
function readReference(text: string, folded: string, e: Span, fields: readonly Field[], d: QuickDraft, consumed: Span[]): void {
  const f = fieldsFor(fields, d.kind?.value).find((x) => x.role === 'reference' && x.type === 'text');
  if (f === undefined || d.values[f.id] !== undefined) return;
  const m = /(?<![a-z])(?:ncf|comprobante|factura|fact|recibo|ref|referencia)\.?(?: (?:no|num|nro)\.?| n[°º])?[ :#]*([a-z]{0,3}-?\d[\da-z-]{2,})(?![\d.,]*\d)/.exec(folded.slice(e.start, e.end));
  if (m === null) return;
  const end = e.start + m.index + m[0].length;
  const at = { start: end - m[1]!.length, end };
  if (d.amountMinor?.spans.some((s) => overlaps(s, at)) === true) return;
  d.values[f.id] = said({ type: 'text', value: text.slice(at.start, at.end).toUpperCase() }, [at], 'medium');
  consumed.push({ start: e.start + m.index, end });
}

/** «me pagó Ana 500»: sin más concepto, el nombre de la persona. */
function describeFromContact(d: QuickDraft, fields: readonly Field[]): void {
  const f = fields.find((x) => x.role === 'contact' && d.values[x.id]?.source === 'text');
  const v = f === undefined ? undefined : d.values[f.id];
  if (f === undefined || v === undefined || v.value.type !== 'list') return;
  const id = v.value.optionId;
  const label = f.options.find((o) => o.id === id)?.label;
  if (label !== undefined) d.description = said(label, v.spans, 'medium');
}

// ── Costumbres del libro ──────────────────────────────────────────────────────────────

function applyHistory(d: QuickDraft, ctx: QuickTextContext): void {
  if (d.description === null) return;
  const kind = d.kind?.value;
  const pool = ctx.suggestions.filter((s) => kind === undefined || s.kind === kind);
  const key = normalizeSearch(d.description.value);
  const same = pool.filter((s) => normalizeSearch(s.description) === key).sort((a, b) => b.uses - a.uses);
  let past: QuickSuggestion | undefined = same[0];
  const exact = past !== undefined;
  // El mismo concepto usado como entrada y como salida no decide el tipo.
  if (exact && kind === undefined && same.some((s) => s.kind !== past!.kind)) return;
  if (past === undefined) {
    const words = conceptWords(d.description.value);
    if (words.length === 0) return;
    const alike = pool.filter((s) => {
      const theirs = conceptWords(s.description);
      return theirs.length > 0 && words.every((w) => theirs.includes(w));
    });
    // Parecidos que no coinciden en el tipo no enseñan nada.
    if (new Set(alike.map((s) => s.kind)).size > 1) return;
    past = alike.sort((a, b) => b.uses - a.uses)[0];
  }
  if (past === undefined) return;
  const from = <T>(value: T): Understood<T> => ({ value, source: 'history', spans: d.description!.spans, confidence: exact ? 'medium' : 'low' });
  if (d.kind === null) d.kind = from<QuickKind>(past.kind);
  if (exact && d.accountId === null && ctx.accounts.some((a) => a.id === past!.accountId && a.archivedAt === null)) d.accountId = from(past.accountId);
  for (const f of fieldsFor(ctx.fields, d.kind.value)) {
    const v = past.lastValues[f.id];
    if (f.type !== 'list' || v?.type !== 'list' || (!exact && f.role !== 'category')) continue;
    if (!usableOptions(f, d.kind.value).some((o) => o.id === v.optionId)) continue;
    const now = d.values[f.id];
    // Lo escrito con el nombre entero manda; una deducción cede ante lo que ya se hizo con ese mismo concepto.
    if (now === undefined || (exact && f.role === 'category' && now.confidence !== 'high')) d.values[f.id] = from<FieldValue>(v);
  }
}

// ── Renglones en columnas: «15/11/2026 | salida | 1500 | Luz | Banco» ─────────────────

function cellsOf(folded: string, e: Entry): Span[] | null {
  const line = folded.slice(e.start, e.end);
  if (e.bank && !line.includes('|')) return null;
  const sep = (line.match(/\|/g)?.length ?? 0) >= 2 ? '|' : line.split(';').length >= 4 ? ';' : null;
  if (sep === null) return null;
  const out: Span[] = [];
  let at = e.start;
  for (const part of line.split(sep)) {
    const lead = part.length - part.trimStart().length;
    const size = part.trim().length;
    if (size > 0) out.push({ start: at + lead, end: at + lead + size });
    at += part.length + 1;
  }
  return out.length >= 2 ? out : null;
}

const HEADER_WORDS = /^(?:fecha|dia|tipo|monto|importe|valor|concepto|descripcion|detalle|cuenta|categoria|notas?|moneda|n[°º]?|#)$/;
function isHeaderRow(folded: string, cells: readonly Span[]): boolean {
  const words = cells.map((c) => folded.slice(c.start, c.end));
  return words.every((w) => /^[-: ]+$/.test(w)) || words.filter((w) => HEADER_WORDS.test(w)).length >= 2;
}

const KIND_CELL: Record<string, QuickKind> = {
  entrada: 'income', ingreso: 'income', venta: 'income', cobro: 'income', salida: 'expense', gasto: 'expense', egreso: 'expense', compra: 'expense', pago: 'expense', transferencia: 'transfer', traspaso: 'transfer',
};

function readCells(text: string, folded: string, e: Entry, cells: readonly Span[], accounts: Accounts, ctx: QuickTextContext): QuickDraft {
  const d = emptyDraft(e);
  const left: Span[] = [];
  const whole = (hit: Span | undefined, c: Span) => hit !== undefined && hit.start <= c.start && hit.end >= c.end;
  const amounts: AmountHit[] = [];
  const names: Span[] = [];
  for (const c of cells) {
    const word = folded.slice(c.start, c.end);
    if (/^[-–—?]+$|^(?:n\/a|null|ninguna?|vacio)$/.test(word)) continue;
    const kind = KIND_CELL[word.replace(/s$/, '')];
    if (kind !== undefined && d.kind === null) {
      d.kind = said(kind, [c]);
      continue;
    }
    const date = scanDates(folded, text, c, ctx.today)[0];
    if (date !== undefined && date.date !== null && whole(date, c)) {
      if (d.date === null) d.date = said(date.date, [c], date.confidence);
      continue;
    }
    const amount = scanAmounts(folded, c, ctx.currency, [])[0];
    if (amount !== undefined && whole(amount, c)) {
      amounts.push({ ...amount, flag: amount.flag === 'foreign' ? 'foreign' : null });
      continue;
    }
    names.push(c);
  }
  const choice = chooseAmount(amounts);
  if (choice.hit !== null) {
    d.amountMinor = said(choice.hit.minor, [bare(choice.hit)], choice.confidence);
    if (d.kind === null && choice.hit.sign !== 0) d.kind = said(choice.hit.sign < 0 ? 'expense' : 'income', [bare(choice.hit)], 'medium');
  } else {
    if (choice.doubt !== null) d.doubts.push(choice.doubt);
    d.amountOptions = choice.options;
  }
  const list = accounts.map((a) => ({ id: a.id, label: a.name }));
  const nameOf = (c: Span) => best(dropCovered(findNames(folded, c, list).filter((h) => h.level !== 2)));
  for (const [i, c] of names.entries()) {
    // «Caja > Banco» en una sola celda.
    const arrow = /^(.+?) *(?:->|→|>|=>) *(.+)$/.exec(folded.slice(c.start, c.end));
    if (arrow !== null) {
      const a = nameOf({ start: c.start, end: c.start + arrow[1]!.length });
      const b = nameOf({ start: c.end - arrow[2]!.length, end: c.end });
      if (a !== null && b !== null && a.id !== b.id) {
        d.kind = said('transfer', d.kind?.spans ?? [c]);
        d.accountId = said(a.id, [bare(a)], LEVEL_CONFIDENCE[a.level]);
        d.toAccountId = said(b.id, [bare(b)], LEVEL_CONFIDENCE[b.level]);
        continue;
      }
    }
    // La primera celda de texto es el concepto aunque se llame como una cuenta; después, las celdas enteras.
    const hit = i === 0 && names.length > 1 && d.kind?.value !== 'transfer' ? null : nameOf(c);
    if (hit !== null && whole(hit, c) && names.length > 1) {
      if (d.accountId === null) d.accountId = said(hit.id, [c], LEVEL_CONFIDENCE[hit.level]);
      else if (d.kind?.value === 'transfer' && d.toAccountId === null && d.accountId.value !== hit.id) d.toAccountId = said(hit.id, [c], LEVEL_CONFIDENCE[hit.level]);
      continue;
    }
    left.push(c);
  }
  const concept = left[0];
  if (concept !== undefined) d.description = said(sentence(text.slice(concept.start, concept.end)), [concept]);
  if (d.kind?.value !== 'transfer') {
    const extra = left.slice(1);
    for (const c of extra) readLabelledFields(text, folded, c, ctx.fields, d, []);
    for (const f of fieldsFor(ctx.fields, d.kind?.value)) {
      if (f.type !== 'list' || d.values[f.id] !== undefined) continue;
      const options = usableOptions(f, d.kind?.value);
      const hit = extra.map((c) => best(findNames(folded, c, options).filter((h) => whole(h, c)))).find((h) => h !== null);
      if (hit !== null && hit !== undefined) d.values[f.id] = said<FieldValue>({ type: 'list', optionId: hit.id }, [bare(hit)], LEVEL_CONFIDENCE[hit.level]);
    }
    if (concept !== undefined) readLists(folded, concept, ctx.fields.filter((f) => f.role === 'category'), d, [], [], []);
    applyHistory(d, ctx);
  }
  return d;
}

