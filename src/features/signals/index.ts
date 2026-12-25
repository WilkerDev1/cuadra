// Señales: lo que conviene mirar, con lo que se vio delante, y «Está bien» para dejarlo contestado.
import { Eye } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'signals',
  routes: [
    { path: 'senales', scope: 'workspace', titleKey: 'signals.title', lazy: () => import('./routes/Signals') },
    { path: 'senales/:signalId', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'signals.one', behind: 'senales', lazy: () => import('./routes/Signal') },
  ],
  nav: [{ id: 'signals', destination: 'control', to: 'senales', labelKey: 'signals.title', icon: Eye, order: 20 }],
};
