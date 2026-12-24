// Lo que propone cada IA, junto, y lo que hizo por su cuenta. Se llega desde Pendientes, desde la franja y desde Conexiones.
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'assistant',
  routes: [
    { path: 'asistente/propuestas/:who', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'assistant.title', behind: 'pendientes', lazy: () => import('./routes/Proposals') },
    { path: 'asistente/hecho/:who', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'assistant.did', behind: 'pendientes', lazy: () => import('./routes/Did') },
  ],
};
