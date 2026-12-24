// Cuentas: la lista, la página de cada una y cómo se comprueba, contando o conciliando.
import { Landmark } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'accounts',
  routes: [
    { path: 'cuentas', scope: 'workspace', titleKey: 'accounts.title', lazy: () => import('./routes/Accounts') },
    { path: 'cuentas/nueva', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'accounts.form.new', lazy: () => import('./routes/AccountForm') },
    { path: 'cuentas/:accountId', scope: 'workspace', titleKey: 'accounts.one', lazy: () => import('./routes/Account') },
    { path: 'cuentas/:accountId/editar', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'accounts.form.edit', lazy: () => import('./routes/AccountForm') },
    { path: 'cuentas/:accountId/corte', scope: 'workspace', presentation: 'sheet', sheetHeight: 'half', titleKey: 'accounts.action.terms', lazy: () => import('./routes/CardTerms') },
    { path: 'cuentas/:accountId/comprobaciones', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'accounts.checks.title', lazy: () => import('./routes/Checks') },
    { path: 'cuentas/:accountId/contar', scope: 'workspace', presentation: 'task', titleKey: 'cash.title', lazy: () => import('./routes/Count') },
    { path: 'arqueos/:countId', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'cash.one', behind: 'cuentas', lazy: () => import('./routes/CountDetail') },
  ],
  nav: [
    { id: 'accounts', destination: 'accounts', to: 'cuentas', labelKey: 'accounts.nav', icon: Landmark, order: 10, goKey: 'c', covers: ['conciliaciones'] },
  ],
  // Ordenar y archivar se hace en la propia lista: quien lo busca en Ajustes llega aquí.
  settingsSections: [{ id: 'accounts', scope: 'workspace', labelKey: 'accounts.nav', wordsKey: 'accounts.words', icon: Landmark, to: 'cuentas', order: 110, unlisted: true }],
};
