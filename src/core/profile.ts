// Perfil del espacio: lo que se contesta la primera vez y lo que eso pone. Módulo puro: ni base ni textos.
//
//   respuestas → Profile (se guarda con el espacio) → planFromProfile → SpacePlan (módulos, Inicio, cuentas…)
//
// - Una pregunta sin contestar (null) no recorta nada: quien salta las preguntas se queda con todo a mano.
// - El plan solo decide lo que nace. Volver a contestar mueve módulos y esconde categorías sin uso (profileChange);
//   nunca borra nada ni deshace lo que la persona encendió o apagó a mano.
import type { TemplateFile } from '../templates/schema';
import type { TxFilter, ViewRecipe } from './types';

/** Los módulos que un perfil puede poner, en el orden del registro (`app/registry/modules`; una prueba los compara). */
export const PLAN_MODULES = ['invoices', 'taxes', 'books', 'budget', 'goals', 'subscriptions', 'small_spend', 'san'] as const;
export type PlanModule = (typeof PLAN_MODULES)[number];

export const INCOME_SOURCES = ['salary', 'freelance', 'remittance', 'tips', 'pension', 'business', 'varies'] as const;
export type IncomeSource = (typeof INCOME_SOURCES)[number];
export const PAY_CADENCES = ['half_month', 'month', 'week'] as const;
export type PayCadence = (typeof PAY_CADENCES)[number];
export const SPENDING_AREAS = [
  'housing', 'power_water', 'internet_phone', 'subscriptions', 'food', 'vehicle', 'school', 'debt', 'san', 'family', 'health', 'going_out',
] as const;
export type SpendingArea = (typeof SPENDING_AREAS)[number];
export const BUSINESS_SELLS = ['goods', 'services', 'both'] as const;
export type BusinessSells = (typeof BUSINESS_SELLS)[number];
export const BUSINESS_TASKS = ['credit', 'invoices', 'tax_id', 'suppliers', 'payroll'] as const;
export type BusinessTask = (typeof BUSINESS_TASKS)[number];

export interface PersonalAnswers {
  income: IncomeSource[] | null;
  /** Cada cuánto llega el sueldo. Solo si hay sueldo. */
  payEvery: PayCadence | null;
  spending: SpendingArea[] | null;
}
export interface BusinessAnswers {
  helpers: boolean | null;
  sells: BusinessSells | null;
  does: BusinessTask[] | null;
}
/** Lo que se guarda en el espacio (ajuste `profile`). */
export type Profile = ({ v: 1; use: 'personal' } & PersonalAnswers) | ({ v: 1; use: 'business' } & BusinessAnswers) | { v: 1; use: 'client' };

export type Purpose = 'personal' | 'business' | 'both' | 'accountant';
export interface StartAnswers {
  purpose: Purpose;
  personal: PersonalAnswers;
  business: BusinessAnswers;
}

// ── De las respuestas al perfil ──────────────────────────────────────────────────────

/** Sin repetidos y en el orden de siempre: el perfil no depende del orden en que se tocó. */
const pick = <T extends string>(all: readonly T[], chosen: unknown): T[] | null =>
  Array.isArray(chosen) ? all.filter((x) => (chosen as unknown[]).includes(x)) : null;
const oneOf = <T extends string>(all: readonly T[], value: unknown): T | null => (all as readonly unknown[]).includes(value) ? (value as T) : null;

export function personalProfile(a: Partial<PersonalAnswers> = {}): Profile {
  const income = pick(INCOME_SOURCES, a.income);
  return { v: 1, use: 'personal', income, payEvery: income?.includes('salary') ? oneOf(PAY_CADENCES, a.payEvery) : null, spending: pick(SPENDING_AREAS, a.spending) };
}
export function businessProfile(a: Partial<BusinessAnswers> = {}): Profile {
  return { v: 1, use: 'business', helpers: typeof a.helpers === 'boolean' ? a.helpers : null, sells: oneOf(BUSINESS_SELLS, a.sells), does: pick(BUSINESS_TASKS, a.does) };
}

/** Los espacios que nacen de unas respuestas. Quien lleva cuentas de clientes no crea ninguno: va a Espacios. */
export function profilesOf(a: StartAnswers): Profile[] {
  switch (a.purpose) {
    case 'personal':
      return [personalProfile(a.personal)];
    case 'business':
      return [businessProfile(a.business)];
    case 'both':
      return [personalProfile(a.personal), businessProfile(a.business)];
    case 'accountant':
      return [];
  }
}

/** Lee un perfil guardado. null si no lo es; una respuesta que esta versión no conoce se ignora. */
export function parseProfile(value: unknown): Profile | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (raw['v'] !== 1) return null;
  if (raw['use'] === 'personal') return personalProfile(raw as Partial<PersonalAnswers>);
  if (raw['use'] === 'business') return businessProfile(raw as Partial<BusinessAnswers>);
  return raw['use'] === 'client' ? { v: 1, use: 'client' } : null;
}

// ── Del perfil al plan ───────────────────────────────────────────────────────────────

/** Tarjetas de Inicio que un plan puede pedir. El registro de la app decide cuáles existen ya. */
export type PlanCard =
  | 'payday' | 'money' | 'close_day' | 'attention' | 'upcoming' | 'accounts' | 'movements'
  | 'owed' | 'taxes' | 'budget' | 'goals' | 'subscriptions' | 'small_spend' | 'san';

/** Un fijo que casi seguro hay y del que falta el monto: «Alquiler, pon cuánto». */
export interface FixedSuggestion {
  key: 'salary' | 'pension' | 'housing' | 'power' | 'water' | 'internet' | 'phone' | 'school' | 'payroll';
  kind: 'income' | 'expense';
  /** Clave de su categoría en la plantilla. */
  category: string;
  freq: 'week' | 'month';
  days: number[];
  /** El monto cambia cada vez (luz, agua). */
  estimate: boolean;
}
/** Lo que se ofrece poner a punto en Inicio, además de cuánto hay en cada cuenta y los fijos. */
export type SetupStep = 'card' | 'subscriptions' | 'san' | 'lock';

export interface SpacePlan {
  templateId: 'personal' | 'negocio' | 'despacho';
  modules: PlanModule[];
  /** El cuarto sitio de la barra del móvil. */
  fourth: 'people' | 'analysis';
  /** Tarjetas de Inicio, en orden. */
  home: PlanCard[];
  /** Cuentas de la plantilla con las que se empieza. */
  accounts: string[];
  /** Categorías de la plantilla que no nacen. Lo que no se nombra aquí, sí. */
  without: string[];
  fixed: FixedSuggestion[];
  setup: SetupStep[];
  /** De qué cobro a qué cobro se mira el dinero. */
  period: PayCadence;
}

const PAY_DAYS: Record<PayCadence, Pick<FixedSuggestion, 'freq' | 'days'>> = {
  half_month: { freq: 'month', days: [15, 31] },
  month: { freq: 'month', days: [31] },
  week: { freq: 'week', days: [5] },
};

const monthly = (key: FixedSuggestion['key'], category: string, day: number, opts: { estimate?: boolean; kind?: 'income' } = {}): FixedSuggestion => ({
  key, kind: opts.kind ?? 'expense', category, freq: 'month', days: [day], estimate: opts.estimate ?? false,
});

/** Categoría → la respuesta que la trae. Las que no están aquí nacen siempre. */
const PERSONAL_INCOME: Record<string, IncomeSource> = {
  salario: 'salary', ingresos_extra: 'freelance', remesas: 'remittance', propinas: 'tips', pension: 'pension', mi_negocio: 'business',
};
const PERSONAL_SPENDING: Record<string, SpendingArea> = {
  vivienda: 'housing', servicios: 'power_water', telefono: 'internet_phone', suscripciones: 'subscriptions', vehiculo: 'vehicle', educacion: 'school',
  deudas: 'debt', familia: 'family', salud: 'health', seguro: 'health', restaurantes: 'going_out',
};

const missing = <T extends string>(from: Record<string, T>, chosen: readonly T[] | null): string[] =>
  chosen === null ? [] : Object.entries(from).flatMap(([key, answer]) => (chosen.includes(answer) ? [] : [key]));

function personalPlan(p: PersonalAnswers): SpacePlan {
  const has = (area: SpendingArea) => p.spending?.includes(area) ?? false;
  const salary = p.income?.includes('salary') ?? false;
  const pension = p.income?.includes('pension') ?? false;
  const fixed: FixedSuggestion[] = [];
  if (salary) fixed.push({ key: 'salary', kind: 'income', category: 'salario', estimate: false, ...PAY_DAYS[p.payEvery ?? 'month'] });
  if (pension) fixed.push(monthly('pension', 'pension', 25, { kind: 'income' }));
  if (has('housing')) fixed.push(monthly('housing', 'vivienda', 1));
  if (has('power_water')) fixed.push(monthly('power', 'servicios', 10, { estimate: true }), monthly('water', 'servicios', 10, { estimate: true }));
  if (has('internet_phone')) fixed.push(monthly('internet', 'telefono', 5), monthly('phone', 'telefono', 5));
  if (has('school')) fixed.push(monthly('school', 'educacion', 5));
  const setup: SetupStep[] = [];
  if (has('debt')) setup.push('card');
  if (has('subscriptions')) setup.push('subscriptions');
  if (has('san')) setup.push('san');
  return {
    templateId: 'personal',
    modules: ['budget', 'goals', 'subscriptions', 'small_spend', ...(has('san') ? (['san'] as const) : [])],
    fourth: 'analysis',
    home: [
      salary || pension ? 'payday' : 'money', 'attention', 'upcoming',
      ...(has('san') ? (['san'] as const) : []),
      ...(has('food') || has('going_out') ? (['small_spend'] as const) : []),
      'accounts', 'movements',
    ],
    accounts: ['efectivo', 'cuenta', ...(has('debt') ? ['tarjeta'] : [])],
    without: [...missing(PERSONAL_INCOME, p.income), ...missing(PERSONAL_SPENDING, p.spending)],
    fixed,
    setup,
    period: salary ? (p.payEvery ?? 'month') : 'month',
  };
}

function businessPlan(b: BusinessAnswers): SpacePlan {
  const does = (task: BusinessTask) => b.does?.includes(task) ?? false;
  const without: string[] = [];
  if (b.sells === 'services' && !does('suppliers')) without.push('mercancia');
  if (b.sells === 'goods') without.push('servicios');
  if (b.does !== null) {
    // Fiar y cobrar viven en Personas: como categoría, sumarían dos veces la misma venta.
    without.push('cobros_credito');
    if (!does('payroll') && b.helpers !== true) without.push('nomina');
    if (!does('tax_id')) without.push('impuestos', 'contador');
  }
  const people = b.does === null || does('credit') || does('invoices') || does('suppliers');
  return {
    templateId: 'negocio',
    modules: PLAN_MODULES.filter((m) => (m === 'invoices' && does('invoices')) || (m === 'taxes' && does('tax_id'))),
    fourth: people ? 'people' : 'analysis',
    home: [
      'money',
      ...(b.helpers === true ? (['close_day'] as const) : []),
      'attention',
      ...(people ? (['owed'] as const) : []),
      'upcoming',
      ...(does('tax_id') ? (['taxes'] as const) : []),
      'accounts', 'movements',
    ],
    accounts: ['caja', 'banco'],
    without,
    fixed: does('payroll') ? [{ key: 'payroll', kind: 'expense', category: 'nomina', estimate: false, ...PAY_DAYS.half_month }] : [],
    setup: b.helpers === true ? ['lock'] : [],
    period: 'month',
  };
}

export function planFromProfile(profile: Profile): SpacePlan {
  switch (profile.use) {
    case 'personal':
      return personalPlan(profile);
    case 'business':
      return businessPlan(profile);
    case 'client':
      return {
        templateId: 'despacho',
        modules: ['taxes', 'books'],
        fourth: 'analysis',
        home: ['money', 'attention', 'taxes', 'upcoming', 'accounts', 'movements'],
        accounts: ['banco_operativo', 'tarjeta_empresarial', 'caja_chica'],
        without: [],
        fixed: [],
        setup: [],
        period: 'month',
      };
  }
}

// ── El plan sobre su plantilla ───────────────────────────────────────────────────────

/** La receta usa una cuenta o una opción que no nace. */
function mentionsMissing(filter: TxFilter, accounts: ReadonlySet<string>, without: ReadonlySet<string>): boolean {
  if (filter.accountIds?.some((k) => !accounts.has(k))) return true;
  return filter.fields?.some((c) => c.op === 'any_of' && c.optionIds.some((k) => without.has(k.split('.').at(-1)!))) ?? false;
}

/** La plantilla tal como la pide el plan: menos cuentas y categorías, y sin las vistas que se quedarían cojas. */
export function templateForPlan(file: TemplateFile, plan: SpacePlan): TemplateFile {
  const accounts = new Set(plan.accounts);
  const without = new Set(plan.without);
  return {
    ...file,
    navBar: ['home', 'movements', 'upcoming', plan.fourth],
    accounts: file.accounts.filter((a) => accounts.has(a.key)),
    fields: file.fields.map((f) => (f.role === 'category' && f.options ? { ...f, options: f.options.filter((o) => !without.has(o.key)) } : f)),
    views: file.views.filter((v) => !mentionsMissing((v.recipe as ViewRecipe).filter, accounts, without)),
  };
}

// ── Volver a contestar ───────────────────────────────────────────────────────────────

export interface ProfileChange {
  turnOn: PlanModule[];
  turnOff: PlanModule[];
  /** Categorías de la plantilla que hay que crear. */
  add: string[];
  /** Existen, estaban escondidas y vuelven. */
  show: string[];
  /** Se dejan de ofrecer. Solo las que no se han usado nunca. */
  hide: string[];
  period: PayCadence;
}

/**
 * Qué cambia en un espacio al contestar otra vez. Un módulo solo se mueve si seguía como lo dejó el perfil anterior:
 * lo que se encendió o apagó a mano se queda. `prev` null: el espacio nació sin perfil, así que nada se apaga.
 */
export function profileChange(
  prev: Profile | null,
  next: Profile,
  now: { modules: readonly PlanModule[]; categories: ReadonlyArray<{ key: string; used: boolean; active: boolean }> },
): ProfileChange {
  const before = prev === null ? null : planFromProfile(prev);
  const after = planFromProfile(next);
  const on = (list: readonly PlanModule[], m: PlanModule) => list.includes(m);
  const untouched = (m: PlanModule) => before === null || on(before.modules, m) === on(now.modules, m);
  const known = new Map(now.categories.map((c) => [c.key, c]));
  const wanted = (before?.without ?? []).filter((k) => !after.without.includes(k));
  return {
    turnOn: PLAN_MODULES.filter((m) => on(after.modules, m) && !on(now.modules, m) && untouched(m)),
    turnOff: before === null ? [] : PLAN_MODULES.filter((m) => !on(after.modules, m) && on(now.modules, m) && untouched(m)),
    add: wanted.filter((k) => !known.has(k)),
    show: wanted.filter((k) => known.get(k)?.active === false),
    hide: after.without.filter((k) => !(before?.without ?? []).includes(k) && known.get(k)?.active === true && !known.get(k)!.used),
    period: after.period,
  };
}
