// Feature `sans`: el san (la cuota de cada ronda y la mano de cada quien). Sección de Personas, con su módulo.
import { RotateCw } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'sans',
  flag: 'san',
  routes: [
    { path: 'personas/sanes', scope: 'workspace', titleKey: 'sans.title', lazy: () => import('./routes/Sans') },
    { path: 'personas/sanes/nuevo', scope: 'workspace', presentation: 'sheet', sheetHeight: 'full', titleKey: 'sans.new', lazy: () => import('./routes/NewSan') },
    { path: 'personas/sanes/:sanId', scope: 'workspace', presentation: 'sheet', sheetHeight: 'full', behind: 'personas/sanes', titleKey: 'sans.one', lazy: () => import('./routes/San') },
    { path: 'personas/sanes/:sanId/ronda/:round', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'sans.round', lazy: () => import('./routes/Round') },
    { path: 'personas/sanes/:sanId/numeros', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'sans.numbers', lazy: () => import('./routes/Numbers') },
  ],
  nav: [{ id: 'sans', destination: 'people', to: 'personas/sanes', labelKey: 'sans.title', icon: RotateCw, order: 50 }],
};
