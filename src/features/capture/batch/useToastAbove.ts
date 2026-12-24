// El aviso de «Anotar varios» («Guardados 6 · Deshacer») sale abajo, justo encima de lo que no puede tapar: el botón en
// ancho y donde se escribe en estrecho. Se mide en vez de anclarlo con CSS: vale igual en cualquier motor.
import { useLayoutEffect, type RefObject } from 'react';

export function useToastAbove(inside: RefObject<HTMLElement | null>, selector: string): void {
  // Sin dependencias: lo que se esquiva aparece y desaparece con la hoja.
  useLayoutEffect(() => {
    const root = inside.current;
    const dialog = root?.closest('dialog');
    if (!root || !dialog) return undefined;
    const clear = () => dialog.removeAttribute('data-toast-above');
    const target = root.querySelector<HTMLElement>(selector);
    if (target === null) {
      clear();
      return undefined;
    }
    const place = () => {
      const r = target.getBoundingClientRect();
      if (r.height === 0) return clear();
      dialog.style.setProperty('--above-bottom', `${Math.round(window.innerHeight - r.top)}px`);
      dialog.style.setProperty('--above-left', `${Math.round(r.left)}px`);
      dialog.style.setProperty('--above-width', `${Math.round(r.width)}px`);
      dialog.setAttribute('data-toast-above', selector === '.bt-dock' ? 'dock' : 'side');
    };
    place();
    const seen = new ResizeObserver(place);
    seen.observe(target);
    seen.observe(root);
    window.addEventListener('resize', place);
    return () => {
      seen.disconnect();
      window.removeEventListener('resize', place);
      clear();
    };
  });
}
