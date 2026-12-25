// El formulario de un fijo: lo que se contesta, lo que falta y lo que se guarda. Uno solo para fijos y suscripciones.
import type { CreateScheduleInput, FieldValue, FieldValues, Id, IsoDate, Minor, ScheduleKind, SchedulePatch, ScheduleSuggestion, ScheduleView } from '../../../core';
import { draftOf, emptyRule, LAST_DAY, ruleErrors, ruleOf, rulePatch, type RuleDraft, type RuleError } from './rule';

export interface FixedDraft {
  kind: ScheduleKind;
  name: string;
  amount: Minor | null;
  /** El monto cambia cada vez: el escrito es una idea. */
  estimate: boolean;
  rule: RuleDraft;
  accountId: Id | null;
  toAccountId: Id | null;
  values: FieldValues;
  debtId: Id | null;
  auto: boolean;
  notes: string;
  /** Solo al crear: se lleva también como suscripción, y a prueba hasta la primera fecha. */
  subscription: boolean;
  trial: boolean;
}

export type FixedError = 'name' | 'amount' | 'account' | 'toAccount' | RuleError;

/** Lo que casi todo el mundo paga o cobra: para empezar tocando y no escribiendo. */
const KIND_OF = { rent: 'expense', power: 'expense', water: 'expense', internet: 'expense', phone: 'expense', school: 'expense', salary: 'income', payroll: 'expense', premises: 'expense', loan: 'expense' } as const satisfies Record<string, ScheduleKind>;
export type CommonFixed = keyof typeof KIND_OF;
const AT_HOME: readonly CommonFixed[] = ['rent', 'power', 'water', 'internet', 'phone', 'school', 'salary'];
const AT_WORK: readonly CommonFixed[] = ['payroll', 'premises', 'power', 'water', 'internet', 'phone', 'loan'];
/** Los de una casa o los de un negocio, según de qué plantilla nació el espacio. */
export const commonFor = (templateId: string | null): Array<{ key: CommonFixed; kind: ScheduleKind }> =>
  (templateId === 'negocio' || templateId === 'despacho' || templateId === 'organizacion' ? AT_WORK : AT_HOME).map((key) => ({ key, kind: KIND_OF[key] }));

/** Lo que pide la dirección: qué clase de fijo, su nombre, si es una suscripción, o lo visto en lo anotado. */
export interface FixedAsk {
  kind?: ScheduleKind;
  name?: string;
  /** El día del mes; 31, el último. */
  day?: number;
  subscription?: boolean;
  idea?: string;
}
const KIND_WORD: Record<ScheduleKind, string> = { expense: 'salida', income: 'entrada', transfer: 'transferencia' };

export function newFixedPath(ws: Id, ask: FixedAsk = {}): string {
  const q = new URLSearchParams({
    ...(ask.kind === undefined ? {} : { tipo: KIND_WORD[ask.kind] }),
    ...(ask.name === undefined ? {} : { cual: ask.name }),
    ...(ask.day === undefined ? {} : { dia: String(ask.day) }),
    ...(ask.subscription === true ? { suscripcion: '1' } : {}),
    ...(ask.idea === undefined ? {} : { idea: ask.idea }),
  }).toString();
  return `/e/${ws}/por-venir/fijos/nuevo${q === '' ? '' : `?${q}`}`;
}
export function askOf(q: URLSearchParams): FixedAsk {
  const kind = (Object.keys(KIND_WORD) as ScheduleKind[]).find((k) => KIND_WORD[k] === q.get('tipo'));
  const name = q.get('cual');
  const idea = q.get('idea');
  const day = /^\d{1,2}$/.test(q.get('dia') ?? '') ? Number(q.get('dia')) : 0;
  return { ...(kind === undefined ? {} : { kind }), ...(name === null ? {} : { name: name.slice(0, 80) }), ...(day >= 1 && day <= LAST_DAY ? { day } : {}), ...(q.get('suscripcion') === '1' ? { subscription: true } : {}), ...(idea === null ? {} : { idea }) };
}

export const emptyFixed = (today: IsoDate, ask: FixedAsk = {}): FixedDraft => ({
  kind: ask.kind ?? 'expense',
  name: ask.name ?? '',
  amount: null,
  estimate: false,
  rule: { ...emptyRule(today, ask.kind === 'income' ? 'half' : 'month'), ...(ask.day === undefined ? {} : { cadence: 'month', day: ask.day }) },
  accountId: null,
  toAccountId: null,
  values: {},
  debtId: null,
  auto: false,
  notes: '',
  subscription: ask.subscription ?? false,
  trial: false,
});

export function draftOfSchedule(s: Pick<ScheduleView, 'kind' | 'description' | 'amountMinor' | 'amountIsEstimate' | 'rule' | 'next' | 'accountId' | 'toAccountId' | 'values' | 'debtId' | 'mode' | 'notes'>): FixedDraft {
  return {
    kind: s.kind,
    name: s.description,
    amount: s.amountMinor || null,
    estimate: s.amountIsEstimate,
    rule: draftOf(s.rule, s.next?.dueDate ?? s.rule.startDate),
    accountId: s.accountId,
    toAccountId: s.toAccountId,
    values: s.values,
    debtId: s.debtId,
    auto: s.mode === 'auto',
    notes: s.notes,
    subscription: false,
    trial: false,
  };
}

/** El fijo que propone una IA, tal como lo dejó el ensayo. */
export type ProposedFixed = Omit<Parameters<typeof draftOfSchedule>[0], 'next'>;

/** `subscription`: lo que la propuesta guarda de ella, si es una suscripción. */
export function draftOfProposed(d: ProposedFixed, subscription: unknown): FixedDraft {
  const mark = subscription as { trialEndsOn: IsoDate | null } | undefined;
  return { ...draftOfSchedule({ ...d, next: null }), subscription: mark !== undefined, trial: (mark?.trialEndsOn ?? null) !== null };
}

/** Los datos de un fijo como el historial los nombra. */
const CHANGED = { description: 'description', amount_minor: 'amountMinor', amount_is_estimate: 'amountIsEstimate', rule: 'rule', mode: 'mode', notes: 'notes', account_id: 'accountId', to_account_id: 'toAccountId' } as const;

/** El fijo como quedaría con lo que se propone cambiarle. */
export function withProposed(s: ScheduleView, changes: readonly { path: string; new: unknown }[]): ScheduleView {
  const out = { ...s, values: { ...s.values } };
  for (const c of changes) {
    if (c.path in CHANGED) Object.assign(out, { [CHANGED[c.path as keyof typeof CHANGED]]: c.new });
    else if (c.path.startsWith('field:')) {
      if (c.new == null) delete out.values[c.path.slice('field:'.length)];
      else out.values[c.path.slice('field:'.length)] = c.new as FieldValue;
    }
  }
  return out;
}

/** Lo que se repite en el libro, ya escrito en el formulario para retocarlo. */
export function draftOfIdea(idea: Pick<ScheduleSuggestion, 'draft' | 'subscription'>, today: IsoDate): FixedDraft {
  const d = idea.draft;
  const rule = { every: 1, days: null, weekend: 'keep', endDate: null, maxTimes: null, ...d.rule } as ScheduleView['rule'];
  return {
    ...emptyFixed(today, { kind: d.kind, name: d.description }),
    amount: d.amountMinor || null,
    estimate: d.amountIsEstimate ?? false,
    rule: draftOf(rule, rule.startDate),
    accountId: d.accountId,
    toAccountId: d.toAccountId ?? null,
    values: d.values ?? {},
    subscription: idea.subscription,
  };
}

/** En el orden en que se ven en pantalla. */
export function fixedErrors(d: FixedDraft, today: IsoDate): FixedError[] {
  return [
    ...(d.name.trim() === '' ? (['name'] as const) : []),
    ...(d.amount === null || d.amount <= 0 ? (['amount'] as const) : []),
    ...ruleErrors(d.rule, today),
    ...(d.accountId === null ? (['account'] as const) : []),
    ...(d.kind === 'transfer' && (d.toAccountId === null || d.toAccountId === d.accountId) ? (['toAccount'] as const) : []),
  ];
}

const common = (d: FixedDraft, minor: Minor) => ({
  kind: d.kind,
  accountId: d.accountId!,
  toAccountId: d.kind === 'transfer' ? d.toAccountId : null,
  amountMinor: minor,
  amountIsEstimate: d.estimate,
  description: d.name.trim(),
  notes: d.notes.trim(),
  debtId: d.kind === 'transfer' ? null : d.debtId,
  mode: d.auto && !d.estimate ? ('auto' as const) : ('confirm' as const),
});

export const createInput = (d: FixedDraft, minor: Minor, workspaceId: Id, today: IsoDate): CreateScheduleInput => ({
  workspaceId,
  ...common(d, minor),
  values: d.kind === 'transfer' ? {} : d.values,
  rule: ruleOf(d.rule, today),
});

/** Solo lo que cambió; vacío si nada. */
export function patchInput(s: ScheduleView, before: FixedDraft, d: FixedDraft, minor: Minor): SchedulePatch {
  const next = common(d, minor);
  const was = common(before, s.amountMinor);
  const patch: SchedulePatch = {};
  for (const key of Object.keys(next) as Array<keyof typeof next>) if (next[key] !== was[key]) Object.assign(patch, { [key]: next[key] });
  const rule = rulePatch(s.rule, before.rule, d.rule);
  if (Object.keys(rule).length > 0) patch.rule = rule;
  const values: Record<Id, FieldValue | null> = {};
  const wanted = d.kind === 'transfer' ? {} : d.values;
  for (const id of new Set([...Object.keys(s.values), ...Object.keys(wanted)])) {
    if (JSON.stringify(s.values[id]) !== JSON.stringify(wanted[id])) values[id] = wanted[id] ?? null;
  }
  if (Object.keys(values).length > 0) patch.values = values;
  return patch;
}

/** Cómo volver a dejarlo como estaba tras `patch`. */
export function undoPatch(s: ScheduleView, patch: SchedulePatch): SchedulePatch {
  const back: SchedulePatch = {};
  for (const key of Object.keys(patch) as Array<keyof SchedulePatch>) {
    if (key === 'rule') back.rule = s.rule;
    else if (key === 'values') back.values = Object.fromEntries(Object.keys(patch.values ?? {}).map((id) => [id, s.values[id] ?? null]));
    else Object.assign(back, { [key]: s[key as keyof ScheduleView] });
  }
  return back;
}
