// Inicio del espacio (DESIGN §10.3): el saldo, siempre, y debajo las tarjetas que cada feature aporta y el espacio elige.
// El orden de partida es el de `order`; los ids son los que nombran las plantillas y los perfiles (`home.cards`).
import { House, ListChecks } from 'lucide-react';
import type { FeatureModule, FeatureRoute } from '../../app/registry/types';

/** La pantalla y las tarjetas de siempre, a la vez. Lo demás lo trae quien lo lleve puesto. */
const open: FeatureRoute['lazy'] = async () => {
  const [route, { loadHomeCards }] = await Promise.all([import('./routes/Home'), import('../../app/registry/homeCard')]);
  await loadHomeCards((feature.homeCards ?? []).filter((c) => c.defaultVisible));
  return route;
};

export const feature: FeatureModule = {
  id: 'home',
  routes: [
    { path: '', scope: 'workspace', titleKey: 'home.title', lazy: open },
    { path: 'hasta-cobrar', scope: 'workspace', presentation: 'sheet', titleKey: 'home.payday.title', behind: '', lazy: () => import('./routes/Payday') },
    { path: 'pendientes', scope: 'workspace', titleKey: 'attention.title', lazy: () => import('./routes/Pending') },
  ],
  nav: [
    { id: 'home', destination: 'home', to: '', labelKey: 'home.title', icon: House, order: 10, goKey: 'i' },
    // Se llega desde su tarjeta de Inicio, desde Buscar y desde la puerta del espacio: no es una pestaña.
    { id: 'pending', destination: 'home', to: 'pendientes', labelKey: 'attention.title', icon: ListChecks, order: 20, within: 'home' },
  ],
  homeCards: [
    { id: 'balance', titleKey: 'home.balance.label', order: 0, size: 'full', defaultVisible: true, pinned: true, lazy: () => import('./cards/Balance') },
    // En el móvil ocupa la pizarra del saldo; en el panel, el primer sitio de la columna estrecha.
    { id: 'payday', titleKey: 'home.payday.title', order: 10, size: 'half', defaultVisible: true, in: ['personal'], lazy: () => import('./cards/Payday') },
    { id: 'attention', titleKey: 'attention.title', order: 15, size: 'half', defaultVisible: true, lazy: () => import('./cards/Attention') },
    { id: 'month', titleKey: 'home.kpi.month', order: 20, size: 'full', defaultVisible: true, lazy: () => import('./cards/Month') },
    { id: 'flow', titleKey: 'home.card.flow', order: 30, size: 'full', defaultVisible: true, wide: true, lazy: () => import('./cards/Flow') },
    { id: 'breakdown', titleKey: 'home.card.breakdown', order: 40, size: 'full', defaultVisible: true, wide: true, lazy: () => import('./cards/Split') },
    { id: 'accounts', titleKey: 'home.accounts.title', order: 60, size: 'half', defaultVisible: true, lazy: () => import('./cards/Accounts') },
    { id: 'movements', titleKey: 'home.recent.title', order: 70, size: 'half', defaultVisible: true, lazy: () => import('./cards/Movements') },
  ],
};
