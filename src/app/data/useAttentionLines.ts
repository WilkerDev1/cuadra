// Lo pendiente en este espacio, listo para pintar. Lo leen la tarjeta de Inicio y la pantalla de Pendientes: las
// mismas líneas y el mismo número.
import { useMemo } from 'react';
import { isWaiting, type AttentionItem, type IsoDate, type OccurrenceRef, type ScheduleAgendaItem } from '../../core';
import { useDestinations } from '../registry/hooks';
import { resolveTo } from '../registry/links';
import { useToday } from '../state/day';
import { attentionLines, postable, waitingLines, type AttentionLine, type Landing } from './attention';
import { useCurrency, useWorkspaceId } from './hooks';
import { queryDefs } from './queryDefs';
import { useCuadraMutation } from './useCuadraMutation';
import { useCuadraQuery } from './useCuadraQuery';

export interface Pending {
  lines: AttentionLine[];
  /** Lo que se pospuso y aún no vuelve. */
  later: AttentionLine[];
  /** Lo que cuenta la insignia. */
  waiting: number;
}

/** `data` vacía mientras lee. Si falla, `isError`. */
export function useAttentionLines(): { data: Pending | undefined; isError: boolean; refetch: () => void } {
  const ws = useWorkspaceId();
  const today = useToday();
  const destinations = useDestinations();
  const { minorDigits } = useCurrency();
  const { data: items, isError, refetch } = useCuadraQuery(queryDefs.attention(ws));
  const data = useMemo(() => {
    if (items === undefined) return undefined;
    const landing: Landing = (id) => {
      const d = destinations.find((x) => x.id === id);
      return d === undefined ? undefined : resolveTo('workspace', d.landing.to, ws);
    };
    const now = items.filter(isWaiting);
    const read = (some: readonly AttentionItem[]) => attentionLines(ws, some, landing, today, minorDigits);
    return { lines: read(now), later: read(items.filter((it) => !isWaiting(it))), waiting: waitingLines(now, landing) };
  }, [items, destinations, ws, today, minorDigits]);
  return { data, isError, refetch: () => void refetch() };
}

const dateKey = (ref: OccurrenceRef): string => `${ref.scheduleId}:${ref.dueDate}`;

/** Las fechas que se pueden anotar tal cual, sin las que parecen ya anotadas: esas se preguntan en su ficha. `null`: aún no se sabe. */
export function usePostable(): (line: Pick<AttentionLine, 'items'>) => OccurrenceRef[] | null {
  const noted = useCuadraQuery(queryDefs.noted(useWorkspaceId())).data;
  return useMemo(() => {
    // Mientras no se sepa, no se anota: hacerlo dos veces es peor que esperar un momento.
    if (noted === undefined) return () => null;
    const seen = new Set(noted.map(dateKey));
    return (line: Pick<AttentionLine, 'items'>) => postable(line).filter((ref) => !seen.has(dateKey(ref)));
  }, [noted]);
}

/** Lo que ya está en Pendientes, a la vista o pospuesto: otra tarjeta de la misma pantalla no lo repite ni lo trae antes. */
export const useToldInPending = () => useCuadraQuery({ ...queryDefs.attention(useWorkspaceId()), select: toldIn }).data;

export function toldIn(items: readonly AttentionItem[]): (row: Pick<ScheduleAgendaItem, 'source' | 'scheduleId' | 'debtId' | 'toAccountId' | 'invoice' | 'dueDate' | 'date'>) => boolean {
  const told = new Set(
    items.map((it) => {
      if (it.ref?.type === 'schedule') return `schedule:${it.ref.id}:${it.ref.dueDate}`;
      if (it.ref?.type === 'debt') return `debt:${it.ref.id}:${it.date}`;
      // Una cuenta en negativo también apunta a una cuenta: el corte se reconoce por lo que es.
      return `${it.kind === 'card_due' ? 'card' : it.ref?.type}:${it.ref?.id}`;
    }),
  );
  return (row) => {
    if (row.source === 'card') return told.has(`card:${row.toAccountId}`);
    if (row.invoice !== undefined) return told.has(`invoice:${row.invoice.id}`);
    return row.scheduleId !== null ? told.has(`schedule:${row.scheduleId}:${row.dueDate}`) : row.debtId !== null && told.has(`debt:${row.debtId}:${row.date}`);
  };
}

/** Aparta unos asuntos hasta un día, o los trae de vuelta (`null`), y «Deshacer» los deja como estaban. */
export function useSnooze() {
  const ws = useWorkspaceId();
  return useCuadraMutation((c, i: { keys: readonly string[]; until: IsoDate | null; toast: { key: string; params: Record<string, string> } }) => c.attention.snooze(ws, i.keys, i.until), {
    successToast: (_, i) => i.toast,
    undo: async (c, before) => {
      const byDay = new Map<IsoDate | null, string[]>();
      for (const [key, day] of Object.entries(before)) byDay.set(day, [...(byDay.get(day) ?? []), key]);
      for (const [day, keys] of byDay) await c.attention.snooze(ws, keys, day);
    },
  });
}
