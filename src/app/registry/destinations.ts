// Los ocho destinos de la navegación. Aquí solo viven el orden, el nombre y el icono: lo que hay dentro lo registran
// las features (`nav: [{ destination: 'control', … }]`). Un destino sin secciones no se enseña.
import { CalendarClock, ChartColumnBig, House, Landmark, ReceiptText, Settings, ShieldCheck, UsersRound, type LucideIcon } from 'lucide-react';
import type { DestinationId } from './types';

export interface DestinationDef {
  id: DestinationId;
  labelKey: string;
  icon: LucideIcon;
  /** Parámetros de la dirección que sus pestañas se pasan una a otra: el periodo de Análisis. */
  carries?: readonly string[];
}

export const DESTINATIONS: readonly DestinationDef[] = [
  { id: 'home', labelKey: 'common.dest.home', icon: House },
  { id: 'movements', labelKey: 'common.dest.movements', icon: ReceiptText },
  { id: 'upcoming', labelKey: 'common.dest.upcoming', icon: CalendarClock },
  { id: 'accounts', labelKey: 'common.dest.accounts', icon: Landmark },
  { id: 'people', labelKey: 'common.dest.people', icon: UsersRound },
  { id: 'analysis', labelKey: 'common.dest.analysis', icon: ChartColumnBig, carries: ['periodo'] },
  { id: 'control', labelKey: 'common.dest.control', icon: ShieldCheck },
  { id: 'settings', labelKey: 'common.dest.settings', icon: Settings },
];

/** Los cuatro primeros sitios de la barra del móvil si la plantilla del espacio no dice otros (`navBar`). */
export const DEFAULT_NAV_BAR: readonly DestinationId[] = ['home', 'movements', 'upcoming', 'analysis'];
