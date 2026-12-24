// Teclado de una lista: `J` `K` bajan y suben, `X` marca, Mayús `J` `K` extienden, `Ctrl A` marca todo, `C` `P` `D` `A`
// actúan sobre la fila o lo marcado y `F2` edita en el sitio. Necesita `data-row={id}` en cada fila y `ref` en el
// contenedor. Lo que la lista ofrece sale solo en la hoja de atajos («?»). Con `accept`, además, las flechas recorren y
// `Enter` pulsa el botón de cada fila: una lista que se despacha de arriba abajo.
//
//   const keys = useListKeys({ rows: ids, selection, actions: { c: (ids) => … }, scrollTo: (i) => v.scrollToIndex(i) });
//   <div ref={keys.ref} {...selection.listProps}>…</div>
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { LIST_ACTION_KEYS, listClaims, resolveListKey, useListKeysStore, type ListActionKey } from './listKeys';
import { isTypingTarget, onPageTitle } from './typing';
import { useUiStore } from './uiStore';
import type { Selection } from './useSelection';

export { listClaims };

export interface ListKeysOptions {
  /** Los `id` de las filas, en su orden. */
  rows: readonly string[];
  selection?: Selection;
  /** Reciben lo marcado o, si no hay nada, la fila enfocada. */
  actions?: Partial<Record<ListActionKey, (ids: readonly string[]) => void>>;
  /** Qué se enfoca de cada fila (selector): su botón de aceptar. Donde no esté, lo primero que se pueda. */
  accept?: string;
  /** Editar en el sitio. Sin decirlo, `F2` abre el primer `EditableValue` de la fila. */
  onEdit?: (id: string) => void;
  /** Con la ficha abierta al lado, `J` y `K` la van cambiando: `go(ficha(id), { replace: true })`. */
  onMove?: (id: string) => void;
  /** Lista virtualizada: trae la fila a la pantalla antes de enfocarla. */
  scrollTo?: (index: number) => void;
}

const FOCUSABLE = 'a[href], button:not([data-mark]), [tabindex="0"]';

export function useListKeys<E extends HTMLElement = HTMLDivElement>(options: ListKeysOptions): { ref: RefObject<E | null>; focus: (id: string) => void } {
  const ref = useRef<E>(null);
  const goTo = useRef<(id: string, index: number, by: number) => void>(() => undefined);
  /** Lleva el foco a una fila: la que ocupa el sitio de la que se acaba de ir. */
  const focus = useCallback((id: string) => goTo.current(id, now.current.rows.indexOf(id), 1), []);
  const now = useRef(options);
  now.current = options;
  /** La última fila enfocada: `J` sigue desde ahí aunque el foco esté en otra parte. */
  const last = useRef<string | null>(null);

  const marks = options.selection !== undefined;
  const accepts = options.accept !== undefined;
  const actionKeys = LIST_ACTION_KEYS.filter((k) => options.actions?.[k] !== undefined).join('');

  useEffect(() => {
    const rowEl = (id: string) => ref.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`) ?? null;
    const focused = (): string | null => {
      const row = document.activeElement?.closest<HTMLElement>('[data-row]');
      return row != null && ref.current?.contains(row) === true ? (row.dataset['row'] ?? null) : null;
    };
    let frame = 0;
    const focusRow = (id: string, index: number, by: number) => {
      cancelAnimationFrame(frame);
      last.current = id;
      const attempt = (tries: number) => {
        const el = rowEl(id);
        const { accept } = now.current;
        const own = accept === undefined ? null : el?.querySelector<HTMLElement>(accept);
        const target = own ?? (el?.matches(FOCUSABLE) === true ? el : el?.querySelector<HTMLElement>(FOCUSABLE));
        if (target != null) {
          target.focus({ preventScroll: true });
          el?.scrollIntoView({ block: 'nearest' });
          return;
        }
        // La fila está y no hay qué enfocar en ella (no lleva a ninguna parte): se sigue a la de al lado.
        const next = now.current.rows[index + by];
        if (el !== null && next !== undefined) return focusRow(next, index + by, by);
        if (tries === 0) return;
        now.current.scrollTo?.(index);
        frame = requestAnimationFrame(() => attempt(tries - 1));
      };
      attempt(20);
    };
    goTo.current = focusRow;
    const aim = (): readonly string[] => {
      const { selection } = now.current;
      if (selection !== undefined && selection.count > 0) return selection.ids;
      const id = focused();
      return id === null ? [] : [id];
    };
    const shown = { marks, edits: true, accepts, actions: new Set([...actionKeys] as ListActionKey[]) };
    const claims = (key: string) => shown.actions.has(key as ListActionKey) && aim().length > 0;
    useListKeysStore.setState({ shown, claims });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.documentElement.dataset['locked'] === 'true') return;
      const id = focused();
      // Ctrl A con el foco en otra parte (un informe al lado) selecciona su texto, como siempre. Recién llegado a la
      // página nadie ha elegido otra parte: el foco sigue en el título.
      const near = id !== null || document.activeElement === document.body || onPageTitle() || ref.current?.contains(document.activeElement) === true;
      if ((e.ctrlKey || e.metaKey) && !near) return;
      const command = resolveListKey(
        {
          key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, repeat: e.repeat,
          typing: isTypingTarget(e.target as HTMLElement | null),
          modalOpen: document.querySelector('dialog:modal') !== null,
        },
        { ...shown, arrows: accepts && (id !== null || document.activeElement === document.body || onPageTitle()), aimed: aim().length > 0, singleKey: useUiStore.getState().singleKeyShortcuts },
      );
      if (command === null) return;
      const { rows, selection, actions, onEdit, onMove } = now.current;
      if (command.type === 'move') {
        const from = rows.indexOf(id ?? last.current ?? '');
        const index = from < 0 ? firstVisible(rows, rowEl) : Math.min(rows.length - 1, Math.max(0, from + command.by));
        const next = rows[index];
        if (next === undefined) return;
        e.preventDefault();
        if (command.extend && selection !== undefined) {
          const here = rows[from];
          if (!selection.active && here !== undefined) selection.toggle(here);
          selection.extend(next);
        }
        focusRow(next, index, command.by < 0 ? -1 : 1);
        if (from !== index && !command.extend) onMove?.(next);
        return;
      }
      e.preventDefault();
      if (command.type === 'markAll') selection?.toggleAll();
      else if (command.type === 'mark') {
        const target = id ?? last.current;
        if (target !== null) selection?.toggle(target);
      } else if (command.type === 'act') actions?.[command.key]?.(aim());
      else {
        const target = id ?? last.current;
        if (target === null) return;
        if (onEdit !== undefined) onEdit(target);
        else rowEl(target)?.querySelector<HTMLElement>('[data-editable]')?.click();
      }
    };
    // En `window`: el marco escucha en `document` y va antes (la segunda tecla de `G` es suya).
    window.addEventListener('keydown', onKeyDown);
    const onFocus = () => {
      last.current = focused() ?? last.current;
    };
    const el = ref.current;
    el?.addEventListener('focusin', onFocus);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
      el?.removeEventListener('focusin', onFocus);
      if (useListKeysStore.getState().claims === claims) useListKeysStore.setState({ shown: null, claims: () => false });
    };
  }, [marks, accepts, actionKeys]);

  return { ref, focus };
}

/** La primera fila que se ve, para empezar a moverse desde lo que se está mirando. */
function firstVisible(rows: readonly string[], rowEl: (id: string) => HTMLElement | null): number {
  const index = rows.findIndex((id) => (rowEl(id)?.getBoundingClientRect().top ?? -1) >= 0);
  return Math.max(0, index);
}
