// El reloj de un espacio: el de siempre, y además cómo cuenta sus meses y sus semanas (Ajustes → Períodos). Con él,
// «este mes» es el mismo en Inicio, en los listados, en los resúmenes y en los informes.
import { CALENDAR, type PeriodRules } from '../dates';
import type { Clock, SqlExecutor } from '../ports';
import type { DateRange, Id, PeriodPreset } from '../types';
import { WORKSPACE_SETTINGS_SPEC } from './settings';

/** De los ajustes guardados a las reglas. Lo que falte o no valga, por el calendario. */
export function rulesOf(saved: Readonly<Record<string, unknown>>): PeriodRules {
  const monthStart = saved['period.monthStart'];
  const weekStart = saved['period.weekStart'];
  return {
    monthStart: WORKSPACE_SETTINGS_SPEC['period.monthStart'].valid(monthStart) ? monthStart : CALENDAR.monthStart,
    weekStart: WORKSPACE_SETTINGS_SPEC['period.weekStart'].valid(weekStart) ? weekStart : CALENDAR.weekStart,
  };
}

/** Las reglas de un espacio dentro de otra consulta: `scope` es la columna con su id. Se lee con `rulesFrom`. */
export const rulesSql = (scope: string): string =>
  `(SELECT json_group_object(p.key, json(p.value)) FROM settings p WHERE p.scope_id = ${scope} AND p.key IN ('period.monthStart', 'period.weekStart'))`;

export const rulesFrom = (json: unknown): PeriodRules => rulesOf(typeof json === 'string' ? (JSON.parse(json) as Record<string, unknown>) : {});

export interface SpaceClock extends Clock {
  readonly rules: PeriodRules;
}
export const withRules = (clock: Clock, rules: PeriodRules): SpaceClock => ({ now: () => clock.now(), today: () => clock.today(), rules });

export async function spaceClock(exec: SqlExecutor, clock: Clock, workspaceId: Id): Promise<SpaceClock> {
  const row = await exec.get<{ rules: string }>(`SELECT ${rulesSql(':ws')} AS rules`, { ws: workspaceId });
  return withRules(clock, rulesFrom(row?.rules));
}

const FIXED: readonly PeriodPreset[] = ['today', 'last_30_days', 'all'];
/** ¿Depende este periodo de cómo cuenta el espacio? Si no, no hace falta preguntarlo. */
export const isRuled = (period: DateRange | undefined): boolean => period !== undefined && 'preset' in period && !FIXED.includes(period.preset);
