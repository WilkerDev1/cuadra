// Utilidades internas del sistema de diseño: clases, detección de funciones y top layer.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { haptic } from './haptics';

/** Une clases ignorando falsos. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** Color de opción guardado como `tint-N` o `#rrggbb` → valor CSS (`var(--tint-N)` o el hex tal cual). */
export function cssColor(color: string): string {
  return /^tint-[1-8]$/.test(color) ? `var(--${color})` : color;
}

/** Tinta de lomo `tint-N` (1–8) → `var(--tint-N)`; cíclica para cualquier índice. */
export function tintOf(index: number): string {
  return `var(--tint-${(((Math.trunc(index) % 8) + 8) % 8) + 1})`;
}

/** Atributos HTML recientes que los tipos de React aún no conocen (closedby, interestfor, switch…). */
export function htmlAttrs(attrs: Record<string, string | boolean | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    out[k] = v === true ? '' : v;
  }
  return out;
}

const hasWindow = typeof window !== 'undefined';

/**
 * El foco al abrir una hoja o un panel: el campo por el que se empieza (`autoFocus`) o, si no hay, el título, para que
 * se oiga dónde se está. Lo que ya tomó el foco dentro se lo queda: quien ya estaba escribiendo no lo pierde.
 */
export function enterFocus(body: Element | null | undefined, title: HTMLElement | null | undefined): void {
  if (body?.contains(document.activeElement) === true) return;
  (body?.querySelector<HTMLElement>('[data-autofocus]') ?? title)?.focus({ preventScroll: true });
}

/** En un formulario, Ctrl Enter (⌘ Enter en Mac) guarda: pulsa su botón, así vale lo mismo que tocarlo, y no dos veces. */
export function ctrlEnterSaves(e: ReactKeyboardEvent<HTMLFormElement>): void {
  if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  e.currentTarget.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
}

/**
 * Donde no hay formulario (los pasos de una tarea): dice si esta tecla vale por el botón principal. Ctrl (o ⌘) Enter
 * desde donde sea, o Enter en un renglón. No si ya se atendió, se repite al dejarla pulsada o se está componiendo.
 */
export function enterSaves(e: ReactKeyboardEvent): boolean {
  if (e.key !== 'Enter' || e.defaultPrevented || e.repeat || e.nativeEvent.isComposing || e.keyCode === 229) return false;
  const t = e.target as Partial<HTMLInputElement>;
  if (!(e.ctrlKey || e.metaKey) && (t.tagName !== 'INPUT' || t.getAttribute?.('role') === 'combobox')) return false;
  e.preventDefault();
  return true;
}

/** Tras un intento que no pasa, el foco va al primer campo que dice qué falta, ya pintado. */
export function focusFirstInvalid(form: HTMLElement): void {
  requestAnimationFrame(() => form.querySelector<HTMLElement>(':is(input, textarea, button)[aria-invalid="true"], .ui-field--invalid :is(input, textarea, button:not(.ui-field__action))')?.focus());
}

export const supports = {
  closedBy: () => hasWindow && 'closedBy' in HTMLDialogElement.prototype,
  anchor: () => hasWindow && typeof CSS !== 'undefined' && CSS.supports('anchor-name: --a'),
  interestFor: () => hasWindow && 'interestForElement' in HTMLButtonElement.prototype,
  popover: () => hasWindow && Object.hasOwn(HTMLElement.prototype, 'popover'),
  viewTransition: () => hasWindow && 'startViewTransition' in document,
};

/** Lo pide el sistema o «Menos movimiento» en Ajustes. */
export function prefersReducedMotion(): boolean {
  return hasWindow && (document.documentElement.dataset.motion === 'less' || window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/** Ventana de teléfono: lo que en ancho cuelga de un campo, aquí es una hoja (el mismo corte que `Sheet`). */
export function isCompact(): boolean {
  return hasWindow && window.matchMedia('(width < 600px)').matches;
}

let displayTransition: boolean | undefined;
/** ¿El navegador anima la salida de `display` (necesario para animar la salida del top layer)? */
function canTransitionDisplay(): boolean {
  if (displayTransition !== undefined) return displayTransition;
  if (!hasWindow || !CSS.supports('transition-behavior', 'allow-discrete') || document.body === null) return false;
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  void getComputedStyle(probe).display;
  probe.style.display = 'none';
  displayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return displayTransition;
}

/** Cierra un dialog/popover dejando terminar la animación de salida donde no hay `overlay`. */
export async function closeTopLayer(el: HTMLDialogElement | HTMLElement): Promise<void> {
  const native = CSS.supports('overlay', 'auto') && canTransitionDisplay();
  if (!native && !prefersReducedMotion()) {
    el.setAttribute('data-closing', '');
    const animations = el.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 600)),
      ]);
    }
    if (!el.hasAttribute('data-closing')) return;
    el.removeAttribute('data-closing');
  }
  if (el instanceof HTMLDialogElement) {
    if (el.open) el.close();
  } else if (el.matches(':popover-open')) el.hidePopover();
}

/** Clic fuera para `<dialog closedby="any">` donde no hay `closedby` (Safari). */
export function lightDismissFallback(dialog: HTMLDialogElement, onDismiss: () => void): () => void {
  if (supports.closedBy()) return () => {};
  const outside = (e: PointerEvent) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  const down = (e: PointerEvent) => {
    pressedOutside = outside(e);
  };
  const up = (e: PointerEvent) => {
    if (pressedOutside && outside(e)) onDismiss();
  };
  dialog.addEventListener('pointerdown', down);
  dialog.addEventListener('pointerup', up);
  return () => {
    dialog.removeEventListener('pointerdown', down);
    dialog.removeEventListener('pointerup', up);
  };
}

/** Estado controlado o no controlado. */
export function useControllable<T>(value: T | undefined, initial: T, onChange?: (v: T) => void): [T, (v: T) => void] {
  const [inner, setInner] = useState<T>(initial);
  const controlled = value !== undefined;
  const ref = useRef(onChange);
  ref.current = onChange;
  const set = useCallback(
    (v: T) => {
      if (!controlled) setInner(v);
      ref.current?.(v);
    },
    [controlled],
  );
  return [controlled ? value : inner, set];
}

const LONG_PRESS_MS = 400;

/** Mantener pulsado (o clic derecho) como atajo de otra cosa: nunca la única forma de llegar a ella. */
export function useLongPress(onLongPress: (() => void) | undefined) {
  const timer = useRef<number | undefined>(undefined);
  const fired = useRef(false);
  const callback = useRef(onLongPress);
  callback.current = onLongPress;
  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => stop, []);
  return {
    /** ¿El clic que llega ahora es el final de una pulsación larga? Si lo es, se consume. */
    consumed: () => {
      const was = fired.current;
      fired.current = false;
      return was;
    },
    handlers: {
      onPointerDown: (e: ReactPointerEvent) => {
        fired.current = false;
        if (e.button !== 0 || callback.current === undefined) return;
        timer.current = window.setTimeout(() => {
          fired.current = true;
          haptic('hold');
          callback.current?.();
        }, LONG_PRESS_MS);
      },
      onPointerUp: stop,
      onPointerLeave: stop,
      onPointerCancel: stop,
      onContextMenu: (e: MouseEvent) => {
        if (callback.current === undefined) return;
        e.preventDefault();
        if (!fired.current) callback.current();
      },
    },
  };
}

/** `true` mientras se baja por la página; al subir o arriba del todo, `false`. */
export function useScrollingDown(enabled: boolean): boolean {
  const [down, setDown] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 12) return;
      setDown(y > last && y > 80);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [enabled]);
  return down;
}
