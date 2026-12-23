// Feature `backup` (P-14 Respaldo, P-15 Ajustes de instalación, Plantillas). Liviano: solo descriptores.
import { LayoutTemplate, Save, SlidersHorizontal } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'backup',
  routes: [
    { path: 'respaldo', scope: 'root', titleKey: 'backup.title', lazy: () => import('./routes/Backup') },
    { path: 'ajustes', scope: 'root', titleKey: 'backup.settings.title', lazy: () => import('./routes/Settings') },
    { path: 'plantillas', scope: 'root', titleKey: 'backup.tpl.title', lazy: () => import('./routes/Templates') },
    { path: 'ajustes/plantilla', scope: 'workspace', titleKey: 'backup.tpl.workspaceTitle', lazy: () => import('./routes/WorkspaceTemplate') },
  ],
  settingsSections: [
    { id: 'backup-backup', scope: 'root', labelKey: 'backup.nav', icon: Save, to: 'respaldo', order: 80 },
    { id: 'backup-template', scope: 'workspace', labelKey: 'backup.tpl.workspaceNav', icon: LayoutTemplate, to: 'ajustes/plantilla', order: 70 },
    { id: 'templates', scope: 'root', labelKey: 'backup.templates.nav', icon: LayoutTemplate, to: 'plantillas', order: 75 },
    { id: 'install', scope: 'root', labelKey: 'common.section.app', icon: SlidersHorizontal, to: 'ajustes', order: 90 },
  ],
};
