import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useSheet } from './sheet';

/**
 * Pone un control en la barra de la hoja o del panel, en el sitio del título: lo primero que se decide queda arriba y no
 * gasta otro renglón. El título se sigue leyendo con lector de pantalla. Fuera de una hoja, se queda donde se escribe.
 */
export function SheetBar({ children }: { children: ReactNode }) {
  const { mode, slot } = useSheet();
  if (slot !== null) return createPortal(children, slot);
  return mode === null ? children : null;
}
