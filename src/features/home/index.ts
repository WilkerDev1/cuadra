// Inicio del espacio (DESIGN §10.3, PLAN «Panel de escritorio»): panel propio en escritorio e inicio propio en móvil.
import { House } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'home',
  routes: [
    { path: '', scope: 'workspace', titleKey: 'home.title', lazy: () => import('./routes/Home') },
    { path: 'hasta-cobrar', scope: 'workspace', presentation: 'sheet', titleKey: 'home.payday.title', behind: '', lazy: () => import('./routes/Payday') },
  ],
  // En el móvil ocupa la pizarra; en escritorio, el primer sitio de la columna.
  homeCards: [{ id: 'payday', titleKey: 'home.payday.title', order: 5, size: 'full', defaultVisible: true, lazy: async () => ({ Component: (await import('./components/Payday')).PaydayCard }) }],
  nav: [{ id: 'home', destination: 'home', to: '', labelKey: 'home.title', icon: House, order: 10, goKey: 'i' }],
};
