// Feature `taxes`: qué toca presentar este mes, cuánto sale y qué falta (docs/ARCHITECTURE.md 3.16). Pestaña de Análisis,
// con su módulo. Cuadra prepara; quien presenta es la persona, en la Oficina Virtual.
import { Percent } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';
import { useProfileValue } from './settingsValue';

export const feature: FeatureModule = {
  id: 'taxes',
  flag: 'taxes',
  routes: [
    { path: 'impuestos', scope: 'workspace', titleKey: 'taxes.title', fab: false, lazy: () => import('./routes/Month') },
    { path: 'impuestos/datos', scope: 'workspace', presentation: 'sheet', sheetHeight: 'full', titleKey: 'taxes.profile.title', behind: 'impuestos', lazy: () => import('./routes/NewProfile') },
    { path: 'impuestos/arreglar', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'taxes.fix.title', behind: 'impuestos', lazy: () => import('./routes/Fix') },
    { path: 'impuestos/detras/:figure', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'taxes.behind.title', behind: 'impuestos', lazy: () => import('./routes/Behind') },
    { path: 'impuestos/presentado/:key', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'taxes.file.mark', behind: 'impuestos', lazy: () => import('./routes/File') },
    { path: 'impuestos/comprobante/:id', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'taxes.voucher.data', behind: 'impuestos', lazy: () => import('./routes/Paper') },
    { path: 'impuestos/tarjeta', scope: 'workspace', presentation: 'sheet', titleKey: 'taxes.card.title', behind: 'impuestos', lazy: () => import('./routes/Card') },
    { path: 'impuestos/:form', scope: 'workspace', titleKey: 'taxes.title', fab: false, lazy: () => import('./routes/Form') },
    { path: 'ajustes/impuestos', scope: 'workspace', titleKey: 'taxes.settings', lazy: () => import('./routes/Settings') },
    { path: 'ajustes/impuestos/tipos', scope: 'workspace', titleKey: 'taxes.types.title', lazy: () => import('./routes/Types') },
    { path: 'ajustes/impuestos/comprobantes', scope: 'workspace', titleKey: 'taxes.seq.title', lazy: () => import('./routes/Sequences') },
    { path: 'ajustes/impuestos/comprobantes/nuevo', scope: 'workspace', presentation: 'sheet', titleKey: 'taxes.seq.add', behind: 'ajustes/impuestos/comprobantes', lazy: () => import('./routes/NewSequence') },
    { path: 'ajustes/impuestos/comprobantes/anular', scope: 'workspace', presentation: 'sheet', titleKey: 'taxes.unused.title', behind: 'ajustes/impuestos/comprobantes', lazy: () => import('./routes/VoidUnused') },
  ],
  nav: [{ id: 'taxes', destination: 'analysis', to: 'impuestos', labelKey: 'taxes.title', icon: Percent, order: 40, goKey: 't' }],
  settingsSections: [
    { id: 'taxes', scope: 'workspace', labelKey: 'taxes.settings', wordsKey: 'taxes.settings.words', icon: Percent, to: 'ajustes/impuestos', order: 85, useValue: useProfileValue },
  ],
};
