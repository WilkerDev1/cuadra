// Estado y recetas de Informes: funciones puras (sin React ni DOM). La pantalla guarda su configuración en la
// query string para que «atrás» y compartir enlace funcionen (ARCHITECTURE 5.3).
import { isIsoDate, monthRange, PERIOD_PRESETS, resolvePeriod } from '../../core';
import type { Clock, DateRange, Field, Id, IsoDate, IssuedPaper, PeriodPreset, ReportDocument, ReportSection, SavedView, TxFilter, ViewRecipe } from '../../core';
import { formatDayMonth, formatMonthOf } from '../../i18n/format';

export type ReportForm = 'summary' | 'detailed';
export type ReportRecipe = Extract<ViewRecipe, { kind: 'report' }>;

/** Máximo de dimensiones por las que agrupar (DESIGN 10.12). */
export const MAX_GROUPS = 2;

/** Ids de ruta con significado propio; cualquier otro es el id de una vista guardada. */
export const PRESET_IDS = { resumido: 'summary', detallado: 'detailed' } as const satisfies Record<string, ReportForm>;
export type PresetId = keyof typeof PRESET_IDS;

export function isPresetId(id: string | undefined): id is PresetId {
  return id !== undefined && Object.hasOwn(PRESET_IDS, id);
}
export const presetIdOf = (form: ReportForm): PresetId => (form === 'summary' ? 'resumido' : 'detallado');

export interface ReportConfig {
  form: ReportForm;
  period: DateRange;
  /** Vacío = todas las cuentas. */
  accountIds: Id[];
  groupByFieldIds: Id[];
  includeVoided: boolean;
  signature: boolean;
  /** Resto del filtro de una vista guardada (campos, texto, montos…) que esta pantalla no edita pero conserva. */
  rest: Omit<TxFilter, 'period' | 'accountIds'>;
}

export const DEFAULT_PERIOD: DateRange = { preset: 'this_month' };

export function defaultConfig(form: ReportForm): ReportConfig {
  return { form, period: DEFAULT_PERIOD, accountIds: [], groupByFieldIds: [], includeVoided: false, signature: false, rest: {} };
}

/** Periodos que ofrece el selector de la configuración. */
export const REPORT_PERIODS: readonly PeriodPreset[] = [
  'this_month',
  'last_month',
  'this_quarter',
  'last_quarter',
  'this_year',
  'last_year',
  'last_12_months',
  'all',
];

// ── Receta ⇄ configuración ──────────────────────────────────────────────────────────────

/**
 * Receta lista para `reports.build`. `base` es `reports.preset(form, period)`: así las secciones salen del núcleo.
 * Con filtros que esta pantalla no edita (`rest`) se conservan tal cual.
 */
export function configToRecipe(config: ReportConfig, base: ReportRecipe): ReportRecipe {
  const filter: TxFilter = { ...config.rest, period: config.period };
  if (config.accountIds.length > 0) filter.accountIds = [...config.accountIds];
  return {
    ...base,
    form: config.form,
    filter,
    groupByFieldIds: config.groupByFieldIds.slice(0, MAX_GROUPS),
    includeVoided: config.includeVoided,
    signature: config.signature,
  };
}

/** Configuración que representa una vista guardada. Una receta `custom` se lee como detallada si lista movimientos. */
export function recipeToConfig(recipe: ReportRecipe): ReportConfig {
  const { period, accountIds, ...rest } = recipe.filter;
  const form: ReportForm =
    recipe.form === 'custom' ? (recipe.sections.includes('movements') ? 'detailed' : 'summary') : recipe.form;
  return {
    form,
    period: period ?? DEFAULT_PERIOD,
    accountIds: accountIds ?? [],
    groupByFieldIds: recipe.groupByFieldIds.slice(0, MAX_GROUPS),
    includeVoided: recipe.includeVoided,
    signature: recipe.signature || recipe.sections.includes('signature'),
    rest,
  };
}

/** Receta que se guarda como vista: la de `configToRecipe`, conservando las secciones y columnas de la vista de origen. */
export function recipeForSave(config: ReportConfig, base: ReportRecipe, origin?: ReportRecipe): ReportRecipe {
  const recipe = configToRecipe(config, base);
  if (origin === undefined || origin.form === 'custom') return recipe;
  return { ...recipe, columns: origin.columns };
}

// ── Query string ────────────────────────────────────────────────────────────────────────

const csv = (v: string | null): string[] => (v === null || v === '' ? [] : v.split(',').filter((x) => x !== ''));

function parsePeriod(params: URLSearchParams): DateRange | null {
  const preset = params.get('periodo');
  if (preset !== null && (PERIOD_PRESETS as readonly string[]).includes(preset)) return { preset: preset as PeriodPreset };
  const from = params.get('desde');
  const to = params.get('hasta');
  const f = from !== null && isIsoDate(from) ? from : undefined;
  const t = to !== null && isIsoDate(to) ? to : undefined;
  if (f === undefined && t === undefined) return null;
  return { ...(f === undefined ? {} : { from: f }), ...(t === undefined ? {} : { to: t }) };
}

/** Aplica la query string sobre una configuración base (la de la ruta o de la vista guardada). */
export function applyParams(base: ReportConfig, params: URLSearchParams): ReportConfig {
  const forma = params.get('forma');
  const next: ReportConfig = { ...base };
  if (forma === 'resumido') next.form = 'summary';
  else if (forma === 'detallado') next.form = 'detailed';
  const period = parsePeriod(params);
  if (period !== null) next.period = period;
  if (params.has('cuentas')) next.accountIds = csv(params.get('cuentas'));
  if (params.has('agrupar')) next.groupByFieldIds = csv(params.get('agrupar')).slice(0, MAX_GROUPS);
  if (params.has('anulados')) next.includeVoided = params.get('anulados') === '1';
  if (params.has('firma')) next.signature = params.get('firma') === '1';
  return next;
}

/**
 * Query string con TODO lo que difiere de `base`: la URL queda corta mientras no se toca nada y, al compartirla,
 * reproduce el informe aunque la vista guardada cambie después.
 */
export function configToParams(config: ReportConfig, base: ReportConfig): URLSearchParams {
  const p = new URLSearchParams();
  if (config.form !== base.form) p.set('forma', config.form === 'summary' ? 'resumido' : 'detallado');
  if (JSON.stringify(config.period) !== JSON.stringify(base.period)) {
    if ('preset' in config.period) p.set('periodo', config.period.preset);
    else {
      if (config.period.from !== undefined) p.set('desde', config.period.from);
      if (config.period.to !== undefined) p.set('hasta', config.period.to);
    }
  }
  if (config.accountIds.join() !== base.accountIds.join()) p.set('cuentas', config.accountIds.join(','));
  if (config.groupByFieldIds.join() !== base.groupByFieldIds.join()) p.set('agrupar', config.groupByFieldIds.join(','));
  if (config.includeVoided !== base.includeVoided) p.set('anulados', config.includeVoided ? '1' : '0');
  if (config.signature !== base.signature) p.set('firma', config.signature ? '1' : '0');
  return p;
}

/** ¿Dos configuraciones son la misma (para saber si hay cambios por guardar)? */
export function sameConfig(a: ReportConfig, b: ReportConfig): boolean {
  return (
    a.form === b.form &&
    JSON.stringify(a.period) === JSON.stringify(b.period) &&
    a.accountIds.join() === b.accountIds.join() &&
    a.groupByFieldIds.join() === b.groupByFieldIds.join() &&
    a.includeVoided === b.includeVoided &&
    a.signature === b.signature
  );
}

// ── El estante ──────────────────────────────────────────────────────────────────────────

export interface Paper {
  /** Lo que sigue a `/informes/`. */
  path: string;
  config: ReportConfig;
  recipe: ReportRecipe;
  /** Lo guardó la persona, con su nombre. Los demás vienen con la app. */
  view?: SavedView<'report'>;
}

/** Los que siempre están, en su orden. El primero es el que se entrega al empezar un mes: el del anterior. */
const READY: ReadonlyArray<readonly [ReportForm, PeriodPreset]> = [['summary', 'last_month'], ['summary', 'this_month'], ['detailed', 'this_month'], ['summary', 'this_year']];

/** Lo guardado y, detrás, los de siempre que no estén ya guardados. */
export function shelfOf(views: readonly SavedView<'report'>[], preset: (form: ReportForm, period: DateRange) => ReportRecipe, clock: Clock): Paper[] {
  const saved = views.map((view): Paper => ({ path: view.id, view, recipe: view.recipe, config: recipeToConfig(view.recipe) }));
  const ready = READY.map(([form, period]): Paper => {
    const base = defaultConfig(form);
    const config = { ...base, period: { preset: period } };
    const query = configToParams(config, base).toString();
    return { path: `${presetIdOf(form)}${query === '' ? '' : `?${query}`}`, config, recipe: configToRecipe(config, preset(form, config.period)) };
  });
  // El mismo papel con otro nombre: lo repartan por lo que lo repartan, cuenta lo mismo de las mismas fechas, estén
  // dichas como «este mes» o con sus dos días.
  const dates = (c: ReportConfig) => JSON.stringify(resolvePeriod(c.period, clock));
  const covers = (own: ReportConfig, r: ReportConfig) => own.form === r.form && own.accountIds.length === 0 && Object.keys(own.rest).length === 0 && dates(own) === dates(r);
  return [...saved, ...ready.filter((r) => !saved.some((p) => covers(p.config, r.config)))];
}

/**
 * El orden en que tocan: primero el del último periodo que ya terminó, que es el que se entrega ahora, y entre dos que
 * terminan el mismo día, el del periodo más corto. Lo que sigue abierto espera detrás. En lo demás se respeta el orden.
 */
export function byTurn(papers: readonly Paper[], clock: Clock): Paper[] {
  const today = clock.today();
  const dates = new Map(papers.map((p) => [p, resolvePeriod(p.config.period, clock)]));
  const closed = (p: Paper) => {
    const to = dates.get(p)!.to;
    return to !== null && to < today ? to : '';
  };
  const from = (p: Paper) => dates.get(p)!.from ?? '';
  return [...papers].sort((a, b) => closed(b).localeCompare(closed(a)) || (closed(a) === '' ? 0 : from(b).localeCompare(from(a))));
}

/** De cuándo es, para leerlo de lejos: «nov» y 2026, «T3» y 2026, «2026». Unas fechas sueltas van cortas. */
export type Span = 'month' | 'quarter' | 'year' | 'other';
export function whenOf(range: DateRange, clock: Clock): { span: Span; big: string; small: string } | null {
  const { from, to } = resolvePeriod(range, clock);
  if (from === null || to === null) return null;
  const year = from.slice(0, 4);
  const month = Number(from.slice(5, 7));
  const whole = from.endsWith('-01') && monthRange(to.slice(0, 7)).to === to;
  const months = (Number(to.slice(0, 4)) - Number(year)) * 12 + Number(to.slice(5, 7)) - month + 1;
  if (whole && months === 1) return { span: 'month', big: formatMonthOf(from.slice(0, 7), from, { short: true }), small: year };
  if (whole && months === 3 && month % 3 === 1) return { span: 'quarter', big: `T${Math.ceil(month / 3)}`, small: year };
  if (whole && months === 12 && month === 1) return { span: 'year', big: year, small: '' };
  return { span: 'other', big: shortDay(from), small: `${shortDay(to)} ${to.slice(0, 4)}` };
}
const shortDay = (iso: IsoDate) => formatDayMonth(iso);

/** Lo que hace falta para la portada: sin movimientos, que en un año son miles y no se leen en pequeño. */
export function coverRecipe(recipe: ReportRecipe): ReportRecipe {
  return { ...recipe, sections: recipe.sections.filter((s) => s === 'header' || s === 'statement' || s === 'by_account' || s === 'by_field'), includeVoided: false };
}

/** Cómo se llama el papel que se entrega. Lo que se dejó fuera va en el nombre: solo con Caja es otro papel. */
export function issueTitle(heading: string, doc: ReportDocument): string {
  return [`${heading} ${doc.meta.workspaceName} ${doc.meta.period.label}`, ...filterLines(doc.meta.filterDescription)].join(' · ');
}
/** La última vez que se entregó ese mismo papel. Vienen del más nuevo al más viejo. */
export const deliveredOf = (issued: readonly IssuedPaper[] | undefined, title: string): IssuedPaper | undefined => issued?.find((p) => !p.books && p.title === title);

// ── Piezas del documento ────────────────────────────────────────────────────────────────

/** Lo útil de la hoja, sin márgenes (rem). Lo que no quepa ahí va en renglones y no en columnas. */
export const SHEET_REM = 43;

/** Cuántos caracteres ocupa la cifra más larga, con sus paréntesis: de eso depende el ancho de su columna. */
export function longestAmount(minors: Iterable<number>, minorDigits: number): number {
  let top = 0;
  let below = false;
  for (const m of minors) {
    top = Math.max(top, Math.abs(m));
    below ||= m < 0;
  }
  const format = new Intl.NumberFormat('en-US', { minimumFractionDigits: minorDigits, maximumFractionDigits: minorDigits });
  return format.format(top / 10 ** minorDigits).length + (below ? 2 : 0);
}

/** El ancho de una columna de cifras, en rem. Desde nueve cifras la hoja escribe más pequeño (`big`). */
export const amountRem = (chars: number, big: boolean): number => Math.max(4.5, Math.round((chars * (big ? 0.44 : 0.5) + 0.75) * 4) / 4);
/** Con cifras de nueve dígitos o más. */
export const isBig = (chars: number): boolean => chars > 13;

/** Campos por los que se puede agrupar: listas activas. */
export function groupableFields(fields: readonly Field[]): Field[] {
  return fields.filter((f) => f.type === 'list' && f.active).sort((a, b) => a.sortOrder - b.sortOrder);
}

/** Alterna un id en una lista con tope; al llegar al tope no añade más. */
export function toggleLimited(list: readonly Id[], id: Id, max: number): Id[] {
  if (list.includes(id)) return list.filter((x) => x !== id);
  return list.length >= max ? [...list] : [...list, id];
}

/** Líneas del filtro que merecen salir en la cabecera (el periodo ya tiene su propia línea). */
export function filterLines(lines: readonly string[]): string[] {
  return lines.filter((l) => !l.startsWith('Periodo:'));
}

export const hasSection = (recipe: ReportRecipe, section: ReportSection): boolean => recipe.sections.includes(section);

/** Une nombres con «y»: «Categoría y Centro». */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} y ${names.at(-1) ?? ''}`;
}

/** Minúscula inicial para nombres de campo a media frase («por categoría»); respeta siglas («CxC»). */
export function lowerFirst(text: string): string {
  const word = text.split(' ')[0] ?? '';
  if (word === '' || word === word.toLowerCase() || word.slice(1) !== word.slice(1).toLowerCase()) return text;
  return word.charAt(0).toLowerCase() + text.slice(1);
}

/** Parte filas ordenadas por mes de su fecha (`AAAA-MM`), conservando el orden de entrada. */
export function chunkByMonth<R extends { date: string }>(rows: readonly R[]): Array<{ month: string; rows: R[] }> {
  const out: Array<{ month: string; rows: R[] }> = [];
  for (const r of rows) {
    const month = r.date.slice(0, 7);
    const last = out.at(-1);
    if (last !== undefined && last.month === month) last.rows.push(r);
    else out.push({ month, rows: [r] });
  }
  return out;
}

interface RunningRow {
  accountId: string;
  direction: 'in' | 'out';
  amountMinor: number;
  runningMinor: number | null;
}

/**
 * Saldo corrido por cuenta cuando el núcleo no lo dio (varias cuentas). Parte del saldo previo al periodo de cada
 * cuenta y suma sus movimientos en el orden recibido. Solo se acepta si cuadra con el saldo final de cada cuenta
 * (con filtros por texto, campos o montos no cuadra y se queda sin saldo, como antes).
 */
export function withRunningBalances<R extends RunningRow>(
  rows: readonly R[],
  lines: ReadonlyArray<{ account: { id: string }; periodOpeningMinor: number; closingMinor: number }>,
): R[] | null {
  if (rows.length === 0 || rows.some((r) => r.runningMinor !== null)) return null;
  const balance = new Map(lines.map((l) => [l.account.id, l.periodOpeningMinor]));
  const out: R[] = [];
  for (const r of rows) {
    const prev = balance.get(r.accountId);
    if (prev === undefined) return null;
    const next = prev + (r.direction === 'in' ? r.amountMinor : -r.amountMinor);
    balance.set(r.accountId, next);
    out.push({ ...r, runningMinor: next });
  }
  const seen = new Set(rows.map((r) => r.accountId));
  for (const l of lines) {
    const end = seen.has(l.account.id) ? balance.get(l.account.id) : l.periodOpeningMinor;
    if (end !== l.closingMinor) return null;
  }
  return out;
}
