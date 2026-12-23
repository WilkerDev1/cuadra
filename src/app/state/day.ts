// El «hoy» que enseña la interfaz. Lo mueve DayWatcher cuando cambia el día: así «Hoy», «ayer» y los periodos se
// vuelven a pintar aunque los datos no cambien. Para escribir, los servicios preguntan la fecha a su propio reloj.
import { create } from 'zustand';
import { systemClock, type IsoDate } from '../../core';

export const useDayStore = create<{ today: IsoDate }>()(() => ({ today: systemClock.today() }));

/** Hoy, en la fecha local de la persona. Vuelve a pintar a medianoche o al volver a la app otro día. */
export function useToday(): IsoDate {
  return useDayStore((s) => s.today);
}
