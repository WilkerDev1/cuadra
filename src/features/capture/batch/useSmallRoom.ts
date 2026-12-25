// El teclado del teléfono tapa la hoja sin avisarla: la hoja mide lo que queda a la vista, para que nada quede debajo.
import { useEffect, type RefObject } from 'react';

export function useSmallRoom(inside: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const view = window.visualViewport;
    const sheet = inside.current?.closest('dialog');
    if (view === null || view === undefined || sheet === null || sheet === undefined) return undefined;
    const fit = () => {
      const covered = view.scale === 1 && window.innerHeight - view.height > 100;
      sheet.style.blockSize = covered ? `${view.height}px` : '';
      sheet.style.insetBlock = covered ? `${view.offsetTop}px auto` : '';
    };
    fit();
    view.addEventListener('resize', fit);
    view.addEventListener('scroll', fit);
    return () => {
      view.removeEventListener('resize', fit);
      view.removeEventListener('scroll', fit);
      sheet.style.blockSize = '';
      sheet.style.insetBlock = '';
    };
  }, [inside]);
}
