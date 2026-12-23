// Feature `books`: los libros contables que salen de lo anotado (docs/ARCHITECTURE.md 3.11). Pestaña de Análisis, con su módulo.
import { LibraryBig } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

const account = () => import('./routes/CatalogAccount');

export const feature: FeatureModule = {
  id: 'books',
  flag: 'books',
  routes: [
    { path: 'libros', scope: 'workspace', titleKey: 'books.title', lazy: () => import('./routes/Books') },
    { path: 'libros/cuentas/nueva', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'books.chart.new', behind: 'libros?libro=cuentas', lazy: account },
    { path: 'libros/cuentas/:accountId', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'books.chart.one', behind: 'libros?libro=cuentas', lazy: account },
    { path: 'mayor/:accountId', scope: 'workspace', titleKey: 'books.name.ledger', lazy: () => import('./routes/Account') },
    { path: 'asientos/nuevo', scope: 'workspace', presentation: 'sheet', sheetHeight: 'full', titleKey: 'books.adjust.new', behind: 'libros?libro=asientos', lazy: () => import('./routes/NewAdjustment') },
    { path: 'asientos/:entryId', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'books.adjust.one', behind: 'libros?libro=asientos', lazy: () => import('./routes/Adjustment') },
  ],
  nav: [{ id: 'books', destination: 'analysis', to: 'libros', covers: ['mayor', 'asientos'], labelKey: 'books.title', icon: LibraryBig, order: 30, goKey: 'l' }],
};
