// En el teléfono, los avisos de una hoja salen arriba, y en Anotar arriba está el monto: aquí salen justo debajo de él.
// Se mide, como en «Anotar varios», porque el visor crece y encoge con la pantalla y con lo que haya debajo.
import { useLayoutEffect, type RefObject } from 'react';

export function useToastBelow(inside: RefObject<HTMLElement | null>, selector: string): void {
  // Sin dependencias: el visor cambia de alto y de sitio con cada paso de la hoja.
  useLayoutEffect(() => {
    const target = inside.current?.querySelector<HTMLElement>(selector);
    const dialog = target?.closest('dialog');
    if (!target || !dialog) return undefined;
    const place = () => {
      dialog.style.setProperty('--below-top', `${Math.round(target.getBoundingClientRect().bottom)}px`);
      dialog.setAttribute('data-toast-below', '');
    };
    place();
    const seen = new ResizeObserver(place);
    seen.observe(target);
    // La hoja entra deslizando: al terminar, el visor está donde se queda.
    dialog.addEventListener('animationend', place);
    dialog.addEventListener('transitionend', place);
    return () => {
      seen.disconnect();
      dialog.removeEventListener('animationend', place);
      dialog.removeEventListener('transitionend', place);
      dialog.removeAttribute('data-toast-below');
    };
  });
}
