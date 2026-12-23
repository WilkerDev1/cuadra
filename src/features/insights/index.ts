// Resumen configurable (P-10, DESIGN 10.11). Liviano: solo descriptores; la pantalla carga con `lazy`.
import { ChartColumnBig } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'insights',
  uses: ['small_spend'],
  routes: [
    { path: 'resumen', scope: 'workspace', titleKey: 'insights.title', lazy: () => import('./routes/Summary') },
    { path: 'resumen/hormiga', scope: 'workspace', presentation: 'sheet', sheetHeight: 'half', titleKey: 'insights.small.title', lazy: () => import('./routes/SmallCap') },
    { path: 'resumen/hormiga/:groupKey', scope: 'workspace', presentation: 'sheet', titleKey: 'insights.small.title', lazy: () => import('./routes/SmallGroup') },
  ],
  homeCards: [
    { id: 'small_spend', titleKey: 'insights.small.title', order: 60, size: 'full', defaultVisible: false, flag: 'small_spend', lazy: async () => ({ Component: (await import('./components/SmallSpend')).SmallSpendCard }) },
  ],
  nav: [
    { id: 'insights', destination: 'analysis', to: 'resumen', labelKey: 'insights.nav', icon: ChartColumnBig, order: 10, goKey: 'r' },
  ],
};
