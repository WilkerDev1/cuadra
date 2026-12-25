// Cerrar el mes: qué falta, el cierre y los anteriores.
import { BookLock } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'closing',
  routes: [
    { path: 'cierres', scope: 'workspace', titleKey: 'closing.title', lazy: () => import('./routes/Closings') },
    { path: 'cierres/:closingId', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'closing.one', behind: 'cierres', lazy: () => import('./routes/Closing') },
  ],
  nav: [{ id: 'closings', destination: 'control', to: 'cierres', labelKey: 'closing.title', icon: BookLock, order: 10 }],
};
