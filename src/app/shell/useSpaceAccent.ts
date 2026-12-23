import { useLayoutEffect } from 'react';
import type { Workspace } from '../../core';
import { spaceTint } from '../../ui';
import { useUiStore } from '../state/uiStore';

const numberIn = (css: string): number | null => {
  const m = /--tint-([1-8])/.exec(css);
  return m === null ? null : Number(m[1]);
};

/**
 * «Color de la app: del espacio»: guarda la tinta del espacio abierto, que es de la que `tokens.css` saca el color
 * principal. Un color propio, de fuera de las ocho, no garantiza contraste: se usa la tinta que le toca por su id.
 */
export function useSpaceAccent(ws: Pick<Workspace, 'id' | 'color'> | undefined): void {
  const tint = ws === undefined ? null : (numberIn(spaceTint(ws.color, ws.id)) ?? numberIn(spaceTint(null, ws.id)));
  useLayoutEffect(() => {
    if (tint !== null) useUiStore.getState().setAccentTint(tint);
  }, [tint]);
}
