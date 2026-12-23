// Feature `people`: Personas, Deudas y Facturas. Lo que te deben, lo que debes y el papel que se entrega.
import { HandCoins, UsersRound, Wallet } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

const sheet = { scope: 'workspace', presentation: 'sheet' } as const;

export const feature: FeatureModule = {
  id: 'people',
  routes: [
    { path: 'personas', scope: 'workspace', titleKey: 'contacts.title', lazy: () => import('./routes/People') },
    { path: 'personas/nueva', ...sheet, sheetHeight: 'tall', titleKey: 'contacts.new', lazy: () => import('./routes/ContactNew') },
    { path: 'personas/fiar', ...sheet, sheetHeight: 'full', titleKey: 'contacts.charge.title', lazy: () => import('./routes/Charge') },
    { path: 'personas/cobrar', ...sheet, sheetHeight: 'full', titleKey: 'contacts.collect.title', lazy: () => import('./routes/Collect') },
    { path: 'personas/:contactId', ...sheet, sheetHeight: 'full', behind: 'personas', titleKey: 'contacts.one', lazy: () => import('./routes/Contact') },
    { path: 'personas/:contactId/estado', ...sheet, sheetHeight: 'full', titleKey: 'contacts.share', lazy: () => import('./routes/Statement') },
  ],
  nav: [{ id: 'people', destination: 'people', to: 'personas', labelKey: 'contacts.title', icon: UsersRound, order: 10, goKey: 'p' }],
  quickActions: [
    { id: 'charge', labelKey: 'contacts.charge', icon: HandCoins, to: 'personas/fiar', order: 6, shortcut: 'f', tone: 'neutral' },
    { id: 'collect', labelKey: 'contacts.collect', icon: Wallet, to: 'personas/cobrar', order: 7, shortcut: 'c', tone: 'neutral' },
  ],
};
