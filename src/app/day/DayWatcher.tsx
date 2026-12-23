import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { systemClock } from '../../core';
import { holdStill } from '../../ui';
import { useAuth } from '../data/auth';
import { useCuadra } from '../data/CuadraProvider';
import { queryDefs } from '../data/queryDefs';
import { useDayStore } from '../state/day';
import { readsSettled } from './quiet';
import { watchDay, type DayWatch } from './watchDay';

/**
 * Lleva la app al día nuevo: cambia el «hoy» de la interfaz, vuelve a leer lo que depende de la fecha y registra los
 * fijos automáticos vencidos de cada espacio activo, también al abrir. No pinta nada.
 */
export function DayWatcher(): null {
  const cuadra = useCuadra();
  const client = useQueryClient();
  const auth = useAuth();
  const open = auth.ready && !auth.mustLock;
  const watch = useRef<DayWatch | null>(null);

  useEffect(() => {
    const mine = watchDay({
      clock: systemClock,
      page: window,
      onDayChange: (today) => {
        const release = holdStill();
        useDayStore.setState({ today });
        void client.invalidateQueries().finally(release);
      },
      activeWorkspaces: async () => {
        await readsSettled(client);
        // La misma consulta (y caché) que el selector de espacios: suma el libro entero, no se pide dos veces.
        const def = queryDefs.workspaces();
        const list = await client.fetchQuery({ queryKey: def.key, queryFn: () => def.fn(cuadra), meta: { tables: def.tables } });
        return list.map((w) => w.id);
      },
      runDue: async (id) => {
        const release = holdStill();
        try {
          await cuadra.schedules.runDue(id);
          await readsSettled(client);
        } finally {
          release();
        }
      },
      onError: (error) => console.error('[cuadra] no se registró lo vencido', error),
    });
    watch.current = mine;
    const off = cuadra.subscribe((e) => {
      if (e.reason === 'backup.restore') mine.bookReplaced();
      else if (e.tables.includes('workspaces')) mine.spacesChanged();
    });
    return () => {
      off();
      mine.stop();
      watch.current = null;
    };
  }, [cuadra, client]);

  useEffect(() => watch.current?.setOpen(open), [open, cuadra, client]);
  return null;
}
