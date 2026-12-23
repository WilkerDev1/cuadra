// Feature `subscriptions`: lo que se paga por estar suscrito. Pestaña de Por venir, con su módulo.
import { Repeat2 } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'subscriptions',
  flag: 'subscriptions',
  routes: [
    { path: 'por-venir/suscripciones', scope: 'workspace', titleKey: 'subscriptions.title', lazy: () => import('./routes/Subscriptions') },
    { path: 'por-venir/suscripciones/nueva', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'subscriptions.new', lazy: () => import('./routes/NewSubscription') },
    { path: 'por-venir/suscripciones/:scheduleId', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'subscriptions.one', lazy: () => import('./routes/SubscriptionDetail') },
  ],
  nav: [{ id: 'subscriptions', destination: 'upcoming', to: 'por-venir/suscripciones', labelKey: 'subscriptions.title', icon: Repeat2, order: 50 }],
};
