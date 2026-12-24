import { useEffect, useLayoutEffect, type RefObject } from 'react';
import { isTypingTarget, type TypingTargetLike } from '../state/typing';
import { keyboardOpen } from './phone';

/** Tras cambiar de pantalla, lo que tarda en volver a su sitio: ese desplazamiento no es de nadie. */
const SETTLE_MS = 600;
const STEP = 12;

/**
 * Lo que el marco del teléfono hace solo. Fuera del principio de la página toma tono (`data-away`), al bajar se recoge (`data-down`) y al subir vuelve; en una pantalla nueva sale
 * entero, y también si el foco del teclado entra en él (lo dice shell.css). Con el teclado abierto, la barra de abajo se
 * aparta (`data-keyboard`): donde la ventana se encoge quedaría flotando encima del campo.
 */
export function usePhoneFrame(shell: RefObject<HTMLElement | null>, on: boolean, page: string): void {
  useLayoutEffect(() => {
    const el = shell.current;
    if (!on || el === null) return;
    const mark = (down: boolean) => el.toggleAttribute('data-down', down);
    mark(false);
    let last = window.scrollY;
    const since = performance.now();
    const away = () => el.toggleAttribute('data-away', window.scrollY > 8);
    away();
    const onScroll = () => {
      const y = window.scrollY;
      away();
      if (performance.now() - since < SETTLE_MS) {
        last = y;
        return;
      }
      if (Math.abs(y - last) < STEP) return;
      mark(y > last && y > 80);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      mark(false);
      el.removeAttribute('data-away');
    };
  }, [shell, on, page]);

  useEffect(() => {
    const el = shell.current;
    const view = window.visualViewport;
    if (!on || el === null || view === null) return;
    let width = view.width;
    let tallest = view.height * view.scale;
    const look = () => {
      const height = view.height * view.scale;
      if (Math.abs(view.width * view.scale - width) > 1) {
        width = view.width * view.scale;
        tallest = height;
      }
      tallest = Math.max(tallest, height);
      el.toggleAttribute('data-keyboard', keyboardOpen(height, tallest, isTypingTarget(document.activeElement as TypingTargetLike | null)));
    };
    view.addEventListener('resize', look);
    document.addEventListener('focusin', look);
    document.addEventListener('focusout', look);
    return () => {
      view.removeEventListener('resize', look);
      document.removeEventListener('focusin', look);
      document.removeEventListener('focusout', look);
      el.removeAttribute('data-keyboard');
    };
  }, [shell, on]);
}
