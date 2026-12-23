// Libro: movimientos del espacio, libro de una cuenta, detalle con historial y lotes (DESIGN §10.5, §10.10).
import { Layers, Rows3 } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'ledger',
  routes: [
    { path: 'movimientos', scope: 'workspace', titleKey: 'ledger.title', lazy: () => import('./routes/Movements') },
    { path: 'cuentas/:accountId', scope: 'workspace', titleKey: 'ledger.account.title', lazy: () => import('./routes/AccountLedger') },
    { path: 'cuentas/:accountId/corte', scope: 'workspace', presentation: 'sheet', sheetHeight: 'half', titleKey: 'ledger.card.title', lazy: () => import('./routes/CardTerms') },
    {
      path: 'movimientos/:txId',
      scope: 'workspace',
      presentation: 'sheet',
      titleKey: 'ledger.detail.title',
      lazy: () => import('./routes/TransactionDetail'),
    },
    {
      path: 'movimientos/:txId/dividir',
      scope: 'workspace',
      presentation: 'sheet',
      titleKey: 'ledger.split.title',
      behind: 'movimientos',
      lazy: () => import('./routes/SplitMovement'),
    },
    { path: 'cambiar', scope: 'workspace', presentation: 'sheet', behind: 'movimientos', titleKey: 'ledger.bulk.title', lazy: () => import('./routes/BulkChange') },
    { path: 'lotes', scope: 'workspace', titleKey: 'ledger.batches.title', lazy: () => import('./routes/Batches') },
    { path: 'lotes/:batchId', scope: 'workspace', titleKey: 'ledger.batch.title', lazy: () => import('./routes/BatchDetail') },
  ],
  nav: [
    { id: 'movements', destination: 'movements', to: 'movimientos', labelKey: 'ledger.nav', icon: Rows3, order: 10, goKey: 'm' },
    { id: 'batches', destination: 'movements', to: 'lotes', labelKey: 'ledger.batches.title', tab: false, icon: Layers, order: 30 },
  ],
};
