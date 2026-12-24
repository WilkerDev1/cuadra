import { createContext, useContext, useLayoutEffect } from 'react';
import { useSearchParams } from 'react-router';

/**
 * Lo que el shell ofrece a una pantalla con `presentation: 'sheet'` (hoja o inspector). Fuera de una hoja, los
 * valores son neutros: `close` y `back` no hacen nada y `mode` es `null`.
 */
export interface SheetApi {
  /** Fichas o pasos abiertos debajo: con alguno, `back()` vuelve a él. */
  depth: number;
  /** `sheet`: hoja modal; `inspector`: panel fijo (≥ 1280 px); `null`: la pantalla no está en una hoja. */
  mode: 'sheet' | 'inspector' | null;
  /** Cierra la ficha entera, con las que tenga debajo, y vuelve a la página de detrás. Es lo que hacen × y Esc. */
  close(): void;
  /**
   * Un paso atrás: a la ficha desde la que se abrió esta o, si no hay, a la página. Es lo que hacen ‹ y el botón Atrás, y
   * lo que corresponde al terminar («Guardar»): quien vino a editar un movimiento vuelve a su ficha.
   */
  back(): void;
  /**
   * La tarea acabó en otra pantalla: sale de la ficha entera, con sus pasos, y abre esa página. «Atrás» desde ella vuelve a
   * la de detrás y no a un paso ya hecho.
   */
  leaveTo(page: string): void;
  /** Con `true`, salir pide confirmación («¿Descartar los cambios?»). Llámalo con cada cambio de borrador. */
  setDirty(dirty: boolean): void;
  /** Título ya traducido que sustituye al `titleKey` de la ruta (p. ej. «Editar movimiento»); `null` vuelve al de la ruta. */
  setTitle(title: string | null): void;
  /** El hueco de la barra en el sitio del título. Se llena con `SheetBar`. */
  slot: HTMLElement | null;
}

export const SheetContext = createContext<SheetApi>({
  depth: 0,
  mode: null,
  close: () => undefined,
  back: () => undefined,
  leaveTo: () => undefined,
  setDirty: () => undefined,
  setTitle: () => undefined,
  slot: null,
});

export function useSheet(): SheetApi {
  return useContext(SheetContext);
}

/**
 * La clave de una hoja que lee lo que le piden de la dirección: con la lista al lado, o desde Buscar, se pide otra cosa sin
 * cerrarla. Lo escrito era para la anterior (las que guardan borrador, `keepsDraft`, ya preguntaron), así que se empieza
 * de cero.
 */
export function useAskedFor(): string {
  const [params] = useSearchParams();
  const { setDirty } = useSheet();
  const asked = params.toString();
  useLayoutEffect(() => setDirty(false), [asked]);
  return asked;
}
