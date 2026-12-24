// Estado del Resumen: de cuándo, qué se cuenta, repartido por qué, por dónde se ha entrado y con qué filtros.
// Vive en la dirección y se guarda como receta `summary` (vistas guardadas).
// Todo es puro y sin React: se prueba en state.test.ts.
import { isIsoDate, PERIOD_PRESETS } from '../../../core';
import { decodeTxFilter, encodeBase64Url } from '../../../app/data/txFilterUrl';
import type { DateRange, Field, GroupBy, PeriodPreset, TxFilter, ViewRecipe } from '../../../core';

export type Measure = 'in' | 'out' | 'net' | 'count';
/** `auto`: el que toca según lo que se pregunta. `road`: cómo se fue sumando, día a día, contra el periodo anterior. */
export type Drawing = 'auto' | 'road';
export type TimeUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';
export type SummaryRecipe = Extract<ViewRecipe, { kind: 'summary' }>;

/** Filtros combinables (el periodo va aparte). */
export type Filters = Pick<TxFilter, 'accountIds' | 'kinds' | 'fields' | 'text'>;

/** Una parte por la que se entró: «Regalos», del reparto por categoría. */
export interface Step {
  groupBy: GroupBy;
  /** `null`: lo que no la lleva puesta. */
  key: string | null;
}

export interface SummaryState {
  period: DateRange;
  /** Repartido por qué. `null`: ya no se reparte más, se ven los movimientos. */
  groupBy: GroupBy | null;
  split: GroupBy | null;
  measure: Measure;
  drawing: Drawing;
  /** De fuera adentro. */
  path: Step[];
  filters: Filters;
}

export const MEASURES: readonly Measure[] = ['in', 'out', 'net', 'count'];
export const TIME_UNITS: readonly TimeUnit[] = ['day', 'week', 'month', 'quarter', 'year'];
export const SUMMARY_PRESETS: readonly PeriodPreset[] = [
  'this_month',
  'last_month',
  'this_quarter',
  'last_quarter',
  'this_year',
  'last_year',
  'last_12_months',
  'all',
];

const BY_MONTH: GroupBy = { by: 'period', unit: 'month' };

export const isTime = (g: GroupBy | null): g is Extract<GroupBy, { by: 'period' }> => g !== null && g.by === 'period';

/** Hasta este día del mes, el que se mira es el que acaba de terminar: del nuevo todavía no hay qué decir. */
const FRESH = 3;

export interface Opening {
  /** El campo de la categoría, si el espacio tiene uno. */
  categoryId: string | undefined;
  /** Un negocio pregunta primero si ganó o perdió; una casa, en qué se le fue. */
  sells: boolean;
  today: string;
  /** El espacio cuenta sus meses desde este día. */
  monthStart?: number;
}

/** Con qué se abre: la pregunta de casi todos, contestada. */
export function openingState({ categoryId, sells, today, monthStart = 1 }: Opening): SummaryState {
  const day = Number(today.slice(8)) - monthStart + 1;
  return {
    period: { preset: day >= 1 && day <= FRESH ? 'last_month' : 'this_month' },
    groupBy: categoryId === undefined ? BY_MONTH : { by: 'field', fieldId: categoryId },
    split: null,
    measure: sells ? 'net' : 'out',
    drawing: 'auto',
    path: [],
    filters: {},
  };
}

// ── Claves de agrupación (URL y selects) ─────────────────────────────────────────────

const UNIT_PARAM: Record<TimeUnit, string> = { day: 'dia', week: 'semana', month: 'mes', quarter: 'trimestre', year: 'ano' };
const PARAM_UNIT = Object.fromEntries(Object.entries(UNIT_PARAM).map(([k, v]) => [v, k])) as Record<string, TimeUnit>;

export function groupParam(g: GroupBy): string {
  switch (g.by) {
    case 'period':
      return UNIT_PARAM[g.unit];
    case 'account':
      return 'cuenta';
    case 'kind':
      return 'tipo';
    case 'field':
      return `campo:${g.fieldId}`;
  }
}

export function parseGroupParam(s: string | null): GroupBy | null {
  if (s === null || s === '') return null;
  const unit = PARAM_UNIT[s];
  if (unit !== undefined) return { by: 'period', unit };
  if (s === 'cuenta') return { by: 'account' };
  if (s === 'tipo') return { by: 'kind' };
  if (s.startsWith('campo:') && s.length > 6) return { by: 'field', fieldId: s.slice(6) };
  return null;
}

export const sameGroup = (a: GroupBy | null, b: GroupBy | null): boolean =>
  (a === null ? '' : groupParam(a)) === (b === null ? '' : groupParam(b));

/** «Ya no se reparte más». */
const LEAF = 'nada';
/** Un paso: «campo:<id>~<clave>», y sin clave lo que no la lleva. */
const stepParam = (s: Step): string => `${groupParam(s.groupBy)}~${s.key === null ? '' : encodeURIComponent(s.key)}`;
function parsePath(value: string | null): Step[] {
  return (value ?? '').split(',').flatMap((part): Step[] => {
    const cut = part.lastIndexOf('~');
    const groupBy = parseGroupParam(cut < 0 ? null : part.slice(0, cut));
    if (groupBy === null || isTime(groupBy)) return [];
    try {
      const key = decodeURIComponent(part.slice(cut + 1));
      return [{ groupBy, key: key === '' ? null : key }];
    } catch {
      return [];
    }
  });
}

// ── Normalización ────────────────────────────────────────────────────────────────────

export interface NormalizeResult {
  state: SummaryState;
  /** Ids de campos que la agrupación pedía y ya no existen. */
  missingFields: string[];
}

/**
 * Deja el estado coherente: agrupación por un campo inexistente → por mes (y se avisa); segunda agrupación igual a la
 * primera o de tiempo sobre tiempo → sin segunda; un paso por un campo que ya no está corta el camino ahí.
 * `fields` = campos del espacio (incluye inactivos); `undefined` mientras cargan (no se toca nada).
 */
export function normalizeState(s: SummaryState, fields: readonly Pick<Field, 'id'>[] | undefined): NormalizeResult {
  const missingFields: string[] = [];
  const known = (g: GroupBy | null): boolean => {
    if (g === null || g.by !== 'field' || fields === undefined) return true;
    if (fields.some((f) => f.id === g.fieldId)) return true;
    missingFields.push(g.fieldId);
    return false;
  };
  const cut = s.path.findIndex((p) => !known(p.groupBy));
  const path = cut < 0 ? s.path : s.path.slice(0, cut);
  // Sin haber entrado en nada, siempre se reparte.
  const groupBy = known(s.groupBy) && (s.groupBy !== null || path.length > 0) ? s.groupBy : BY_MONTH;
  let split = s.split;
  if (split !== null && (!known(split) || groupBy === null || sameGroup(split, groupBy) || (isTime(split) && isTime(groupBy)))) split = null;
  return { state: { ...s, groupBy, split, path }, missingFields };
}

// ── Filtros ↔ base64url ──────────────────────────────────────────────────────────────

/** Quita lo vacío para que dos filtros iguales den la misma cadena. */
export function cleanFilters(f: Filters): Filters {
  const out: Filters = {};
  if (f.accountIds !== undefined && f.accountIds.length > 0) out.accountIds = [...f.accountIds];
  if (f.kinds !== undefined && f.kinds.length > 0) out.kinds = [...f.kinds];
  if (f.fields !== undefined && f.fields.length > 0) out.fields = f.fields.map((c) => ({ ...c }));
  if (f.text !== undefined && f.text.trim() !== '') out.text = f.text;
  return out;
}

export const hasFilters = (f: Filters): boolean => Object.keys(cleanFilters(f)).length > 0;

/** Filtros de la propia pantalla → parámetro `f` (base64url de JSON, el mismo formato que Movimientos). */
export function encodeFilter(filter: TxFilter): string {
  return encodeBase64Url(JSON.stringify(filter));
}

/** Parámetro `f` → TxFilter con forma válida (la comprueba el núcleo), o `null`. */
export const decodeFilter = decodeTxFilter;

// ── Periodo ↔ parámetro ──────────────────────────────────────────────────────────────

export function periodParam(p: DateRange): string {
  return 'preset' in p ? p.preset : `${p.from ?? ''}..${p.to ?? ''}`;
}

export function parsePeriodParam(s: string | null): DateRange | null {
  if (s === null || s === '') return null;
  if ((PERIOD_PRESETS as readonly string[]).includes(s)) return { preset: s as PeriodPreset };
  const m = /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/.exec(s);
  if (m === null) return null;
  const [, from, to] = m;
  if ((from !== undefined && !isIsoDate(from)) || (to !== undefined && !isIsoDate(to))) return null;
  if (from === undefined && to === undefined) return null;
  if (from !== undefined && to !== undefined && from > to) return null;
  return { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
}

// ── Estado ↔ query string ────────────────────────────────────────────────────────────

const MEASURE_PARAM: Record<Measure, string> = { in: 'entradas', out: 'salidas', net: 'neto', count: 'conteo' };
const ROAD = 'camino';
const invert = <K extends string>(r: Record<K, string>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [v, k])) as Record<string, K>;
const PARAM_MEASURE = invert(MEASURE_PARAM);

/** Con `vista=tabla`, o `como=tabla` si además hay una vista guardada abierta, las columnas en lugar del dibujo. */
export const TABLE = 'tabla';

/** Lo que trae la URL (solo las claves presentes y válidas). `luego=` vacío = sin segunda agrupación. */
export function parseParams(sp: URLSearchParams): { viewId: string | null; table: boolean; patch: Partial<SummaryState> } {
  const patch: Partial<SummaryState> = {};
  const period = parsePeriodParam(sp.get('periodo'));
  if (period !== null) patch.period = period;
  const groupBy = parseGroupParam(sp.get('por'));
  if (groupBy !== null || sp.get('por') === LEAF) patch.groupBy = groupBy;
  if (sp.has('luego')) patch.split = parseGroupParam(sp.get('luego'));
  const measure = PARAM_MEASURE[sp.get('medida') ?? ''];
  if (measure !== undefined) patch.measure = measure;
  if (sp.has('grafica')) patch.drawing = sp.get('grafica') === ROAD ? 'road' : 'auto';
  if (sp.has('dentro')) patch.path = parsePath(sp.get('dentro'));
  if (sp.has('f')) {
    const f = decodeFilter(sp.get('f'));
    if (f !== null) patch.filters = cleanFilters(f);
  }
  const viewId = sp.get('vista');
  return { viewId: viewId === null || viewId === '' || viewId === TABLE ? null : viewId, table: viewId === TABLE || sp.get('como') === TABLE, patch };
}

/** Estado completo → query string (orden fijo: dos estados iguales dan la misma cadena). */
export function toParams(s: SummaryState, viewId: string | null, table = false): URLSearchParams {
  const sp = new URLSearchParams();
  if (viewId !== null) sp.set('vista', viewId);
  if (table) sp.set(viewId === null ? 'vista' : 'como', TABLE);
  sp.set('periodo', periodParam(s.period));
  if (s.path.length > 0) sp.set('dentro', s.path.map(stepParam).join(','));
  sp.set('por', s.groupBy === null ? LEAF : groupParam(s.groupBy));
  sp.set('luego', s.split === null ? '' : groupParam(s.split));
  sp.set('medida', MEASURE_PARAM[s.measure]);
  if (s.drawing === 'road') sp.set('grafica', ROAD);
  const f = cleanFilters(s.filters);
  if (Object.keys(f).length > 0) sp.set('f', encodeFilter(f));
  return sp;
}

export function sameState(a: SummaryState, b: SummaryState): boolean {
  return toParams(a, null).toString() === toParams(b, null).toString();
}

export function mergeState(base: SummaryState, patch: Partial<SummaryState>): SummaryState {
  return { ...base, ...patch };
}

// ── Estado ↔ receta guardada ─────────────────────────────────────────────────────────

/**
 * La receta del núcleo solo conoce `measure: in|out|both|net` y `chart: bars|donut|line|table`. Lo que el Resumen
 * añade (el conteo, el camino) viaja en la clave extra `insights`, que el núcleo conserva tal cual; la parte estándar
 * queda con el valor más parecido para que otros lectores la entiendan. Una vista guarda lo que se reparte, no por dónde
 * se había entrado: eso pasa a ser un filtro.
 */
interface InsightsExtra {
  measure: Measure;
  drawing: Drawing;
}

function readExtra(recipe: SummaryRecipe): Partial<InsightsExtra> {
  const x = (recipe as SummaryRecipe & { insights?: unknown }).insights;
  if (typeof x !== 'object' || x === null) return {};
  const o = x as Record<string, unknown>;
  return {
    ...(MEASURES.includes(o['measure'] as Measure) ? { measure: o['measure'] as Measure } : {}),
    ...(o['drawing'] === 'road' ? { drawing: 'road' as const } : {}),
  };
}

export function fromRecipe(recipe: SummaryRecipe): SummaryState {
  const extra = readExtra(recipe);
  const { period, accountIds, fields, text } = recipe.filter;
  const measure = extra.measure ?? (recipe.measure === 'both' ? 'net' : recipe.measure);
  // «Salidas, y solo las salidas»: la cifra ya lo dice, y sin el filtro las otras dos no mienten.
  const only = recipe.filter.kinds?.length === 1 ? recipe.filter.kinds[0] : undefined;
  const kinds = only !== undefined && only === { in: 'income', out: 'expense', net: '', count: '' }[measure] ? undefined : recipe.filter.kinds;
  return {
    period: period ?? { preset: 'all' },
    groupBy: recipe.groupBy,
    split: recipe.split ?? null,
    measure,
    drawing: extra.drawing ?? 'auto',
    path: [],
    filters: cleanFilters({
      ...(accountIds === undefined ? {} : { accountIds }),
      ...(kinds === undefined ? {} : { kinds }),
      ...(fields === undefined ? {} : { fields }),
      ...(text === undefined ? {} : { text }),
    }),
  };
}

/** `within`: el filtro de lo que se ve, con el camino ya dentro (`stateFilter`). */
export function toRecipe(s: SummaryState, within: TxFilter = stateFilter(s)): SummaryRecipe {
  return {
    v: 1 as const,
    kind: 'summary' as const,
    filter: { ...within, period: s.period },
    groupBy: s.groupBy ?? BY_MONTH,
    ...(s.split === null ? {} : { split: s.split }),
    measure: s.measure === 'count' ? ('both' as const) : s.measure,
    chart: isTime(s.groupBy) ? ('line' as const) : ('bars' as const),
    insights: { measure: s.measure, drawing: s.drawing } satisfies InsightsExtra,
  } as SummaryRecipe;
}

/** El TxFilter del estado, sin el camino (`look.within` se lo añade). */
export function stateFilter(s: SummaryState): TxFilter {
  return { ...cleanFilters(s.filters), period: s.period };
}

