// Al resolver o posponer una fila, su botón se apaga y ella se va: el foco cae al cuerpo de la página y quien usa el
// teclado o un lector empieza desde arriba. Aquí se deja donde seguía la persona: en la misma fila si queda algo que
// enfocar en ella, si no en la que ocupa su sitio, la de antes, o el título.
import { useCallback, type RefObject } from 'react';

const TARGET = 'button:not([data-mark], :disabled), [tabindex="0"]';

/** Se pone de `ref` en lo que contiene las filas (`data-row`). `also`: la ref que esa caja ya necesitaba. */
export function useKeepFocus<E extends HTMLElement>(also?: RefObject<E | null>): (root: E | null) => (() => void) | undefined {
  return useCallback(
    (root: E | null) => {
      if (root === null) return undefined;
      if (also !== undefined) also.current = root;
      let at: { el: HTMLElement; row: string | null; index: number } | null = null;
      const rows = () => [...root.querySelectorAll<HTMLElement>('[data-row]')];
      const note = (e: FocusEvent) => {
        const el = e.target as HTMLElement;
        // Si se fue a otra parte (un aviso, la barra), no es cosa de la lista.
        if (!root.contains(el)) {
          at = null;
          return;
        }
        const all = rows();
        const row = el.closest<HTMLElement>('[data-row]');
        const index = row !== null ? all.indexOf(row) : all.filter((r) => r.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).length;
        at = { el, row: row?.dataset['row'] ?? null, index };
      };
      const inRow = (row: HTMLElement | undefined) => row?.querySelector<HTMLElement>('a[href]') ?? row?.querySelector<HTMLElement>(TARGET) ?? null;
      const watch = new MutationObserver(() => {
        if (at === null || (at.el.isConnected && !at.el.matches(':disabled'))) return;
        if (document.activeElement !== null && document.activeElement !== document.body) return;
        const all = rows();
        const { row, index } = at;
        const same = row === null ? undefined : all.find((r) => r.dataset['row'] === row);
        const near = [same, ...all.slice(index), ...all.slice(0, index).reverse()].map(inRow);
        // Lo que está plegado no toma el foco: se prueba con la siguiente.
        for (const el of [...near, root.closest('main')?.querySelector<HTMLElement>('h1[tabindex="-1"]')]) {
          el?.focus({ preventScroll: true });
          if (el !== null && el !== undefined && document.activeElement === el) return;
        }
      });
      watch.observe(root, { childList: true, subtree: true });
      document.addEventListener('focusin', note);
      return () => {
        watch.disconnect();
        document.removeEventListener('focusin', note);
        if (also !== undefined) also.current = null;
      };
    },
    [also],
  );
}
