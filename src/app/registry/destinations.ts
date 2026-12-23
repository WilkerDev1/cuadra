// Los siete destinos de la navegación. Aquí solo viven el orden, el nombre y el icono: lo que hay dentro lo registran
// las features (`nav: [{ destination: 'control', … }]`). Un destino sin secciones no se enseña.
import { CalendarClock, ChartColumnBig, House, Landmark, ReceiptText, Settings, ShieldCheck, type LucideIcon } from 'lucide-react';
import type { DestinationId } from './types';

export interface DestinationDef {
  id: DestinationId;
  labelKey: string;
  icon: LucideIcon;
}

export const DESTINATIONS: readonly DestinationDef[] = [
  { id: 'home', labelKey: 'common.dest.home', icon: House },
  { id: 'movements', labelKey: 'common.dest.movements', icon: ReceiptText },
  { id: 'upcoming', labelKey: 'common.dest.upcoming', icon: CalendarClock },
  { id: 'analysis', labelKey: 'common.dest.analysis', icon: ChartColumnBig },
  { id: 'accounts', labelKey: 'common.dest.accounts', icon: Landmark },
  { id: 'control', labelKey: 'common.dest.control', icon: ShieldCheck },
  { id: 'settings', labelKey: 'common.dest.settings', icon: Settings },
];
