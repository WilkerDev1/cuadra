// Lo leído de un texto, de camino a otra pantalla de captura (de «Nuevo» a Transferencia o a la revisión de varias
// filas). En memoria: ni en la URL ni en el historial del navegador, donde quedaría a la vista.
import { useSyncExternalStore } from 'react';
import type { Id } from '../../../core';
import type { Reading } from './quick';

export interface Delivery {
  workspaceId: Id;
  to: 'entry' | 'transfer' | 'review';
  reading: Reading;
}

let box: Delivery | null = null;
const listeners = new Set<() => void>();

function set(next: Delivery | null): void {
  box = next;
  for (const l of listeners) l();
}

export const deliver = (d: Delivery): void => set(d);

export function peekInbox(workspaceId: Id, to: Delivery['to']): Reading | null {
  return box !== null && box.workspaceId === workspaceId && box.to === to ? box.reading : null;
}

/** Se vacía solo si sigue siendo esa entrega. */
export function clearInbox(reading: Reading | null): void {
  if (box !== null && box.reading === reading) set(null);
}

export function useInbox(workspaceId: Id, to: Delivery['to']): Reading | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => peekInbox(workspaceId, to),
  );
}
