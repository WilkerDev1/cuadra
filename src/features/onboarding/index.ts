// Feature `onboarding`: las preguntas del principio (también para «Nuevo espacio»), empezar desde una plantilla y lo que
// queda por poner en Inicio.
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'onboarding',
  routes: [
    { path: 'bienvenida', scope: 'root', titleKey: 'onboarding.title', lazy: () => import('./routes/Start') },
    { path: 'bienvenida/plantillas', scope: 'root', titleKey: 'onboarding.templates', lazy: () => import('./routes/Templates') },
  ],
  homeCards: [{ id: 'setup', titleKey: 'onboarding.setup.title', order: 0, size: 'full', defaultVisible: true, lazy: async () => ({ Component: (await import('./components/SetupCard')).SetupCard }) }],
};
