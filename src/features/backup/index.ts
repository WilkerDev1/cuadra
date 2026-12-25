// Feature `backup`: respaldo y restauración, y plantillas. Liviano: solo descriptores y lo que enseña la lista de Ajustes.
import { LayoutTemplate, PackagePlus, Save } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';
import { useBackupValue, useReminder } from './settings';

export const feature: FeatureModule = {
  id: 'backup',
  routes: [
    { path: 'respaldo', scope: 'root', titleKey: 'backup.title', lazy: () => import('./routes/Backup') },
    { path: 'plantillas', scope: 'root', titleKey: 'backup.tpl.importTitle', lazy: () => import('./routes/Templates') },
    { path: 'ajustes/plantilla', scope: 'workspace', titleKey: 'backup.tpl.nav', lazy: () => import('./routes/WorkspaceTemplate') },
  ],
  settingsSections: [
    { id: 'template', scope: 'workspace', labelKey: 'backup.tpl.nav', wordsKey: 'backup.tpl.words', icon: LayoutTemplate, to: 'ajustes/plantilla', order: 90 },
    { id: 'template-import', scope: 'root', group: 'carry', labelKey: 'backup.tpl.importTitle', wordsKey: 'backup.tpl.importWords', icon: PackagePlus, to: 'plantillas', order: 50, unlisted: true },
    { id: 'backup', scope: 'root', group: 'carry', labelKey: 'backup.nav', wordsKey: 'backup.words', icon: Save, to: 'respaldo', order: 20, useValue: useBackupValue },
  ],
  settings: [
    { id: 'backup.restore', section: 'backup', labelKey: 'backup.restore.title', wordsKey: 'backup.restore.words' },
    {
      id: 'backup.reminder', section: 'backup', labelKey: 'backup.reminder', wordsKey: 'backup.reminder.words',
      control: { kind: 'choice', use: useReminder, options: ['7', '15', '30', '90'].map((value) => ({ value, labelKey: `backup.reminder.${value}` })), otherKey: 'backup.reminder.other' },
    },
  ],
};
