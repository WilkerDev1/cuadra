// «Hasta que cobres» en la columna estrecha del panel. En el móvil la misma cifra ocupa la pizarra (`cards/Balance`).
import type { HomeCardProps } from '../../../app/registry/types';
import { PaydayPanel, usePayday } from '../components/Payday';
import '../home.css';

export function Component({ layout }: HomeCardProps) {
  const payday = usePayday();
  return layout === 'narrow' || payday == null ? null : <PaydayPanel payday={payday} />;
}
