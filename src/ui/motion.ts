// Movimiento reutilizable (DESIGN.md §6). El CSS vive en base.css; aquí solo lo que necesita JavaScript.
import { flushSync } from 'react-dom';
import { prefersReducedMotion, supports } from './lib';

/** Nombre que comparten la fila tocada y el detalle que se abre. Uno a la vez en toda la página. */
const MORPH = 'cuadra-morph';

let source: HTMLElement | null = null;
let moving = false;
let expiry = 0;

function release(el: HTMLElement | null): void {
  el?.style.removeProperty('view-transition-name');
}

/**
 * Marca la pieza que «se convierte» en el detalle. Se llama justo antes de navegar con `viewTransition`; la hoja o el
 * panel del shell recogen el nombre con `morphTo`. `ListItem` ya lo hace solo al abrirse. Sin soporte no hace nada.
 */
export function morphFrom(el: Element | null | undefined): void {
  release(source);
  source = null;
  moving = false;
  window.clearTimeout(expiry);
  if (!(el instanceof HTMLElement) || !supports.viewTransition() || prefersReducedMotion()) return;
  source = el;
  el.style.setProperty('view-transition-name', MORPH);
  // Si la navegación no llega a ocurrir, el nombre no se queda puesto.
  expiry = window.setTimeout(() => morphFrom(null), 1200);
}

/** La navegación que empieza lleva transición de vista: solo así el detalle puede tomar el relevo (lo llama `useGo`). */
export function startMorph(): void {
  moving = source !== null;
  if (!moving) return;
  // Mientras dura, el marco no se anima aparte: la página entera es el fondo sobre el que crece la fila.
  const { dataset } = document.documentElement;
  dataset['morph'] = '';
  window.setTimeout(() => delete dataset['morph'], 1000);
}

/**
 * El detalle toma el relevo de la pieza marcada (en un `useLayoutEffect` del destino). Devuelve si hubo relevo, para
 * que el destino no anime además su propia entrada.
 */
export function morphTo(el: HTMLElement | null): boolean {
  if (source === null || !moving || el === null) return false;
  release(source);
  source = null;
  moving = false;
  window.clearTimeout(expiry);
  el.style.setProperty('view-transition-name', MORPH);
  window.setTimeout(() => release(el), 1000);
  return true;
}

/** Hacia dónde entra la página nueva: `back` si el destino va antes que el actual; `x` entre pestañas y en la barra inferior. */
export function setNavDirection(direction: 'forward' | 'back' | 'none', axis: 'x' | 'y' = 'y'): void {
  const { dataset } = document.documentElement;
  dataset['navDir'] = direction;
  dataset['navAxis'] = axis;
}

/** Cambia el DOM con transición de vista si existe; si no, al instante. Devuelve cuando el DOM ya cambió. */
export async function withTransition(update: () => void): Promise<void> {
  if (!supports.viewTransition() || prefersReducedMotion()) {
    update();
    return;
  }
  const transition = document.startViewTransition(() => flushSync(update));
  // Otra transición puede saltarse esta: no es un error.
  transition.ready.catch(() => {});
  transition.finished.catch(() => {});
  await transition.updateCallbackDone;
}

let holds = 0;
/** Lo que tarda React en pintar lo que ya llegó: sin este margen, la cifra rodaría justo al soltar. */
const HOLD_TAIL_MS = 150;

/**
 * Las cifras ruedan cuando las cambió la persona. Lo que cambia por su cuenta (otro día, un fijo automático) se
 * pone al día quieto mientras esto dure. Devuelve cómo soltar.
 */
export function holdStill(): () => void {
  let held = true;
  holds += 1;
  return () => {
    if (!held) return;
    held = false;
    setTimeout(() => {
      holds -= 1;
    }, HOLD_TAIL_MS);
  };
}

/** ¿Hay que cambiar las cifras sin que rueden? */
export function isStill(): boolean {
  return holds > 0;
}

const SKIPPED = new Set(['AbortError', 'TimeoutError', 'InvalidStateError']);

/**
 * El navegador abandonó una transición de vista: otra la reemplazó, el equipo iba tan cargado que el DOM tardó más de
 * cuatro segundos, o la ventana cambió de tamaño a mitad. La pantalla nueva ya está puesta; solo faltó la animación.
 */
export function isSkippedTransition(reason: unknown): boolean {
  return reason instanceof DOMException && SKIPPED.has(reason.name) && /\btransition\b/i.test(reason.message);
}
