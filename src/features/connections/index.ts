// Conexiones con otras IA (ARCHITECTURE.md 3.21): qué programas de este equipo pueden leer el libro. Solo en la app de
// escritorio: en el navegador y en Android no hay enlace y la sección no sale.
import { Cable } from 'lucide-react';
import { hasAgentLink } from '../../app/data/agentLink';
import type { FeatureModule } from '../../app/registry/types';
import { useConnectionsValue } from './data';

export const feature: FeatureModule = {
  id: 'connections',
  routes: [
    { path: 'conexiones', scope: 'root', titleKey: 'connections.title', lazy: () => import('./routes/Connections') },
    { path: 'conexiones/:connectionId', scope: 'root', titleKey: 'connections.title', lazy: () => import('./routes/Connection') },
  ],
  settingsSections: [
    { id: 'connections', scope: 'root', group: 'app', labelKey: 'connections.title', wordsKey: 'connections.words', icon: Cable, to: 'conexiones', order: 35, useValue: useConnectionsValue, available: hasAgentLink },
  ],
};
