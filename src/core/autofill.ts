// Quién rellena solo (una sola regla para el formulario, el texto, el texto compartido, importar y conciliar). Puro, sin
// SQL: el contexto lo da `transactions.fillContext`, y se puede llamar en cada tecla.
//
// Manda, en este orden:
//   1. lo dicho: lo que la persona escribió o eligió, o lo que trae el archivo;
//   2. lo esperado: el fijo o la deuda con que encaja (matchExpected);
//   3. la costumbre exacta: lo último que se hizo con ese mismo concepto, o con esa misma línea del banco, cifra por cifra;
//   4. lo que el texto nombra: una persona, un método o una categoría del libro;
//   5. la costumbre del contacto: la categoría que casi siempre lleva;
//   6. un concepto parecido, o el mismo con otras cifras: solo el tipo y la categoría, con poca seguridad;
//   7. los impuestos de siempre para esa categoría y esa persona (core/tax-defaults.ts).
// Un nombre completo de persona o de método pesa más que la costumbre: está escrito.
// Nunca rellena monto ni fecha, ni una persona, un método o una cuenta porque el concepto se parezca: «Cheque 1203» y
// «Cheque 1204» no dicen que se le pague al mismo. La costumbre no se guarda en ninguna parte:
// es lo último que se hizo, y corregir o fusionar una categoría la corrige sola.
import { conceptWords } from './quicktext/concept';
import { best, dropCovered, isGeneric, LEVEL_CONFIDENCE, namesOf, type NameHit } from './quicktext/match';
import { fold } from './quicktext/text';
import type { Confidence } from './quicktext/types';
import { matchSchedules, type PendingDate } from './schedule-match';
import { sharedWords, wordsOf } from './statements/match';
import { usualTaxes, type TaxDefaults, type TaxHint } from './tax-defaults';
import { normalizeSearch } from './text';
import type { AgendaItem, AppliesTo, DebtSummary, Field, FieldOption, FieldValue, FieldValues, Id, IsoDate, Minor, ScheduleKind } from './types';

/** Un movimiento a medio escribir. null: aún no se sabe. */
export interface PartialDraft {
  kind: ScheduleKind | null;
  /** En transferencias, de dónde sale. */
  accountId: Id | null;
  toAccountId?: Id | null;
  amountMinor: Minor | null;
  date: IsoDate | null;
  description: string | null;
  values: FieldValues;
  /** Campos de `values` que se dedujeron en vez de decirse con su nombre. Ceden ante la costumbre. */
  guessed?: ReadonlySet<Id>;
}

/** Lo último que se hizo con un concepto. */
export interface Habit {
  description: string;
  uses: number;
  kind: 'income' | 'expense';
  accountId: Id;
  lastValues: FieldValues;
  /** Cuándo fue la última vez: a igual concepto manda lo más reciente. */
  last?: string;
  /** `description` es el texto del banco, y en el libro se anotó con este otro. */
  named?: string;
}
export interface FillContext {
  /** Los conceptos más usados y las líneas del banco ya anotadas. */
  habits: readonly Habit[];
  fields: readonly Field[];
  accounts: ReadonlyArray<{ id: Id; archivedAt: string | null }>;
  /** Sin él no se proponen impuestos. */
  taxes?: TaxDefaults;
  /** De `matchExpected`: lo que la persona aceptó, o lo que se le va a proponer. */
  expected?: ExpectedMatch | null;
}

/**
 * De dónde salió, para decirlo en una frase. `last_time`: el mismo concepto. `name`: el texto lo nombra. `person`: lo que
 * suele llevar esa persona. `alike`: un concepto parecido. `usual_tax`: los impuestos de siempre.
 */
export type FillWhy = 'said' | 'expected' | 'last_time' | 'name' | 'person' | 'alike' | 'usual_tax';
export interface Filled<T> {
  value: T;
  source: 'said' | 'expected' | 'habit' | 'name' | 'default';
  confidence: Confidence;
  why: FillWhy;
}
export interface FillResult {
  kind: Filled<ScheduleKind> | null;
  accountId: Filled<Id> | null;
  /** Lo dicho y lo rellenado: `source` los distingue. */
  values: Record<Id, Filled<FieldValue>>;
  taxIds: Filled<Id[]> | null;
  /** Cómo se llama en el libro lo que se hizo con este texto. null: aún no tiene nombre propio. */
  concept: string | null;
  /** Cuándo se hizo lo mismo por última vez. null: no se ha hecho. */
  last: string | null;
}

// ── Qué vale para cada tipo ──────────────────────────────────────────────────────────

const fits = (a: AppliesTo, kind: ScheduleKind | null | undefined): boolean => a === 'both' || kind == null || kind === 'transfer' || (a === 'in') === (kind === 'income');
/** Campos activos que se piden en un movimiento de ese tipo. */
export const fieldsFor = (fields: readonly Field[], kind: ScheduleKind | null | undefined): Field[] => fields.filter((f) => f.active && fits(f.appliesTo, kind));
/** Opciones que hoy se pueden elegir en un movimiento de ese tipo. */
export const usableOptions = (f: Field, kind: ScheduleKind | null | undefined): FieldOption[] =>
  f.options.filter((o) => o.active && o.mergedIntoId === null && fits(o.appliesTo, kind));

/** El valor tal como se puede poner hoy: una opción fusionada vale por la que quedó. null si no sirve. */
function usable(f: Field, value: FieldValue, kind: ScheduleKind | null): FieldValue | null {
  if (value.type !== f.type) return null;
  if (value.type !== 'list') return value;
  const id = f.options.find((o) => o.id === value.optionId)?.mergedIntoId ?? value.optionId;
  return usableOptions(f, kind).some((o) => o.id === id) ? { type: 'list', optionId: id } : null;
}

// ── Costumbres ───────────────────────────────────────────────────────────────────────

interface Known {
  habit: Habit;
  words: string[];
}
interface HabitIndex {
  byText: Map<string, Habit[]>;
  byKey: Map<string, Habit[]>;
  /** Cada palabra, con los conceptos que la llevan, y con los que empiezan por ella. */
  byWord: Map<string, Known[]>;
  byFirst: Map<string, Known[]>;
  /** Lo que se hizo con cada opción. */
  byOption: Map<Id, Habit[]>;
}
/** Importar pregunta por miles de filas con las mismas costumbres: se preparan una vez. */
const indexes = new WeakMap<readonly Habit[], HabitIndex>();

/** Las palabras que comparan dos conceptos. El número de la factura o del terminal no cuenta. */
const plainWords = (text: string): string[] => conceptWords(text).filter((w) => !/\d/.test(w));

/** El mismo concepto, cifras incluidas: ni mayúsculas, ni tildes, ni signos. Sin letras ni cifras, tal cual. */
const textKey = (text: string): string => normalizeSearch(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || normalizeSearch(text);

/** «COMPRA EL SOL 4532» y «Compra El Sol 8871» son el mismo concepto: ni tildes, ni signos, ni las palabras con cifras. */
export const conceptKey = (text: string): string =>
  normalizeSearch(text).split(/[^a-z0-9]+/).filter((w) => w !== '' && !/\d/.test(w)).join(' ');

function indexOf(habits: readonly Habit[]): HabitIndex {
  let index = indexes.get(habits);
  if (index === undefined) {
    const made: HabitIndex = { byText: new Map(), byKey: new Map(), byWord: new Map(), byFirst: new Map(), byOption: new Map() };
    const { byText, byKey, byWord, byFirst, byOption } = (index = made);
    const add = <T>(map: Map<string, T[]>, key: string, value: T) => {
      const list = map.get(key);
      if (list === undefined) map.set(key, [value]);
      else list.push(value);
    };
    for (const habit of [...habits].sort((a, b) => (b.last ?? '').localeCompare(a.last ?? '') || b.uses - a.uses)) {
      add(byText, textKey(habit.description), habit);
      add(byKey, conceptKey(habit.description), habit);
      const words = [...new Set(plainWords(habit.description))];
      for (const w of words) add(byWord, w, { habit, words });
      if (words.length > 0) add(byFirst, words[0]!, { habit, words });
      for (const v of Object.values(habit.lastValues)) if (v.type === 'list') add(byOption, v.optionId, habit);
    }
    // Entre parecidos manda el más usado, no el último.
    for (const index of [byWord, byFirst]) for (const list of index.values()) list.sort((a, b) => b.habit.uses - a.habit.uses);
    indexes.set(habits, index);
  }
  return index;
}

interface Past {
  habit: Habit;
  /** `number`: el mismo, con otras cifras. `alike`: uno que lo contiene, o que está entero dentro del texto. */
  how: 'exact' | 'number' | 'alike';
}

/** Lo que se hizo antes con ese concepto, o con uno parecido. Si se usó de las dos formas, no enseña nada. */
function pastOf(draft: PartialDraft, kind: 'income' | 'expense' | null, habits: readonly Habit[]): Past | null {
  if (draft.description === null) return null;
  const { byText, byKey, byWord, byFirst } = indexOf(habits);
  const ofKind = (h: Habit) => kind === null || h.kind === kind;
  const pick = (list: readonly Habit[], how: Past['how']): Past | null => (list.some((h) => h.kind !== list[0]!.kind) ? null : { habit: list[0]!, how });
  const same = (byText.get(textKey(draft.description)) ?? []).filter(ofKind);
  if (same.length > 0) return pick(same, 'exact');
  const own = [...new Set(plainWords(draft.description))];
  if (own.length === 0) return null;
  const key = (byKey.get(conceptKey(draft.description)) ?? []).filter(ofKind);
  if (key.length > 0) return pick(key, 'number');
  const rarest = own.map((w) => byWord.get(w) ?? []).reduce((a, b) => (b.length < a.length ? b : a));
  const larger = rarest.filter((k) => ofKind(k.habit) && own.every((x) => k.words.includes(x)));
  if (larger.length > 0) return pick(larger.map((k) => k.habit), 'alike');
  // Un concepto del libro entero dentro del texto: gana el que más dice.
  const inside = own.flatMap((w) => (byFirst.get(w) ?? []).filter((k) => ofKind(k.habit) && k.words.every((x) => own.includes(x)) && !k.words.every(isGeneric)));
  const most = Math.max(0, ...inside.map((k) => k.words.length));
  return most === 0 ? null : pick(inside.filter((k) => k.words.length === most).map((k) => k.habit), 'alike');
}

/** Las opciones de cada campo y tipo, siempre la misma lista: quien busca nombres la prepara una sola vez. */
const optionLists = new WeakMap<Field, Map<ScheduleKind | null, FieldOption[]>>();
function optionsOf(f: Field, kind: ScheduleKind | null): FieldOption[] {
  let lists = optionLists.get(f);
  if (lists === undefined) optionLists.set(f, (lists = new Map()));
  let list = lists.get(kind);
  if (list === undefined) lists.set(kind, (list = usableOptions(f, kind)));
  return list;
}

/** Lo que el texto nombra de un campo. */
function namedIn(f: Field, kind: ScheduleKind | null, text: string): { value: FieldValue; level: NameHit['level'] } | null {
  const folded = fold(text.normalize('NFC'));
  const hit = best(dropCovered(namesOf(f, optionsOf(f, kind), folded, { start: 0, end: folded.length })));
  return hit === null ? null : { value: { type: 'list', optionId: hit.id }, level: hit.level };
}

/** La categoría que lleva más de la mitad de lo hecho con ese contacto. */
function usualCategory(contactId: Id, category: Field, kind: 'income' | 'expense', habits: readonly Habit[]): FieldValue | null {
  const uses = new Map<Id, number>();
  let total = 0;
  for (const h of indexOf(habits).byOption.get(contactId) ?? []) {
    if (h.kind !== kind) continue;
    total += h.uses;
    const value = h.lastValues[category.id];
    const now = value === undefined ? null : usable(category, value, kind);
    if (now?.type === 'list') uses.set(now.optionId, (uses.get(now.optionId) ?? 0) + h.uses);
  }
  for (const [optionId, n] of uses) if (n * 2 > total) return { type: 'list', optionId };
  return null;
}

// ── Impuestos ────────────────────────────────────────────────────────────────────────

/** Lo que se pregunta de impuestos sobre un movimiento tal como está puesto: su categoría, su persona y su comprobante. */
export function taxHintOf(fields: readonly Field[], kind: 'income' | 'expense', date: IsoDate | null, values: FieldValues): TaxHint {
  const here = fieldsFor(fields, kind);
  const picked = (role: Field['role']) => {
    const id = here.find((f) => f.role === role && f.type === 'list')?.id;
    const v = id === undefined ? undefined : values[id];
    return v?.type === 'list' ? v.optionId : null;
  };
  const reference = here.find((f) => f.role === 'reference')?.id;
  const voucher = reference === undefined ? undefined : values[reference];
  return { direction: kind === 'income' ? 'in' : 'out', date, categoryOptionId: picked('category'), contactId: picked('contact'), voucher: voucher?.type === 'text' ? voucher.value : null };
}

/**
 * Los impuestos de siempre de ese movimiento. Lo mismo para quien lo anota a mano, en lote o trayendo un archivo: nadie
 * los calcula sobre un dato que no se ve.
 */
export const taxesOf = ({ fields, taxes }: Pick<FillContext, 'fields' | 'taxes'>, kind: 'income' | 'expense', date: IsoDate | null, values: FieldValues): Id[] =>
  taxes === undefined ? [] : usualTaxes(taxes, taxHintOf(fields, kind, date, values));

// ── Rellenar ─────────────────────────────────────────────────────────────────────────

export function autofill(draft: PartialDraft, ctx: FillContext): FillResult {
  const said = <T>(value: T): Filled<T> => ({ value, source: 'said', confidence: 'high', why: 'said' });
  const out: FillResult = {
    kind: draft.kind === null ? null : said(draft.kind), accountId: draft.accountId === null ? null : said(draft.accountId), values: {}, taxIds: null, concept: null, last: null,
  };
  for (const [id, value] of Object.entries(draft.values)) out.values[id] = { ...said(value), confidence: draft.guessed?.has(id) === true ? 'low' : 'high' };

  const isOpen = (id: Id): boolean => ctx.accounts.some((a) => a.id === id && a.archivedAt === null);
  const put = (f: Field, value: FieldValue | undefined, from: Pick<Filled<unknown>, 'source' | 'confidence' | 'why'>, overGuess = false) => {
    const now = out.values[f.id];
    const free = now === undefined || (overGuess && now.source === 'said' && now.confidence !== 'high');
    const v = value === undefined || !free ? null : usable(f, value, out.kind?.value ?? null);
    if (v !== null) out.values[f.id] = { value: v, ...from };
  };

  // Lo esperado.
  const EXPECTED = { source: 'expected', confidence: 'high', why: 'expected' } as const;
  const exp = ctx.expected ?? null;
  if (exp !== null) {
    out.kind ??= { value: exp.kind, ...EXPECTED };
    if (exp.as === 'schedule' && isOpen(exp.accountId)) out.accountId ??= { value: exp.accountId, ...EXPECTED };
    for (const f of fieldsFor(ctx.fields, out.kind.value)) {
      if (exp.as === 'schedule') put(f, exp.values[f.id], EXPECTED, true);
      else if (f.role === 'contact' && exp.contactId !== null) put(f, { type: 'list', optionId: exp.contactId }, EXPECTED);
    }
  }
  const kind = out.kind?.value ?? null;
  if (kind === 'transfer') return out;

  const past = pastOf(draft, kind, ctx.habits);
  if (past !== null) {
    const exact = past.how === 'exact';
    out.kind ??= { value: past.habit.kind, source: 'habit', confidence: exact ? 'medium' : 'low', why: exact ? 'last_time' : 'alike' };
    const { named, description } = past.habit;
    if (past.how !== 'alike') out.last = past.habit.last ?? null;
    out.concept = named ?? (/\d/.test(description) ? null : description);
  }
  const lists = () => fieldsFor(ctx.fields, out.kind?.value).filter((f) => f.type === 'list');
  // Lo que el texto nombra. Una categoría que solo sirve de entrada, o de salida, dice también el tipo.
  const names = draft.description === null ? [] : lists().flatMap((f) => {
    const hit = namedIn(f, out.kind?.value ?? null, draft.description!);
    return hit === null ? [] : [{ f, ...hit }];
  });
  const putNames = (which: (n: (typeof names)[number]) => boolean, overGuess = false) => {
    for (const { f, value, level } of names.filter(which)) put(f, value, { source: 'name', confidence: level === 1 ? 'low' : f.role === 'category' ? 'medium' : LEVEL_CONFIDENCE[level], why: 'name' }, overGuess);
  };
  const named = names.find((n) => n.f.role === 'category');
  if (out.kind === null && named?.value.type === 'list') {
    const { optionId } = named.value;
    const applies = named.f.options.find((o) => o.id === optionId)!.appliesTo;
    if (applies !== 'both') out.kind = { value: applies === 'in' ? 'income' : 'expense', source: 'name', confidence: 'medium', why: 'name' };
  }

  // El nombre completo, la costumbre del concepto, lo demás que nombra, la costumbre de la persona y, al final, lo parecido.
  putNames((n) => n.level === 3 && n.f.role !== 'category', true);
  const known = (out.kind?.value ?? null) as 'income' | 'expense' | null;
  const fields = lists();
  const category = fields.find((f) => f.role === 'category');
  if (past?.how === 'exact') {
    const LAST = { source: 'habit', confidence: 'medium', why: 'last_time' } as const;
    if (isOpen(past.habit.accountId)) out.accountId ??= { value: past.habit.accountId, ...LAST };
    for (const f of fields) put(f, past.habit.lastValues[f.id], LAST, true);
  }
  putNames(() => true);
  const contact = fields.find((f) => f.role === 'contact');
  const who = contact === undefined ? undefined : out.values[contact.id]?.value;
  if (category !== undefined && known !== null) {
    if (contact !== undefined && who?.type === 'list') {
      put(category, usualCategory(who.optionId, category, known, ctx.habits) ?? undefined, { source: 'habit', confidence: 'medium', why: 'person' });
    }
    if (past !== null) put(category, past.habit.lastValues[category.id], { source: 'habit', confidence: 'low', why: 'alike' });
  }
  if (known !== null) {
    const taxIds = taxesOf(ctx, known, draft.date, Object.fromEntries(Object.entries(out.values).map(([id, v]) => [id, v.value])));
    const chosen = category === undefined ? undefined : out.values[category.id];
    if (taxIds.length > 0) out.taxIds = { value: taxIds, source: 'default', confidence: chosen?.confidence === 'low' ? 'low' : 'medium', why: 'usual_tax' };
  }
  return out;
}

// ── Lo esperado ──────────────────────────────────────────────────────────────────────

interface Match {
  kind: ScheduleKind;
  /** Comparten una palabra que distingue, o la persona ya está elegida. */
  sameName: boolean;
  sameAmount: boolean;
  days: number;
  /** Nada más encaja igual de bien: se puede ofrecer sin preguntar cuál. */
  clear: boolean;
}
export type ExpectedMatch =
  /** La fecha pendiente de un fijo. Se acepta con `schedules.post` (aún sin guardar) o `schedules.link` (ya guardado). */
  | (Match & { as: 'schedule'; scheduleId: Id; dueDate: IsoDate; description: string; expectedMinor: Minor; accountId: Id; toAccountId: Id | null; values: FieldValues })
  /** Una deuda abierta, con o sin facturas dentro. Se acepta con `debts.addPayment`. */
  | (Match & { as: 'debt'; debtId: Id; name: string; balanceMinor: Minor; contactId: Id | null; dueDate: IsoDate | null });

type Expected = AgendaItem & { values?: FieldValues };

/**
 * Con qué de lo pendiente encaja un movimiento: primero fijos y después deudas, lo más probable delante. Hace falta el
 * monto. Solo propone: enlazar es de la persona. Una factura por cobrar llega por su deuda.
 */
export function matchExpected(draft: PartialDraft, agenda: readonly Expected[], debts: ReadonlyArray<DebtSummary & { contactName?: string | null | undefined }>): ExpectedMatch[] {
  const { kind, amountMinor, date, accountId, toAccountId = null, description } = draft;
  if (amountMinor === null || amountMinor <= 0) return [];
  const out: ExpectedMatch[] = [];
  if (kind !== null && date !== null) {
    const pending = agenda.filter((it): it is Expected & PendingDate & { accountId: Id } => it.source === 'schedule' && it.scheduleId !== null && it.accountId !== null);
    for (const m of matchSchedules({ kind, accountId, toAccountId, amountMinor, date, description: description ?? '' }, pending)) {
      const { item, ...how } = m;
      out.push({
        as: 'schedule', ...how, kind: item.kind, scheduleId: item.scheduleId, dueDate: item.dueDate, description: item.description, expectedMinor: item.amountMinor,
        accountId: item.accountId, toAccountId: item.toAccountId, values: item.values ?? {},
      });
    }
  }
  if (kind === 'transfer') return out;

  const scheduled = out.length > 0;
  const chosen = new Set(Object.values(draft.values).flatMap((v) => (v.type === 'list' ? [v.optionId] : [])));
  const viaSchedule = new Set(agenda.filter((it) => out.some((m) => m.as === 'schedule' && m.scheduleId === it.scheduleId)).map((it) => it.debtId));
  const open = debts.filter((d) => d.settledAt === null && !viaSchedule.has(d.id)).map((d) => ({
    d, names: [d.name, d.contactName ?? ''], sign: d.side === 'owe' ? (-1 as const) : (1 as const), balanceMinor: d.balanceMinor, contactId: d.contactId,
  }));
  const sign = kind === null ? null : kind === 'income' ? 1 : -1;
  for (const { debt: { d }, sameAmount, clear } of debtsPaidBy({ sign, amountMinor, description: description ?? '', chosen }, open)) {
    out.push({
      as: 'debt', kind: d.side === 'owe' ? 'expense' : 'income', sameName: true, sameAmount, days: 0, clear: clear && !scheduled,
      debtId: d.id, name: d.name, balanceMinor: d.balanceMinor, contactId: d.contactId, dueDate: d.dueDate,
    });
  }
  return out;
}

// ── Qué deuda paga una línea ─────────────────────────────────────────────────────────

export interface PayableDebt {
  /** El de la deuda y el de su persona. */
  names: readonly string[];
  /** 1: me abonan; −1: abono yo. */
  sign: 1 | -1;
  balanceMinor: Minor;
  contactId?: Id | null;
}

/**
 * Las deudas que puede pagar una línea, la más probable delante: la misma regla al importar y al conciliar. Hace falta la
 * persona (elegida, o nombrada en el texto ella o la deuda) y que el monto quepa en lo que falta: un monto igual no basta
 * para tocar la cuenta de otro. Manda la elegida, luego la que más palabras comparte y luego el monto justo.
 * `clear`: la primera, si ninguna otra encaja igual de bien.
 */
export function debtsPaidBy<T extends PayableDebt>(
  line: { sign: 1 | -1 | null; amountMinor: Minor; description: string; chosen?: ReadonlySet<Id> }, debts: readonly T[],
): Array<{ debt: T; sameAmount: boolean; clear: boolean }> {
  const own = wordsOf(line.description);
  const hitsOf = (name: string): number => {
    const words = wordsOf(name);
    const shared = sharedWords(words, own).length;
    return shared >= Math.min(2, words.length) ? shared : 0;
  };
  const found = debts.flatMap((debt) => {
    if ((line.sign !== null && debt.sign !== line.sign) || debt.balanceMinor < line.amountMinor) return [];
    const person = debt.contactId != null && line.chosen?.has(debt.contactId) === true;
    const hits = Math.max(0, ...debt.names.map(hitsOf));
    return person || hits > 0 ? [{ debt, person, hits, sameAmount: debt.balanceMinor === line.amountMinor }] : [];
  });
  const rank = (a: (typeof found)[number], b: (typeof found)[number]) => Number(b.person) - Number(a.person) || b.hits - a.hits || Number(b.sameAmount) - Number(a.sameAmount);
  found.sort(rank);
  return found.map(({ debt, sameAmount }, i) => ({ debt, sameAmount, clear: i === 0 && (found.length === 1 || rank(found[0]!, found[1]!) !== 0) }));
}
