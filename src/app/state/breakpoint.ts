// Clases de ancho del shell (DESIGN §2.5). El CSS usa container queries sobre `page` (el cuerpo); aquí está su espejo
// en JS para lo que cambia la ESTRUCTURA (hoja o inspector, menú o hoja): mide el mismo contenedor, no el viewport.
// Los cortes van en rem, como las columnas: con la letra al 200 %, un escritorio de 1440 px es una tableta de 720 y no
// caben el riel, la página y el inspector.
import { useSyncExternalStore } from 'react';

export type Breakpoint = 'compact' | 'medium' | 'expanded' | 'wide';

/** En rem: 600, 1024 y 1280 px con la letra normal. */
export const BREAKPOINT_MIN = { medium: 37.5, expanded: 64, wide: 80 } as const;

/** `width` en px; `rem`, lo que mide ahora la letra de la raíz. */
export function breakpointFor(px: number, rem = 16): Breakpoint {
  const width = px / rem;
  if (width >= BREAKPOINT_MIN.wide) return 'wide';
  if (width >= BREAKPOINT_MIN.expanded) return 'expanded';
  if (width >= BREAKPOINT_MIN.medium) return 'medium';
  return 'compact';
}

const ORDER: readonly Breakpoint[] = ['compact', 'medium', 'expanded', 'wide'];
/** ¿`current` es al menos `min`? */
export function atLeast(current: Breakpoint, min: Breakpoint): boolean {
  return ORDER.indexOf(current) >= ORDER.indexOf(min);
}

const rootLetter = () => Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

let observer: ResizeObserver | null = null;
let letter: MutationObserver | null = null;
let current: Breakpoint = 'compact';
const listeners = new Set<() => void>();

function measure(width: number): void {
  const next = breakpointFor(width, rootLetter());
  if (next === current) return;
  current = next;
  for (const l of [...listeners]) l();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0 && typeof ResizeObserver !== 'undefined' && typeof document !== 'undefined') {
    observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined) measure(width);
    });
    observer.observe(document.body);
    // Cambiar el tamaño del texto en Ajustes mueve los cortes sin mover el ancho.
    letter = new MutationObserver(() => measure(document.body.clientWidth));
    letter.observe(document.documentElement, { attributes: true, attributeFilter: ['data-text'] });
    measure(document.body.clientWidth);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
      letter?.disconnect();
      letter = null;
    }
  };
}

/**
 * Sin observador todavía (primer render de la app), se mide en el acto: si no, un enlace directo a una hoja en
 * escritorio se pintaba primero como hoja modal (`compact`) y luego saltaba al inspector, cerrándose por el camino.
 */
function snapshot(): Breakpoint {
  if (observer === null && typeof document !== 'undefined' && document.body !== null) current = breakpointFor(document.body.clientWidth, rootLetter());
  return current;
}

/** Lo mismo, fuera de un componente. */
export const currentBreakpoint = snapshot;

/** Ancho actual del shell como clase. En pruebas de nodo (sin DOM) es siempre `compact`. */
export function useBreakpoint(): Breakpoint {
  return useSyncExternalStore(subscribe, snapshot, () => 'compact');
}
