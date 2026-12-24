// Por dónde va la comprobación de cada espacio: la consulta lo escribe y la pantalla lo lee.
import type { Id } from '../../core';

type Step = { done: number; total: number };
const steps = new Map<Id, Step>();
const listeners = new Set<() => void>();

export const progressOf = (ws: Id): Step | undefined => steps.get(ws);

export function setProgress(ws: Id, step: Step): void {
  steps.set(ws, step);
  for (const listener of listeners) listener();
}

export function subscribeProgress(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
