// La lista de Fijos: en qué grupo va cada uno y en qué orden.
import { addDays, normalizeSearch, type IsoDate, type ScheduleRule, type ScheduleView } from '../../../core';

export type FixedGroupId = 'expense' | 'income' | 'transfer' | 'paused' | 'ended';
export interface FixedGroup {
  id: FixedGroupId;
  items: ScheduleView[];
}

export const groupIdOf = (s: Pick<ScheduleView, 'status' | 'kind'>): FixedGroupId => (s.status === 'paused' ? 'paused' : s.status === 'active' ? s.kind : 'ended');
/** Por lo que pesa al mes: cuándo toca cada cosa ya lo dice la Agenda. Lo de una sola vez, detrás y por su fecha. */
const order = (a: ScheduleView, b: ScheduleView): number => b.monthlyMinor - a.monthlyMinor || (a.next?.date ?? '9').localeCompare(b.next?.date ?? '9') || a.description.localeCompare(b.description, 'es');

export function groupFixed(list: readonly ScheduleView[]): FixedGroup[] {
  return (['expense', 'income', 'transfer', 'paused', 'ended'] as const).flatMap((id) => {
    const items = list.filter((s) => groupIdOf(s) === id).sort(order);
    return items.length === 0 ? [] : [{ id, items }];
  });
}

/** Una vez al mes: lo que cuesta y lo que pesa al mes son lo mismo, y no se dice dos veces. */
export const isMonthly = (s: Pick<ScheduleView, 'amountMinor' | 'monthlyMinor'>): boolean => s.amountMinor === s.monthlyMinor;

/** En pausa o terminado: ya no le toca nada. */
export const resting = (s: Pick<ScheduleView, 'status'>): boolean => s.status !== 'active';

/** Los días del mes en que cae, si es de los que se dicen por su día («cada 15 y último»). */
export const monthDays = (rule: Pick<ScheduleView['rule'], 'freq' | 'every' | 'days'>): readonly number[] | null => (rule.freq === 'month' && rule.every === 1 && rule.days !== null && rule.days.length > 0 ? rule.days : null);

const PERIOD = { day: 1, week: 7, month: 31, year: 366 } as const;
/** «Cada día 5» ya dice cuándo es la próxima; «Cada 2 meses, el 5», no. Ni la que aún no ha empezado. */
export const saysWhen = (rule: Pick<ScheduleRule, 'freq' | 'every'>, next: IsoDate, today: IsoDate): boolean => rule.every === 1 && next <= addDays(today, PERIOD[rule.freq]);

/** Cuántos se ofrecen a quitar: más, y deja de ser una decisión. */
const CUTTABLE = 8;
/** Lo que se paga porque hace falta. */
const NEEDED = /\b(alquiler|renta|hipoteca|condominio|mantenimiento|edificio|casa|local|luz|electricidad|edesur|edenorte|edeeste|agua|gas|colegio|escuela|universidad|guarderia|matricula|nomina|sueldos?|impuestos?|itbis|isr|tss|marbete|medicinas?|pension|seguros?|prestamos?|cuotas?|suplidor(es)?|proveedor(es)?)\b/;
/**
 * Lo que se prueba a cortar: las suscripciones, de más a menos peso, y luego lo demás que sale. Una deuda no se deja de pagar
 * porque sí, lo que cae una sola vez ya no se repite, y nadie apaga la casa ni la escuela.
 */
export function cuttable(list: readonly ScheduleView[], subscriptions: ReadonlySet<string>, most = CUTTABLE): ScheduleView[] {
  return list
    .filter((s) => groupIdOf(s) === 'expense' && s.debtId === null && s.monthlyMinor > 0 && (subscriptions.has(s.id) || !NEEDED.test(normalizeSearch(s.description))))
    .sort((a, b) => Number(subscriptions.has(b.id)) - Number(subscriptions.has(a.id)) || order(a, b))
    .slice(0, most);
}
