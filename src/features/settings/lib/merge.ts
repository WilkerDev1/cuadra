// Fusión de opciones de una lista: a qué opciones se puede fusionar y cuál se propone.
import type { Cuadra, FieldOption, Id, TxFilter } from '../../../core';

/** Destinos válidos: las demás opciones activas del mismo campo. */
export function mergeCandidates(options: readonly FieldOption[], sourceId: string): FieldOption[] {
  return options.filter((o) => o.active && o.id !== sourceId);
}

/**
 * Destino propuesto: la parecida más cercana si es candidata (el núcleo ya las ordena de más a menos parecida);
 * si no, la primera candidata. `null` si no hay a dónde fusionar.
 */
export function defaultMergeTarget(candidates: readonly FieldOption[], similar: readonly FieldOption[]): string | null {
  const ids = new Set(candidates.map((c) => c.id));
  const near = similar.find((s) => ids.has(s.id));
  return near?.id ?? candidates[0]?.id ?? null;
}

/**
 * Lo que haría fusionar esta opción, anulados incluidos: `moved` pasa al destino; `kept` es de periodos cerrados, conserva
 * su nombre y se suma con el destino. Mismas cuentas que devuelve `mergeOptions`.
 */
export async function mergePreview(c: Pick<Cuadra, 'queries' | 'closings'>, workspaceId: Id, option: Pick<FieldOption, 'id' | 'fieldId'>): Promise<{ moved: number; kept: number }> {
  const filter: TxFilter = { status: 'all', fields: [{ fieldId: option.fieldId, op: 'any_of', optionIds: [option.id] }] };
  const closing = await c.closings.current(workspaceId);
  const total = (await c.queries.totals(workspaceId, filter)).count;
  const kept = closing === null ? 0 : (await c.queries.totals(workspaceId, { ...filter, period: { to: closing.throughDate } })).count;
  return { moved: total - kept, kept };
}
