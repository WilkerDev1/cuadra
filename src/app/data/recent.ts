// Lo último que se abrió en cada espacio, para ofrecerlo al buscar. Solo en memoria: al cerrar la app se olvida y en el
// disco no queda nada. Guarda qué se abrió, no cómo se llama: el nombre y la cifra se piden al enseñarlo.
import { useEffect, useSyncExternalStore } from 'react';
import { matchPath } from 'react-router';
import type { Id, SearchKind, SearchRef } from '../../core';

export const RECENT_MAX = 4;

/** Las fichas que se pueden volver a abrir, por su ruta. */
const ROUTES: ReadonlyArray<readonly [string, SearchKind]> = [
  ['movimientos', 'transaction'],
  ['personas/sanes', 'san'],
  ['personas', 'contact'],
  ['cuentas', 'account'],
  ['facturas', 'invoice'],
  ['deudas', 'debt'],
  ['fijos', 'schedule'],
  ['apartados', 'goal'],
  ['conciliaciones', 'reconciliation'],
];

/** La cosa que enseña esa ruta, o `null`. «personas/nueva» no es nadie: un id lleva cifras. */
export function openedRef(pathname: string): { wsId: Id; ref: SearchRef } | null {
  for (const [path, kind] of ROUTES) {
    const m = matchPath(`/e/:wsId/${path}/:id`, pathname);
    const { wsId, id } = m?.params ?? {};
    if (wsId !== undefined && id !== undefined && /\d/.test(id)) return { wsId, ref: { kind, id } };
  }
  return null;
}

const NONE: readonly SearchRef[] = [];
let memory: ReadonlyMap<Id, readonly SearchRef[]> = new Map();
const listeners = new Set<() => void>();

export function rememberOpened(wsId: Id, ref: SearchRef): void {
  const list = memory.get(wsId) ?? NONE;
  if (list[0]?.kind === ref.kind && list[0].id === ref.id) return;
  memory = new Map(memory).set(wsId, [ref, ...list.filter((r) => r.kind !== ref.kind || r.id !== ref.id)].slice(0, RECENT_MAX));
  for (const listener of listeners) listener();
}

export const recentOf = (wsId: Id | undefined): readonly SearchRef[] => (wsId === undefined ? NONE : (memory.get(wsId) ?? NONE));
export const forgetRecent = (): void => void (memory = new Map());

export function useRecent(wsId: Id | undefined): readonly SearchRef[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => recentOf(wsId),
  );
}

/** Lo llama el marco: cada ficha que se abre, venga de donde venga, queda apuntada. */
export function useRememberOpened(pathname: string): void {
  useEffect(() => {
    const opened = openedRef(pathname);
    if (opened !== null) rememberOpened(opened.wsId, opened.ref);
  }, [pathname]);
}
