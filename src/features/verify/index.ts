// Verificar el libro: que lo anotado no cambió por fuera, su código para el papel y la comprobación de un papel.
import { BadgeCheck } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'verify',
  routes: [{ path: 'verificar', scope: 'workspace', titleKey: 'verify.name', lazy: () => import('./routes/Verify') }],
  nav: [{ id: 'verify', destination: 'control', to: 'verificar', labelKey: 'verify.title', icon: BadgeCheck, order: 30 }],
};
