// Feature `import`: traer lo que ya se tiene de otro sitio. Liviano: solo descriptores.
import { FileUp } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'import',
  // Con «Impuestos» apagado no se proponen ni se guardan.
  uses: ['taxes'],
  routes: [{ path: 'importar', scope: 'workspace', presentation: 'task', titleKey: 'import.title', lazy: () => import('./routes/Import') }],
  settingsSections: [{ id: 'import', scope: 'workspace', group: 'carry', labelKey: 'import.title', wordsKey: 'import.words', icon: FileUp, to: 'importar', order: 10 }],
};
