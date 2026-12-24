// Del SummaryResult del núcleo a lo que dibujan la gráfica y la tabla. Puro; montos siempre enteros en unidad
// menor (las proporciones de pantalla y los porcentajes son flotantes, nunca dinero).
import { groupFilter } from '../../../core';
import type { Clock, Field, GroupBy, PeriodUnit, SummaryGroup, TxFilter } from '../../../core';
import { movementsHref as sharedMovementsHref } from '../../../app/data/txFilterUrl';
import type { Measure } from './state';

export type Flows = Pick<SummaryGroup, 'inMinor' | 'outMinor' | 'netMinor' | 'count'>;

export function measureOf(g: Flows, m: Measure): number {
  switch (m) {
    case 'in':
      return g.inMinor;
    case 'out':
      return g.outMinor;
    case 'net':
      return g.netMinor;
    case 'count':
      return g.count;
  }
}

export interface Point {
  /** Clave del grupo (null = «Sin valor»). */
  key: string | null;
  /** Clave estable para React y el foco. */
  id: string;
  label: string;
  value: number;
  /** Valor del periodo anterior: en el tiempo, el del mismo sitio (`samePlace`); en dimensiones, el de la misma clave. */
  prev: number | null;
  group: SummaryGroup;
}

/**
 * El grupo anterior que ocupa el mismo sitio en el tiempo: el primero con el primero, el día 1 con el día 1. Entre años,
 * los días van por fecha: con un 29 de febrero por medio, contar desde el principio los corre uno desde marzo.
 */
function samePlace(groups: readonly SummaryGroup[], prev: readonly SummaryGroup[], unit: PeriodUnit): (g: SummaryGroup, i: number) => SummaryGroup | undefined {
  const [first, before] = [groups[0]?.key ?? '', prev[0]?.key ?? ''];
  if (unit !== 'day' || first === before || first.slice(4) !== before.slice(4)) return (_, i) => prev[i];
  const years = Number(first.slice(0, 4)) - Number(before.slice(0, 4));
  const byDay = new Map(prev.map((g) => [g.key, g]));
  return ({ key }) => (key === null ? undefined : byDay.get(`${String(Number(key.slice(0, 4)) - years).padStart(4, '0')}${key.slice(4)}`));
}

/** `unit`: en qué va el tiempo, o `null` si se agrupa por otra cosa. */
export function buildPoints(groups: readonly SummaryGroup[], measure: Measure, prev: readonly SummaryGroup[] | null, unit: PeriodUnit | null): Point[] {
  const byKey = new Map((prev ?? []).map((g) => [g.key, g]));
  const time = unit !== null;
  const find = prev === null ? () => undefined : time ? samePlace(groups, prev, unit) : (g: SummaryGroup) => byKey.get(g.key);
  return groups.map((g, i) => {
    // En el tiempo, lo que aún no ha llegado, o un 29 de febrero sin pareja, no tiene con qué compararse.
    const p = find(g, i);
    return {
      key: g.key,
      id: g.key ?? '∅',
      label: g.label,
      value: measureOf(g, measure),
      prev: prev === null || (time && p === undefined) ? null : p === undefined ? 0 : measureOf(p, measure),
      group: g,
    };
  });
}

/** Suma de los grupos (I-13: coincide con los totales del filtro). */
export function sumGroups(groups: readonly Flows[]): Flows {
  let inMinor = 0;
  let outMinor = 0;
  let count = 0;
  for (const g of groups) {
    inMinor += g.inMinor;
    outMinor += g.outMinor;
    count += g.count;
  }
  return { inMinor, outMinor, netMinor: inMinor - outMinor, count };
}

/**
 * Total del periodo anterior. Sale de SUS grupos, no de los puntos: una categoría sin movimientos ahora, o los días de
 * más de un mes más largo, no tienen punto con el que alinearse y faltarían en la comparación.
 */
export function previousTotal(prev: readonly SummaryGroup[] | null, measure: Measure): number | null {
  return prev === null ? null : measureOf(sumGroups(prev), measure);
}

/** Variación: diferencia entera y proporción (null si el anterior es 0). */
export function change(cur: number, prev: number): { diff: number; ratio: number | null } {
  return { diff: cur - prev, ratio: prev === 0 ? null : (cur - prev) / Math.abs(prev) };
}

/** Lo que se iba juntando en cada paso. */
export function cumulative(values: readonly number[]): number[] {
  let acc = 0;
  return values.map((v) => (acc += v));
}

// ── Etiquetas cortas de periodo ──────────────────────────────────────────────────────

const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/**
 * Rótulo corto para el eje: mes «nov» (con el año en enero y en el primero: «ene 26»), día y semana «24 mar»,
 * trimestre «T4 26», año «2026». `first` = es la primera etiqueta visible.
 */
export function shortPeriodLabel(key: string | null, unit: 'day' | 'week' | 'month' | 'quarter' | 'year', first: boolean): string {
  if (key === null) return '';
  const yy = key.slice(2, 4);
  switch (unit) {
    case 'year':
      return key;
    case 'quarter':
      return `T${key.slice(6)} ${yy}`;
    case 'month': {
      const m = MONTHS_SHORT[Number(key.slice(5, 7)) - 1] ?? key;
      return first || key.endsWith('-01') ? `${m} ${yy}` : m;
    }
    case 'day':
    case 'week':
      return `${Number(key.slice(8, 10))} ${MONTHS_SHORT[Number(key.slice(5, 7)) - 1] ?? ''}`;
  }
}

// ── Filas de la tabla ────────────────────────────────────────────────────────────────

export interface TableRow {
  id: string;
  depth: 0 | 1;
  group: SummaryGroup;
  parent: SummaryGroup | null;
  prev: number | null;
}

/** Grupos con sus subgrupos debajo (segunda agrupación). Los subgrupos vacíos no se listan. */
export function tableRows(points: readonly Point[]): TableRow[] {
  const rows: TableRow[] = [];
  for (const p of points) {
    rows.push({ id: p.id, depth: 0, group: p.group, parent: null, prev: p.prev });
    for (const s of p.group.split ?? []) {
      if (s.count === 0) continue;
      rows.push({ id: `${p.id}/${s.key ?? '∅'}`, depth: 1, group: s, parent: p.group, prev: null });
    }
  }
  return rows;
}

/** Tope de filas que la tabla pinta de una vez; más allá, «Mostrar más» (un resumen por día de todo el historial
 *  son más de mil grupos y decenas de miles de nodos). */
export const TABLE_ROW_BUDGET = 240;

export interface TableWindow {
  rows: TableRow[];
  /** Grupos (de primer nivel) que quedan fuera. */
  hiddenGroups: number;
  totalGroups: number;
}

/**
 * Ventana de filas: grupos enteros (con sus subgrupos) hasta `budget` filas; siempre al menos un grupo. En el tiempo
 * (`fromEnd`) se toman los más recientes —el final— y se conserva el orden cronológico; en dimensiones, los primeros.
 */
export function tableWindow(rows: readonly TableRow[], budget: number, fromEnd: boolean): TableWindow {
  const blocks: TableRow[][] = [];
  for (const r of rows) {
    if (r.depth === 0 || blocks.length === 0) blocks.push([r]);
    else blocks[blocks.length - 1]?.push(r);
  }
  const order = fromEnd ? [...blocks].reverse() : blocks;
  const taken: TableRow[][] = [];
  let n = 0;
  for (const b of order) {
    if (taken.length > 0 && n + b.length > budget) break;
    taken.push(b);
    n += b.length;
  }
  if (fromEnd) taken.reverse();
  return { rows: taken.flat(), hiddenGroups: blocks.length - taken.length, totalGroups: blocks.length };
}

// ── Enlace a Movimientos ─────────────────────────────────────────────────────────────

function fieldTypeOf(g: GroupBy, fields: readonly Field[]) {
  if (g.by !== 'field') return {};
  const f = fields.find((x) => x.id === g.fieldId);
  return f === undefined ? {} : { fieldType: f.type };
}

/** Filtro de los movimientos que forman un grupo (y subgrupo, si hay segunda agrupación). */
export function groupTxFilter(
  base: TxFilter,
  groupBy: GroupBy,
  key: string | null,
  ctx: { fields: readonly Field[]; clock?: Clock },
  sub?: { split: GroupBy; key: string | null },
): TxFilter {
  const clockOpt = ctx.clock === undefined ? {} : { clock: ctx.clock };
  const first = groupFilter(base, groupBy, key, { ...clockOpt, ...fieldTypeOf(groupBy, ctx.fields) });
  return sub === undefined ? first : groupFilter(first, sub.split, sub.key, { ...clockOpt, ...fieldTypeOf(sub.split, ctx.fields) });
}

/** Enlace a Movimientos con el filtro del grupo (formato compartido de app/data/txFilterUrl). */
export function movementsHref(workspaceId: string, filter: TxFilter): string {
  return sharedMovementsHref(workspaceId, filter);
}
