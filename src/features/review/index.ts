// El contador y su cliente: abrir el archivo del otro, devolver cambios y preguntar por un movimiento.
import { FolderInput, MessageCircleQuestion } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'review',
  routes: [
    { path: 'abrir', scope: 'root', titleKey: 'review.open.title', lazy: () => import('./routes/OpenFile') },
    { path: 'devolver', scope: 'workspace', titleKey: 'review.return.title', fab: false, lazy: () => import('./routes/Return') },
    { path: 'preguntas', scope: 'workspace', titleKey: 'review.questions.title', fab: false, lazy: () => import('./routes/Questions') },
    { path: 'preguntar', scope: 'workspace', presentation: 'sheet', sheetHeight: 'half', behind: 'movimientos', titleKey: 'review.ask.title', lazy: () => import('./routes/Ask') },
  ],
  nav: [{ id: 'questions', destination: 'control', to: 'preguntas', labelKey: 'review.questions.title', icon: MessageCircleQuestion, order: 40, goKey: 'p' }],
  settingsSections: [{ id: 'review-open', scope: 'root', labelKey: 'review.open.title', icon: FolderInput, to: 'abrir', order: 78 }],
};
