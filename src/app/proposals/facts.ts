// Lo que cada cambio cuenta de sí, para lo que no es un movimiento: un fijo dice cada cuánto, un san su cuota y sus números,
// un arqueo lo contado contra lo que decía el libro. Todo sale de la entrada que dejó el ensayo; una tabla, una tarjeta.
import { describeFilter, sanRule, sanTurns } from '../../core';
import type { Account, AccountType, AuditEntry, FieldValues, Id, IsoDate, Minor, SanTerms, ScheduleRule, TxFilter, TxKind } from '../../core';
import { formatMonthOf } from '../../i18n/format';
import { describeChange, type ChangeContext, type ChangeLine } from '../data/changes';
import { endWords, ruleWords } from '../data/ruleWords';
import type { ProposedThing } from './read';

type Obj = Record<string, unknown>;
type Reading = Partial<ProposedThing>;

const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const low = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
const list = (items: readonly (string | number)[]): string => new Intl.ListFormat('es', { type: 'conjunction' }).format(items.map(String));

/** Lo que se creó en la entrada, en su orden. */
const born = (e: AuditEntry): Obj[] => e.changes.flatMap((c) => (c.path === '*' ? [obj(c.new)] : []));

/** Las herramientas de redactar una línea, con las palabras de quien lee. */
function writer(ctx: ChangeContext) {
  const t = ctx.t;
  return {
    t,
    money: (v: unknown): string => ctx.formatMoney(num(v)),
    day: (v: unknown): string => ctx.formatDate(v as IsoDate),
    /** Con las mismas palabras que el Historial. */
    line: (path: string, now: unknown, old: unknown = null): ChangeLine[] => {
      const said = describeChange({ entityId: null, path, old, new: now }, ctx);
      return said === null || said.new === null ? [] : [said];
    },
    fact: (key: string, now: string, old: string | null = null): ChangeLine[] => [{ label: t(`assistant.fact.${key}`), old, new: now, path: `fact:${key}` }],
  };
}

const optionLabel = (ctx: ChangeContext, id: unknown): string | null => ctx.fields.flatMap((f) => f.options).find((o) => o.id === id)?.label ?? null;
/** La categoría de la que habla un tope o una opción, para su distintivo. */
function asCategory(ctx: ChangeContext, optionId: unknown): FieldValues {
  const field = ctx.fields.find((f) => f.role === 'category' && f.options.some((o) => o.id === optionId));
  return field === undefined ? {} : { [field.id]: { type: 'list', optionId: optionId as Id } };
}

/** Ni mueve dinero ni tiene fecha propia: lo que se lee es de qué cosa se trata. */
const plainThing = (what: string): Reading => ({ what, kind: null, date: null, minor: null, wasMinor: null, lines: [] });

function newFixed(e: AuditEntry, ctx: ChangeContext, sub: boolean): Reading {
  const w = writer(ctx);
  const [d = {}] = born(e);
  const rule = d['rule'] as ScheduleRule;
  const ends = endWords(rule, ctx.t);
  const trial = obj(e.changes.find((c) => c.path === 'subscription')?.new)['trialEndsOn'];
  return {
    ...plainThing(w.t(sub ? 'assistant.what.newSub' : `assistant.what.newFixed.${String(d['kind'])}`)),
    minor: num(d['amountMinor']),
    accountId: str(d['accountId']),
    toAccountId: str(d['toAccountId']),
    values: obj(d['values']) as FieldValues,
    lines: [
      ...w.line('rule', rule),
      ...w.fact('from', w.day(rule.startDate)),
      ...(ends === null ? [] : w.fact('ends', cap(ends))),
      ...(rule.weekend === 'keep' ? [] : w.fact('weekend', w.t(`upcoming.weekend.${rule.weekend}`))),
      ...(str(trial) === null ? [] : w.line('trial_ends_on', trial)),
      ...w.line('mode', d['mode']),
      ...(d['amountIsEstimate'] === true ? w.fact('amount', w.t('upcoming.form.estimate')) : []),
      ...(str(d['notes']) === null ? [] : w.line('notes', d['notes'])),
    ],
  };
}

/** Algo que le pasa a un fijo que ya estaba: cuál es, cuánto y cada cuánto. */
function fixedAct(e: AuditEntry, ctx: ChangeContext, sub: boolean, lines: ChangeLine[] = []): Reading {
  const w = writer(ctx);
  const p = e.params ?? {};
  const rule = p['rule'] as ScheduleRule | undefined;
  return {
    ...plainThing(w.t(sub ? 'assistant.what.sub' : 'assistant.what.fixed')),
    minor: num(p['amountMinor']) === 0 ? null : num(p['amountMinor']),
    extra: [...(rule === undefined ? [] : [ruleWords(rule, ctx.t)]), ...(str(p['dueDate']) === null ? [] : [w.t('assistant.extra.due', { date: w.day(p['dueDate']) })])],
    lines,
  };
}

/** El tope de una categoría, desde un mes o solo en él. */
function budget(e: AuditEntry, ctx: ChangeContext, income: boolean, off: boolean): Reading {
  const w = writer(ctx);
  const p = e.params ?? {};
  const month = String(p['month']);
  const [first, second] = [e.changes.find((c) => c.path.endsWith(`:${month}`)), e.changes.find((c) => !c.path.endsWith(`:${month}`))];
  const old = num(first?.old);
  // Solo ese mes: el que sigue vuelve a lo que había.
  const only = second !== undefined && num(second.new) === old;
  const what = w.t(income ? 'assistant.what.incomeGoal' : 'assistant.what.cap');
  const when = w.t(only ? 'assistant.extra.onlyMonth' : 'assistant.extra.fromMonth', { month: formatMonthOf(month, e.at.slice(0, 10) as IsoDate) });
  // La hoja del tope lo pone de ese mes en adelante: uno de un solo mes no cabe.
  const base: Reading = { ...plainThing(what), title: String(p['label'] ?? ''), extra: [when], values: asCategory(ctx, e.entityId), accountId: null, wontFit: only };
  if (off) return { ...base, lines: [{ label: what, old: w.money(old), new: w.t(income ? 'assistant.fact.noGoal' : 'upcoming.budget.loose'), path: 'fact:cap' }] };
  return { ...base, minor: num(p['amountMinor']), wasMinor: old === 0 ? null : old };
}

/** Apartar, sacar, cerrar, reabrir: cuánto se mueve, cuánto queda apartado y cuánto falta. */
function goalMove(e: AuditEntry, ctx: ChangeContext, way: 'put' | 'take'): Reading {
  const w = writer(ctx);
  const p = e.params ?? {};
  const [amount, saved, target] = [num(p['amountMinor']), num(p['savedMinor']), num(p['targetMinor'])];
  return {
    ...plainThing(w.t('assistant.what.goal')),
    minor: amount,
    date: str(p['date']) as IsoDate | null,
    lines: [
      ...w.fact('saved', w.money(saved), w.money(way === 'put' ? saved - amount : saved + amount)),
      ...(target === 0 ? [] : w.fact('left', w.money(Math.max(0, target - saved)))),
      ...(str(p['note']) === null ? [] : w.line('notes', p['note'])),
    ],
  };
}

function newSan(e: AuditEntry, ctx: ChangeContext): Reading {
  const w = writer(ctx);
  const [d = {}, plan = {}] = born(e);
  const terms = d as unknown as SanTerms;
  const rule = (plan['rule'] as ScheduleRule | undefined) ?? sanRule(terms);
  const mine = terms.mine ?? [];
  const members = (d['members'] as { number: number; name: string }[] | undefined) ?? [];
  const holder = optionLabel(ctx, d['holderId']);
  const turns = sanTurns({ ...terms, priorRounds: 0 }).filter((x) => x.mine);
  // El formulario solo sabe de diario, semanal, quincena y mensual, y los nombres se ponen después.
  const usual = rule.every === 1 && (terms.days === null || (terms.freq === 'month' && terms.days.join() === '15,31'));
  return {
    ...plainThing(w.t('assistant.what.newSan')),
    wontFit: !usual || members.length > 0,
    minor: terms.quotaMinor,
    // La cuenta del san aún no existe: la que se dice es de donde sale la cuota.
    accountId: str(plan['toAccountId'] === d['accountId'] ? plan['accountId'] : plan['toAccountId']),
    extra: [w.t('assistant.extra.quota', { when: low(ruleWords(rule, ctx.t)) }), ...(d['organizer'] === true ? [w.t('assistant.extra.organizer')] : [])],
    lines: [
      ...w.fact('pot', w.money(terms.quotaMinor * terms.numbers)),
      ...w.fact('numbers', String(terms.numbers)),
      ...(mine.length === 0 ? [] : w.fact(mine.length === 1 ? 'mine' : 'mineMany', list(mine))),
      ...(turns.length === 0 ? [] : w.fact(turns.length === 1 ? 'turn' : 'turns', list(turns.map((x) => w.day(x.date))))),
      ...w.fact('from', w.day(terms.startDate)),
      ...(mine.length > 1 ? w.fact('share', w.money(terms.quotaMinor * mine.length)) : []),
      ...(holder === null ? [] : w.line('holder_option_id', d['holderId'])),
      ...(members.length === 0 ? [] : w.fact('members', list(members.map((m) => `${m.number} ${m.name}`)))),
      ...(terms.priorRounds > 0 ? w.fact('prior', String(terms.priorRounds)) : []),
    ],
  };
}

/** Poner o cobrar: de qué cuenta a cuál. */
function sanMove(e: AuditEntry, ctx: ChangeContext): Reading {
  const moves = born(e);
  const side = (direction: string) => str(moves.find((m) => m['direction'] === direction)?.['accountId']);
  return { ...plainThing(writer(ctx).t('assistant.what.san')), minor: num(e.params?.['amountMinor']), date: str(e.params?.['date']) as IsoDate | null, accountId: side('out'), toAccountId: side('in') };
}

type Line = { description: string; quantityMilli: number; taxId: Id | null; taxMinor: Minor; discountMinor: Minor; totalMinor: Minor };
const quantity = (milli: number): string => new Intl.NumberFormat('es-DO', { maximumFractionDigits: 3 }).format(milli / 1000);

/** Las líneas sin impuesto y, debajo, cada impuesto: sumadas dan el total. */
function itemsOf(lines: unknown, ctx: ChangeContext): ProposedThing['items'] {
  const all = Array.isArray(lines) ? (lines as Line[]) : [];
  const taxes = new Map<Id | null, Minor>();
  for (const l of all) if (l.taxMinor !== 0) taxes.set(l.taxId, (taxes.get(l.taxId) ?? 0) + l.taxMinor);
  return [
    ...all.map((l, i) => ({ id: `line ${i}`, label: l.quantityMilli === 1000 ? l.description : `${quantity(l.quantityMilli)} × ${l.description}`, minor: l.totalMinor - l.taxMinor })),
    ...[...taxes].map(([id, minor]) => ({ id: `tax ${id}`, label: (id === null ? null : ctx.nameOf?.('tax', id)) ?? ctx.t('assistant.fact.tax'), minor })),
  ];
}

function newInvoice(e: AuditEntry, ctx: ChangeContext): Reading {
  const w = writer(ctx);
  const [d = {}] = born(e);
  const discount = (Array.isArray(d['lines']) ? (d['lines'] as Line[]) : []).reduce((n, l) => n + l.discountMinor, 0);
  const client = optionLabel(ctx, d['contactId']);
  return {
    ...plainThing(w.t(`assistant.what.${String(d['kind'])}`)),
    // Desde el formulario en blanco se perdería de qué cotización o de qué factura viene.
    wontFit: str(d['quoteId']) !== null || d['kind'] === 'credit_note',
    minor: num(e.params?.['totalMinor']),
    date: str(d['issueDate']) as IsoDate | null,
    accountId: null,
    person: client === null ? null : str(d['contactId']),
    extra: [
      ...(client === null ? [w.t('assistant.extra.noClient')] : []),
      ...(str(d['quoteId']) === null ? [] : [w.t('assistant.extra.fromQuote')]),
      ...(str(d['dueDate']) === null ? [] : [w.t('assistant.extra.payBy', { date: w.day(d['dueDate']) })]),
    ],
    items: itemsOf(d['lines'], ctx),
    lines: [...(discount === 0 ? [] : w.fact('discount', w.money(discount))), ...(str(d['notes']) === null ? [] : w.line('notes', d['notes']))],
  };
}

function editedInvoice(e: AuditEntry, ctx: ChangeContext, what: string, lines: ChangeLine[]): Reading {
  const total = e.changes.find((c) => c.path === 'total_minor');
  return {
    what,
    kind: null,
    minor: total === undefined ? num(e.params?.['totalMinor']) : num(total.new),
    wasMinor: total === undefined ? null : num(total.old),
    items: itemsOf(e.changes.find((c) => c.path === 'lines')?.new, ctx),
    lines: lines.filter((l) => l.path !== 'total_minor'),
    accountId: null,
  };
}

/** Lo contado contra lo que decía el libro, y qué se anota si no es lo mismo. */
function count(e: AuditEntry, ctx: ChangeContext): Reading {
  const w = writer(ctx);
  const p = e.params ?? {};
  const [record = {}, ...moves] = born(e);
  const [counted, sale, difference] = [num(p['countedMinor']), num(p['saleMinor']), num(p['differenceMinor'])];
  // Lo que el libro decía antes de anotar la venta del día.
  const expected = num(p['expectedMinor']) - sale;
  const elsewhere = moves.filter((m) => m['accountId'] !== record['account_id']);
  const fix = sale === 0 && difference !== 0 ? moves.find((m) => m['accountId'] === record['account_id']) : undefined;
  const category = fix === undefined ? null : optionLabel(ctx, Object.values(obj(fix['values'])).map((v) => obj(v)['optionId']).find((id) => asCategory(ctx, id) !== null && Object.keys(asCategory(ctx, id)).length > 0));
  return {
    ...plainThing(w.t('assistant.what.count')),
    // La categoría de la diferencia ya sale en su línea: el distintivo y el renglón son los del conteo.
    values: {},
    // La venta del día y lo vendido por otra cuenta se preguntan al guardar.
    wontFit: sale !== 0,
    minor: counted,
    date: str(record['date']) as IsoDate | null,
    extra: difference === 0 && sale === 0 ? [w.t('cash.matched')] : [],
    lines: [
      ...w.fact('expected', w.money(expected)),
      ...(sale === 0 ? [] : w.fact('sale', w.money(sale))),
      ...elsewhere.flatMap((m) => w.fact('elsewhere', `${w.money(m['amountMinor'])} · ${ctx.nameOf?.('account', String(m['accountId'])) ?? ''}`)),
      ...(difference === 0 ? [] : w.fact(difference < 0 ? 'short' : 'over', w.money(Math.abs(difference)))),
      ...(fix === undefined ? [] : w.fact(fix['kind'] === 'income' ? 'asIncome' : 'asExpense', category ?? w.t('assistant.noCategory'))),
      ...(str(record['note']) === null ? [] : w.line('notes', record['note'])),
    ],
  };
}

/** Las condiciones de una vista, cada una en su línea. */
function shows(recipe: unknown, ctx: ChangeContext): ChangeLine[] {
  const filter = obj(recipe)['filter'] as TxFilter | undefined;
  if (filter === undefined) return [];
  const accounts = (filter.accountIds ?? []).map((id) => ({ id, name: ctx.nameOf?.('account', id) ?? '' }) as Account);
  const { amount, ...rest } = filter;
  const said = describeFilter(rest, { fields: [...ctx.fields], accounts }).map((line) => {
    const at = line.indexOf(': ');
    return { label: line.slice(0, at), old: null, new: line.slice(at + 2), path: `view:${line.slice(0, at)}` };
  });
  if (amount === undefined) return said;
  const range = [amount.min === undefined ? null : ctx.t('assistant.fact.atLeast', { amount: ctx.formatMoney(amount.min) }), amount.max === undefined ? null : ctx.t('assistant.fact.atMost', { amount: ctx.formatMoney(amount.max) })];
  return [...said, ...writer(ctx).fact('amount', cap(list(range.filter((x): x is string => x !== null))))];
}

/** La opción o el campo del que se habla: una categoría se llama categoría. */
function optionOf(e: AuditEntry, ctx: ChangeContext, fresh: boolean): Reading {
  const fieldId = e.params?.['fieldId'];
  const field = ctx.fields.find((f) => f.id === fieldId);
  const category = field?.role === 'category';
  const what = category ? ctx.t(fresh ? 'assistant.what.newCategory' : 'assistant.what.category') : ctx.t(fresh ? 'assistant.what.newOption' : 'assistant.what.option', { field: field?.label ?? '' });
  return { what, values: category && e.entityId !== null && typeof fieldId === 'string' ? { [fieldId]: { type: 'list', optionId: e.entityId } } : {}, category, kind: null, date: null };
}

type Read = (e: AuditEntry, ctx: ChangeContext, lines: ChangeLine[]) => Reading;
const noun = (key: string): Read => (_e, ctx) => ({ what: ctx.t(`assistant.what.${key}`), kind: null, date: null });
const act = (key: string, extra?: string): Read => (_e, ctx) => ({ ...plainThing(ctx.t(`assistant.what.${key}`)), ...(extra === undefined ? {} : { extra: [ctx.t(`assistant.extra.${extra}`)] }) });
const question: Read = (e, ctx) => ({ ...plainThing(ctx.t('assistant.what.question')), title: String(e.params?.['text'] ?? ''), accountId: null });

/** Por el mensaje de la entrada. Lo que no está aquí es un movimiento, una deuda o una persona: se lee como siempre. */
const READINGS: Readonly<Record<string, Read>> = {
  'audit.schedule.create': (e, ctx) => newFixed(e, ctx, false),
  'audit.subscription.create': (e, ctx) => newFixed(e, ctx, true),
  'audit.schedule.edit': noun('fixed'),
  'audit.schedule.post': (e, ctx) => ({ extra: [ctx.t('assistant.extra.fixedDue', { date: writer(ctx).day(e.params?.['dueDate']) })] }),
  'audit.schedule.skip': (e, ctx) => fixedAct(e, ctx, false),
  'audit.schedule.unskip': (e, ctx) => fixedAct(e, ctx, false),
  'audit.schedule.link': (e, ctx) => ({ ...fixedAct(e, ctx, false), extra: [], lines: [...writer(ctx).fact('due', writer(ctx).day(e.params?.['dueDate'])), ...writer(ctx).fact('paidWith', ctx.t('assistant.fact.movement', { seq: num(e.params?.['seq']), date: writer(ctx).day(e.params?.['date']) }))] }),
  'audit.schedule.pause': (e, ctx) => fixedAct(e, ctx, false),
  'audit.schedule.resume': (e, ctx) => fixedAct(e, ctx, false, num(e.params?.['skipped']) === 0 ? [] : writer(ctx).fact('notAsked', String(e.params?.['skipped']))),
  'audit.schedule.reopen': (e, ctx) => fixedAct(e, ctx, false, num(e.params?.['skipped']) === 0 ? [] : writer(ctx).fact('notAsked', String(e.params?.['skipped']))),
  'audit.schedule.end': (e, ctx) => fixedAct(e, ctx, false, num(e.params?.['pending']) === 0 ? [] : writer(ctx).fact('unpaid', String(e.params?.['pending']))),
  'audit.subscription.cancel': (e, ctx) => fixedAct(e, ctx, true, [...writer(ctx).fact('cancelled', writer(ctx).day(e.params?.['on'])), ...writer(ctx).fact('yearly', writer(ctx).money(e.params?.['yearlyMinor']))]),
  'audit.subscription.mark': (e, ctx) => fixedAct(e, ctx, false),
  'audit.subscription.unmark': (e, ctx) => fixedAct(e, ctx, true),
  'audit.subscription.trial': (e, ctx, lines) => fixedAct(e, ctx, true, lines),

  'audit.budget.set': (e, ctx) => budget(e, ctx, false, false),
  'audit.budget.clear': (e, ctx) => budget(e, ctx, false, true),
  'audit.budget.set_goal': (e, ctx) => budget(e, ctx, true, false),
  'audit.budget.clear_goal': (e, ctx) => budget(e, ctx, true, true),
  'audit.goal.create': (e, ctx) => {
    const w = writer(ctx);
    const [d = {}] = born(e);
    const initial = num(obj(e.changes.find((c) => c.path.startsWith('entry:'))?.new)['amountMinor']);
    const target = num(d['targetMinor']);
    return {
      ...plainThing(w.t('assistant.what.newGoal')),
      accountId: str(d['accountId']),
      minor: target === 0 ? (initial === 0 ? null : initial) : target,
      lines: [...(target !== 0 && initial !== 0 ? w.fact('putNow', w.money(initial)) : []), ...(str(d['targetDate']) === null ? [] : w.line('target_date', d['targetDate']))],
    };
  },
  'audit.goal.edit': noun('goal'),
  'audit.goal.put': (e, ctx) => goalMove(e, ctx, 'put'),
  'audit.goal.take': (e, ctx) => goalMove(e, ctx, 'take'),
  'audit.goal.close': (e, ctx) => ({ ...plainThing(ctx.t('assistant.what.goal')), minor: num(e.params?.['amountMinor']) === 0 ? null : num(e.params?.['amountMinor']), extra: num(e.params?.['amountMinor']) === 0 ? [] : [ctx.t('assistant.extra.freed')] }),
  'audit.goal.reopen': (e, ctx) => {
    const target = num(e.params?.['targetMinor']);
    return { ...plainThing(ctx.t('assistant.what.goal')), lines: target === 0 ? [] : writer(ctx).fact('target', writer(ctx).money(target)) };
  },
  'audit.card.terms': (_e, ctx) => ({ what: ctx.t('assistant.what.card'), accountType: 'card', kind: null, date: null, accountId: null }),
  'audit.card.clear': (_e, ctx) => ({ what: ctx.t('assistant.what.card'), accountType: 'card', kind: null, date: null, accountId: null }),

  'audit.account.create': (e, ctx) => {
    const [d = {}] = born(e);
    const opening = obj(d['opening']);
    const type = d['type'] as AccountType;
    const when = str(opening['date']);
    return {
      ...plainThing(ctx.t('assistant.what.newAccount')),
      accountType: type,
      minor: when === null ? null : num(opening['amountMinor']),
      extra: [ctx.t(`accounts.type.${type}`), ...(when === null ? [] : [ctx.t(opening['direction'] === 'out' ? 'assistant.extra.owedOn' : 'assistant.extra.balanceOn', { date: writer(ctx).day(when) })])],
    };
  },
  'audit.account.rename': noun('account'),
  'audit.account.edit': noun('account'),
  'audit.account.unarchive': (e, ctx) => ({ ...plainThing(ctx.t('assistant.what.archived')), accountId: null, extra: [ctx.t('assistant.extra.since', { date: writer(ctx).day(new Date(String(e.changes[0]?.old)).toLocaleDateString('en-CA')) })] }),
  'audit.opening.create': (e, ctx) => {
    const [d = {}] = born(e);
    return {
      ...plainThing(ctx.t('assistant.what.opening')),
      title: ctx.nameOf?.('account', String(d['accountId'])) ?? ctx.t('assistant.what.opening'),
      minor: num(d['amountMinor']),
      date: str(d['date']) as IsoDate | null,
      accountId: str(d['accountId']),
      extra: d['direction'] === 'out' ? [ctx.t('assistant.extra.owed')] : [],
    };
  },

  'audit.opening.edit': (e, ctx) => ({ what: ctx.t('assistant.what.opening'), title: ctx.nameOf?.('account', String(e.accountId)) ?? ctx.t('assistant.what.opening'), kind: null }),

  'audit.option.create': (e, ctx) => {
    const [d = {}] = born(e);
    return { ...optionOf(e, ctx, true), extra: [ctx.t(`assistant.side.${String(d['appliesTo'])}`)], lines: [] };
  },
  'audit.option.rename': (e, ctx) => optionOf(e, ctx, false),
  'audit.option.edit': (e, ctx) => optionOf(e, ctx, false),
  'audit.option.deactivate': (e, ctx) => ({ ...optionOf(e, ctx, false), extra: [ctx.t('assistant.extra.off')] }),
  'audit.option.reactivate': (e, ctx) => ({ ...optionOf(e, ctx, false), extra: [ctx.t('assistant.extra.on')] }),
  'audit.field.create': (e, ctx) => {
    const w = writer(ctx);
    const [d = {}] = born(e);
    const options = ((d['options'] as { label: string }[] | undefined) ?? []).map((o) => o.label);
    return {
      ...plainThing(w.t('assistant.what.newField')),
      extra: [w.t(`settings.type.${String(d['type'])}`), w.t(`assistant.side.${String(d['appliesTo'])}`)],
      lines: [...(options.length === 0 ? [] : w.fact('options', list(options))), ...w.line('showInList', d['showInList'])],
    };
  },
  'audit.field.rename': noun('field'),
  'audit.field.edit': noun('field'),
  'audit.field.deactivate': act('field', 'off'),
  'audit.field.reactivate': act('field', 'on'),

  'audit.view.create': (e, ctx) => {
    const [d = {}] = born(e);
    return { ...plainThing(ctx.t('assistant.what.newView')), extra: d['pinned'] === true ? [ctx.t('assistant.extra.pinned')] : [], lines: shows(d['recipe'], ctx) };
  },
  'audit.view.edit': noun('view'),
  'audit.view.remove': act('view'),

  'audit.san.create': newSan,
  'audit.san.edit': noun('san'),
  'audit.san.member': noun('san'),
  'audit.san.paid': noun('san'),
  'audit.san.unpaid': noun('san'),
  'audit.san.put': sanMove,
  'audit.san.receive': sanMove,
  'audit.san.close': act('san'),
  'audit.san.write_off': (e, ctx) => {
    const [d = {}] = born(e);
    return { ...plainThing(ctx.t('assistant.what.san')), kind: (str(d['kind']) as TxKind | null) ?? null, minor: num(e.params?.['amountMinor']), accountId: null, extra: [ctx.t('assistant.extra.lost')] };
  },
  'audit.san.reopen': act('san'),

  'audit.invoice.create': newInvoice,
  'audit.quote.create': newInvoice,
  'audit.credit.create': newInvoice,
  'audit.invoice.edit': (e, ctx, lines) => editedInvoice(e, ctx, ctx.t('assistant.what.invoice'), lines),
  'audit.quote.edit': (e, ctx, lines) => editedInvoice(e, ctx, ctx.t('assistant.what.quote'), lines),
  'audit.credit.edit': (e, ctx, lines) => editedInvoice(e, ctx, ctx.t('assistant.what.credit_note'), lines),

  'audit.cash.match': count,
  'audit.cash.count': count,
  'audit.cash.adjusted': count,
  'audit.cash.sold': count,

  'audit.question.ask': (e, ctx) => {
    const p = e.params ?? {};
    const about = str(p['about']);
    return {
      ...plainThing(ctx.t('assistant.what.newQuestion')),
      title: String(p['text'] ?? ''),
      accountId: null,
      lines: about === null ? [] : writer(ctx).fact('about', `${about} · ${ctx.formatMoney(num(p['amountMinor']))}${num(p['count']) > 1 ? ` ${ctx.t('assistant.fact.andMore', { n: num(p['count']) - 1 })}` : ''}`),
    };
  },
  'audit.question.answer': (e, ctx, lines) => ({ ...question(e, ctx, []), lines }),
  'audit.question.close': (e, ctx) => ({ ...question(e, ctx, []), lines: str(e.params?.['answer']) === null ? [] : writer(ctx).fact('answer', String(e.params?.['answer'])) }),
  // La respuesta no cambia al reabrirla: se enseña como lo que ya había, no como lo que se propone.
  'audit.question.reopen': (e, ctx) => ({ ...question(e, ctx, []), deed: 'other', lines: str(e.params?.['answer']) === null ? [] : writer(ctx).fact('answer', String(e.params?.['answer'])) }),
};

/** Lo que esa entrada dice de sí además de lo general; nada, si es un movimiento corriente. */
export const readingOf = (e: AuditEntry, ctx: ChangeContext, lines: ChangeLine[]): Reading => READINGS[e.message]?.(e, ctx, lines) ?? {};
