// Feature `onboarding`: las preguntas del principio (también para «Nuevo espacio»), empezar desde una plantilla y lo que
// queda por poner en Inicio.
import { NotebookPen } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'onboarding',
  routes: [
    { path: 'bienvenida', scope: 'root', titleKey: 'onboarding.title', lazy: () => import('./routes/Start') },
    { path: 'bienvenida/plantillas', scope: 'root', titleKey: 'onboarding.templates', lazy: () => import('./routes/Templates') },
    { path: 'ajustes/uso', scope: 'workspace', titleKey: 'onboarding.use.title', presentation: 'sheet', sheetHeight: 'full', behind: 'ajustes/modulos', lazy: () => import('./routes/Use') },
  ],
  // Se abre desde «Qué lleva», que es donde se decide; buscándola también se llega.
  settingsSections: [{ id: 'use', scope: 'workspace', labelKey: 'onboarding.use.title', wordsKey: 'onboarding.use.words', icon: NotebookPen, to: 'ajustes/uso', order: 25, unlisted: true }],
  homeCards: [{ id: 'setup', titleKey: 'onboarding.setup.title', order: 0, size: 'half', defaultVisible: true, passing: true, lazy: async () => ({ Component: (await import('./components/SetupCard')).SetupCard }) }],
};
