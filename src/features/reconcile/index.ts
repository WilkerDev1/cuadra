// Conciliar: lo que dice el banco frente a lo anotado. Se empieza a mano desde la cuenta o con el archivo desde Traer; la
// mesa y la ya terminada son la misma dirección.
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'reconcile',
  routes: [
    { path: 'cuentas/:accountId/conciliar', scope: 'workspace', presentation: 'sheet', sheetHeight: 'half', titleKey: 'reconciliation.start.title', lazy: () => import('./routes/Start') },
    { path: 'conciliaciones/:statementId', scope: 'workspace', titleKey: 'reconciliation.title', fab: false, lazy: () => import('./routes/Statement') },
    { path: 'conciliaciones/:statementId/emparejar/:lineId', scope: 'workspace', presentation: 'sheet', sheetHeight: 'full', titleKey: 'reconciliation.pair.title', lazy: () => import('./routes/Pair') },
  ],
};
