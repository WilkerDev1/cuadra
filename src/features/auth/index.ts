// Inicio de sesión local: pantalla de bloqueo y /seguridad (contraseña, clave de recuperación, bloqueo automático).
// Liviano: solo descriptores; las pantallas se cargan con `lazy`.
import { KeyRound } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';
import { useHideAmounts, useSecurityValue } from './settings';

export const feature: FeatureModule = {
  id: 'auth',
  routes: [{ path: 'seguridad', scope: 'root', titleKey: 'auth.settings.title', lazy: () => import('./routes/Security') }],
  settingsSections: [
    { id: 'security', scope: 'root', group: 'app', labelKey: 'auth.nav', wordsKey: 'auth.nav.words', icon: KeyRound, to: 'seguridad', order: 30, useValue: useSecurityValue },
  ],
  settings: [
    { id: 'security.lend', section: 'security', labelKey: 'auth.lend.title', wordsKey: 'auth.lend.words' },
    { id: 'security.password', section: 'security', labelKey: 'auth.password', wordsKey: 'auth.password.words' },
    { id: 'security.hideAmounts', section: 'security', labelKey: 'auth.hideAmounts', hintKey: 'auth.hideAmounts.hint', wordsKey: 'auth.hideAmounts.words', control: { kind: 'switch', use: useHideAmounts } },
    { id: 'security.lock', section: 'security', labelKey: 'auth.settings.autoLockLabel', wordsKey: 'auth.autoLock.words' },
  ],
  lockScreen: { lazy: () => import('./routes/LockScreen'), lent: () => import('./routes/Lent') },
};
