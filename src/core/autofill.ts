// Quién rellena solo (una sola regla para el formulario, el texto, el texto compartido, importar y conciliar). Puro, sin
// SQL: el contexto lo da `transactions.fillContext`, y se puede llamar en cada tecla.
//
// Manda, en este orden:
//   1. lo dicho: lo que la persona escribió o eligió, o lo que trae el archivo;
//   2. lo esperado: el fijo o la deuda con que encaja (matchExpected);
//   3. la costumbre exacta: lo último que se hizo con ese mismo concepto;
//   4. la costumbre del contacto: la categoría que casi siempre lleva;
//   5. un concepto parecido: solo el tipo y la categoría, con poca seguridad;
//   6. los impuestos que propone la categoría.
// Nunca rellena monto ni fecha, ni una persona porque el concepto se parezca. La costumbre no se guarda en ninguna parte:
// es lo último que se hizo, y corregir o fusionar una categoría la corrige sola.
import { conceptWords } from './quicktext/concept';
import type { Confidence } from './quicktext/types';
import { matchSchedules, type PendingDate } from './schedule-match';
import { sharedWords, wordsOf } from './statements/match';
import { normalizeSearch } from './text';
import type { AgendaItem, AppliesTo, DebtSummary, Direction, Field, FieldOption, FieldValue, FieldValues, Id, IsoDate, Minor, ScheduleKind } from './types';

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
  /** Campos de `values` que se dedujeron en vez de decirse con su nombre. Una categoría así cede ante la costumbre. */
  guessed?: ReadonlySet<Id>;
}

/** Lo último que se hizo con un concepto. */
export interface Habit {
  description: string;
  uses: number;
  kind: 'income' | 'expense';
  accountId: Id;
  lastValues: FieldValues;
}
export interface OptionTax {
  optionId: Id;
  direction: Direction;
  taxId: Id;
  /** Desde y hasta cuándo rige el impuesto. null: sin límite. */
  validFrom: IsoDate | null;
  validTo: IsoDate | null;
}
export interface FillContext {
  /** Los conceptos más usados (`transactions.habits`). */
  habits: readonly Habit[];
  fields: readonly Field[];
  accounts: ReadonlyArray<{ id: Id; archivedAt: string | null }>;
  optionTaxes?: readonly OptionTax[];
  /** De `matchExpected`: lo que la persona aceptó, o lo que se le va a proponer. */
  expected?: ExpectedMatch | null;
}

export interface Filled<T> {
  value: T;
  source: 'said' | 'expected' | 'habit' | 'default';
  confidence: Confidence;
}
export interface FillResult {
  kind: Filled<ScheduleKind> | null;
  accountId: Filled<Id> | null;
  /** Lo dicho y lo rellenado: `source` los distingue. */
  values: Record<Id, Filled<FieldValue>>;
  taxIds: Filled<Id[]> | null;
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

interface HabitIndex {
  byConcept: Map<string, Habit[]>;
  words: Array<{ habit: Habit; words: string[] }>;
}
/** Importar pregunta por miles de filas con las mismas costumbres: se preparan una vez. */
const indexes = new WeakMap<readonly Habit[], HabitIndex>();

/** Las palabras que comparan dos conceptos. El número de la factura o del terminal no cuenta. */
const plainWords = (text: string): string[] => conceptWords(text).filter((w) => !/\d/.test(w));

function indexOf(habits: readonly Habit[]): HabitIndex {
  let index = indexes.get(habits);
  if (index === undefined) {
    index = { byConcept: new Map(), words: [] };
    for (const habit of [...habits].sort((a, b) => b.uses - a.uses)) {
      const key = normalizeSearch(habit.description);
      index.byConcept.set(key, [...(index.byConcept.get(key) ?? []), habit]);
      const words = plainWords(habit.description);
      if (words.length > 0) index.words.push({ habit, words });
    }
    indexes.set(habits, index);
  }
  return index;
}

type Past = { habit: Habit; exact: boolean };

/** Lo que se hizo antes con ese concepto, o con uno que lo contiene. Si se usó de las dos formas, no enseña nada. */
function pastOf(draft: PartialDraft, kind: 'income' | 'expense' | null, habits: readonly Habit[]): Past | 'unclear' | null {
  if (draft.description === null) return null;
  const { byConcept, words } = indexOf(habits);
  const ofKind = (h: Habit) => kind === null || h.kind === kind;
  const same = (byConcept.get(normalizeSearch(draft.description)) ?? []).filter(ofKind);
  if (same.length > 0) return same.some((h) => h.kind !== same[0]!.kind) ? 'unclear' : { habit: same[0]!, exact: true };
  const own = plainWords(draft.description);
  if (own.length === 0) return null;
  const alike = words.filter((w) => ofKind(w.habit) && own.every((x) => w.words.includes(x)));
  if (alike.length === 0) return null;
  return alike.some((w) => w.habit.kind !== alike[0]!.habit.kind) ? 'unclear' : { habit: alike[0]!.habit, exact: false };
}

/** La categoría que lleva más de la mitad de lo hecho con ese contacto. */
function usualCategory(contact: { fieldId: Id; optionId: Id }, category: Field, kind: 'income' | 'expense', habits: readonly Habit[]): FieldValue | null {
  const uses = new Map<Id, number>();
  let total = 0;
  for (const h of habits) {
    const who = h.lastValues[contact.fieldId];
    if (h.kind !== kind || who?.type !== 'list' || who.optionId !== contact.optionId) continue;
    total += h.uses;
    const value = h.lastValues[category.id];
    const now = value === undefined ? null : usable(category, value, kind);
    if (now?.type === 'list') uses.set(now.optionId, (uses.get(now.optionId) ?? 0) + h.uses);
  }
  for (const [optionId, n] of uses) if (n * 2 > total) return { type: 'list', optionId };
  return null;
}

// ── Rellenar ─────────────────────────────────────────────────────────────────────────

export function autofill(draft: PartialDraft, ctx: FillContext): FillResult {
  const said = <T>(value: T): Filled<T> => ({ value, source: 'said', confidence: 'high' });
  const out: FillResult = { kind: draft.kind === null ? null : said(draft.kind), accountId: draft.accountId === null ? null : said(draft.accountId), values: {}, taxIds: null };
  for (const [id, value] of Object.entries(draft.values)) out.values[id] = { value, source: 'said', confidence: draft.guessed?.has(id) === true ? 'low' : 'high' };

  const isOpen = (id: Id): boolean => ctx.accounts.some((a) => a.id === id && a.archivedAt === null);
  const put = (f: Field, value: FieldValue | undefined, source: 'expected' | 'habit', confidence: Confidence, overGuess = false) => {
    const now = out.values[f.id];
    const free = now === undefined || (overGuess && f.role === 'category' && now.source === 'said' && now.confidence !== 'high');
    const v = value === undefined || !free ? null : usable(f, value, out.kind?.value ?? null);
    if (v !== null) out.values[f.id] = { value: v, source, confidence };
  };

  // Lo esperado.
  const exp = ctx.expected ?? null;
  if (exp !== null) {
    out.kind ??= { value: exp.kind, source: 'expected', confidence: 'high' };
    if (exp.as === 'schedule' && isOpen(exp.accountId)) out.accountId ??= { value: exp.accountId, source: 'expected', confidence: 'high' };
    for (const f of fieldsFor(ctx.fields, out.kind.value)) {
      if (exp.as === 'schedule') put(f, exp.values[f.id], 'expected', 'high', true);
      else if (f.role === 'contact' && exp.contactId !== null) put(f, { type: 'list', optionId: exp.contactId }, 'expected', 'high');
    }
  }
  const kind = out.kind?.value ?? null;
  if (kind === 'transfer') return out;

  // La costumbre del concepto, la del contacto y, al final, lo parecido.
  const past = pastOf(draft, kind, ctx.habits);
  if (past !== null && past !== 'unclear') out.kind ??= { value: past.habit.kind, source: 'habit', confidence: past.exact ? 'medium' : 'low' };
  const known = (out.kind?.value ?? null) as 'income' | 'expense' | null;
  const fields = fieldsFor(ctx.fields, known);
  const category = fields.find((f) => f.role === 'category' && f.type === 'list');
  if (past !== null && past !== 'unclear' && past.exact) {
    if (isOpen(past.habit.accountId)) out.accountId ??= { value: past.habit.accountId, source: 'habit', confidence: 'medium' };
    for (const f of fields) if (f.type === 'list') put(f, past.habit.lastValues[f.id], 'habit', 'medium', true);
  }
  if (category !== undefined && known !== null) {
    const contact = fields.find((f) => f.role === 'contact');
    const who = contact === undefined ? undefined : out.values[contact.id]?.value;
    if (contact !== undefined && who?.type === 'list') {
      put(category, usualCategory({ fieldId: contact.id, optionId: who.optionId }, category, known, ctx.habits) ?? undefined, 'habit', 'medium');
    }
    if (past !== null && past !== 'unclear') put(category, past.habit.lastValues[category.id], 'habit', 'low');

    const chosen = out.values[category.id];
    if (chosen?.value.type === 'list') {
      const { optionId } = chosen.value;
      const { date } = draft;
      const taxIds = (ctx.optionTaxes ?? [])
        .filter((x) => x.optionId === optionId && x.direction === (known === 'income' ? 'in' : 'out'))
        .filter((x) => date === null || ((x.validFrom === null || x.validFrom <= date) && (x.validTo === null || date <= x.validTo)))
        .map((x) => x.taxId);
      if (taxIds.length > 0) out.taxIds = { value: taxIds, source: 'default', confidence: chosen.confidence === 'low' ? 'low' : 'medium' };
    }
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
export function matchExpected(draft: PartialDraft, agenda: readonly Expected[], debts: readonly DebtSummary[]): ExpectedMatch[] {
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

  // Una deuda se propone por su persona: elegida en un campo, o nombrada en el concepto. Un monto igual no basta.
  const chosen = new Set(Object.values(draft.values).flatMap((v) => (v.type === 'list' ? [v.optionId] : [])));
  const own = wordsOf(description ?? '');
  const viaSchedule = new Set(agenda.filter((it) => out.some((m) => m.as === 'schedule' && m.scheduleId === it.scheduleId)).map((it) => it.debtId));
  const found = debts.flatMap((d) => {
    const pays: ScheduleKind = d.side === 'owe' ? 'expense' : 'income';
    if (d.settledAt !== null || d.balanceMinor < amountMinor || (kind !== null && kind !== pays) || viaSchedule.has(d.id)) return [];
    const name = wordsOf(d.name);
    const person = d.contactId !== null && chosen.has(d.contactId);
    const named = name.length > 0 && sharedWords(name, own).length >= Math.min(2, name.length);
    return person || named ? [{ d, pays, person, sameAmount: d.balanceMinor === amountMinor }] : [];
  });
  const rank = (a: (typeof found)[number], b: (typeof found)[number]) => Number(b.person) - Number(a.person) || Number(b.sameAmount) - Number(a.sameAmount);
  found.sort((a, b) => rank(a, b) || (a.d.id < b.d.id ? -1 : 1));
  const [first, second] = found;
  found.forEach(({ d, pays, sameAmount }, i) => {
    const clear = i === 0 && out.length === 0 && (second === undefined || rank(first!, second) !== 0);
    out.push({ as: 'debt', kind: pays, sameName: true, sameAmount, days: 0, clear, debtId: d.id, name: d.name, balanceMinor: d.balanceMinor, contactId: d.contactId, dueDate: d.dueDate });
  });
  return out;
}
