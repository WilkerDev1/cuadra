// Generador determinista de datos de ejemplo (ARCHITECTURE.md 6). Sin DOM ni E/S: devuelve un plan puro
// que services/demo.ts traduce a ids y escribe.
import { isIsoDate } from '../dates';
import { DomainError } from '../errors';
import { withExtras } from './extras';
import { withUpcoming } from './upcoming';
import { planColmado } from './colmado';
import { planDespacho } from './despacho';
import { planIglesia } from './iglesia';
import { planPersonal } from './personal';
import { DEMO_MONTHS, DEMO_SEED, type DemoPlan, type DemoProfileId, type PlanOptions } from './plan';
import { isDemoProfileId } from './profiles';

export * from './plan';
export * from './profiles';
export { createRng, mulberry32, percentOf, roundToUnit, type Rng } from './prng';

/** Plan completo de un perfil: misma semilla y misma ancla → mismo plan. */
export function planDemo(profile: DemoProfileId, opts: Partial<PlanOptions> & { anchor: string }): DemoPlan {
  if (!isDemoProfileId(profile)) throw new DomainError('not_found', { entity: 'demo_profile', profile });
  if (!isIsoDate(opts.anchor)) throw new DomainError('invalid_date', { date: opts.anchor });
  const months = opts.months ?? DEMO_MONTHS;
  if (!Number.isInteger(months) || months < 2 || months > 36) throw new RangeError(`meses de demo inválidos: ${months}`);
  const full: PlanOptions = { seed: opts.seed ?? DEMO_SEED, anchor: opts.anchor, months };
  return withExtras(withUpcoming(PLANNERS[profile](full)));
}

const PLANNERS: Record<DemoProfileId, (opts: PlanOptions) => DemoPlan> = { colmado: planColmado, despacho: planDespacho, personal: planPersonal, iglesia: planIglesia };
