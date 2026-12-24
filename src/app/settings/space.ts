// De qué espacio son los ajustes que se están viendo: el de la ruta o, en las pantallas de la app, el último abierto.
import { useCallback, useRef } from 'react';
import type { Id, SettingsMap, WorkspaceSettingsMap, WorkspaceSummary } from '../../core';
import { useCuadra } from '../data/CuadraProvider';
import { useOptionalWorkspaceId, useSetting, useWorkspaces } from '../data/hooks';
import { errorMessage } from '../data/errorMessage';
import { t } from '../../i18n';
import { queryDefs } from '../data/queryDefs';
import { useAsked } from '../data/useAsked';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { useReversible, type Undo } from '../data/useReversible';
import { useUiStore } from '../state/uiStore';
import type { SettingsSectionDef } from '../registry/types';
import { resolveTo } from '../registry/links';

export function useSettingsSpace(): WorkspaceSummary | undefined {
  const routeId = useOptionalWorkspaceId();
  const last = useUiStore((s) => s.lastWorkspaceId);
  const { data } = useWorkspaces({ includeArchived: true });
  const id = routeId ?? last;
  return data?.find((w) => w.id === id);
}

/** Dónde empieza Ajustes: el índice del espacio o, sin ninguno, el de la app. */
export const settingsHome = (wsId: Id | undefined): string => (wsId === undefined ? '/ajustes' : `/e/${wsId}/ajustes`);
export const sectionPath = (s: Pick<SettingsSectionDef, 'scope' | 'to'>, wsId: Id | undefined): string => resolveTo(s.scope, s.to, wsId);

type Key = keyof WorkspaceSettingsMap;
type Said = { key: string; params?: Record<string, string | number> };

/**
 * Un ajuste del espacio: `[valor, guardar]`. Guarda al momento; con `toast` lo dice y deja deshacerlo (lo que no se
 * arregla con el mismo toque). El valor es lo elegido desde que se toca; si algo falla se avisa y queda como estaba.
 */
export function useSpaceSetting<K extends Key>(
  wsId: Id | undefined,
  key: K,
): [WorkspaceSettingsMap[K] | undefined, (value: WorkspaceSettingsMap[K], toast?: Said) => Promise<boolean>] {
  const cuadra = useCuadra();
  const reversible = useReversible();
  const { data, refetch } = useCuadraQuery({ ...queryDefs.workspaceSetting(wsId ?? '', key), enabled: wsId !== undefined });
  const { shown, ask } = useAsked(
    (_: K, value: WorkspaceSettingsMap[K], toast?: Said) =>
      reversible(async (): Promise<Undo> => {
        if (wsId === undefined) throw new Error(`«${key}» se guardó sin espacio`);
        const before = await cuadra.settings.getWs(wsId, key);
        await cuadra.settings.setWs(wsId, key, value);
        return () => cuadra.settings.setWs(wsId, key, before);
      }, toast),
    refetch,
  );
  const save = useCallback(async (value: WorkspaceSettingsMap[K], toast?: Said) => (await ask(key, value, toast)) === true, [ask, key]);
  return [shown(key, data as WorkspaceSettingsMap[K]) as WorkspaceSettingsMap[K] | undefined, save];
}

/**
 * Un ajuste hecho de partes, cada una con su campo. Guarda (y deshace) solo la que cambia, sobre lo que haya en ese
 * momento y por turnos: con el valor entero, escribir dos campos seguidos dejaba el primero como estaba.
 */
export function useSpaceSettingParts<K extends Key>(
  wsId: Id | undefined,
  key: K,
): [WorkspaceSettingsMap[K] | undefined, (part: Partial<WorkspaceSettingsMap[K]>, toast?: Said) => Promise<boolean>] {
  const cuadra = useCuadra();
  const reversible = useReversible();
  const [value] = useSpaceSetting(wsId, key);
  const turn = useRef<Promise<unknown>>(Promise.resolve());
  const save = useCallback(
    (part: Partial<WorkspaceSettingsMap[K]>, toast?: Said) => {
      const merge = (change: Partial<WorkspaceSettingsMap[K]>) => {
        const done = turn.current.then(async () => {
          if (wsId === undefined) throw new Error(`«${key}» se guardó sin espacio`);
          const before = await cuadra.settings.getWs(wsId, key);
          // Lo que no estaba puesto vuelve a no estarlo: un `undefined` no es un valor.
          const next = Object.entries({ ...(before as object), ...change }).filter(([, v]) => v !== undefined);
          await cuadra.settings.setWs(wsId, key, Object.fromEntries(next) as unknown as WorkspaceSettingsMap[K]);
          return Object.fromEntries(Object.keys(change).map((k) => [k, (before as Record<string, unknown>)[k]])) as Partial<WorkspaceSettingsMap[K]>;
        });
        turn.current = done.catch(() => undefined);
        return done;
      };
      return reversible(async (): Promise<Undo> => {
        const before = await merge(part);
        return () => merge(before);
      }, toast === undefined ? undefined : { ...toast, about: `${wsId}:${key}` });
    },
    [cuadra, reversible, wsId, key],
  );
  return [value, save];
}

/** Un ajuste de la app guardado en la base: `[valor, guardar]`. Si no se pudo guardar, se dice. */
export function useInstallSetting<K extends keyof SettingsMap>(key: K): readonly [SettingsMap[K] | undefined, (value: SettingsMap[K]) => void] {
  const [value, save] = useSetting(key);
  const pushToast = useUiStore((s) => s.pushToast);
  const set = useCallback(
    (next: SettingsMap[K]) => {
      save(next).catch((e: unknown) => pushToast({ message: 'common.error.toast', params: { message: errorMessage(e, t) }, tone: 'warn' }));
    },
    [save, pushToast],
  );
  return [value, set];
}
