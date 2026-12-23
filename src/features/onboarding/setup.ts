import type { Id, SetupTask } from '../../core';

/** A dónde lleva cada cosa que no es un monto. */
export const SCREEN_OF: Record<Exclude<SetupTask['kind'], 'opening' | 'fixed'>, (ws: Id, accountId: Id | null) => string> = {
  card: (ws, accountId) => `/e/${ws}/cuentas/${accountId ?? ''}/corte`,
  subscriptions: (ws) => `/e/${ws}/por-venir/suscripciones`,
  san: (ws) => `/e/${ws}/personas/sanes/nuevo`,
  lock: () => '/seguridad',
};
