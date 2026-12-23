// Cuentas: saldos, tendencia, orden manual, archivo y saldo inicial (DESIGN §10.4).
import { Landmark } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'accounts',
  routes: [{ path: 'cuentas', scope: 'workspace', titleKey: 'accounts.title', lazy: () => import('./routes/Accounts') }],
  nav: [
    { id: 'accounts', destination: 'accounts', to: 'cuentas', labelKey: 'accounts.nav', icon: Landmark, order: 10, goKey: 'c' },
  ],
};
