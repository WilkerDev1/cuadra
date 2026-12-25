// Feature `share`: partir una cuenta con alguien. Se llega desde «Anotar».
import { Split } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'share',
  routes: [{ path: 'partir', scope: 'workspace', presentation: 'sheet', sheetHeight: 'full', titleKey: 'share.title', behind: '', lazy: () => import('./routes/ShareBill') }],
  quickActions: [{ id: 'share', labelKey: 'share.title', icon: Split, tone: 'neutral', to: 'partir', order: 6 }],
};
