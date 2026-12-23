// Marcar filas, igual en toda lista. La pantalla pone `data-row={id}` en cada fila y `{...selection.listProps}` en el
// contenedor; de lo demás se encarga esto. Entrar: mantener pulsado, Mayús + clic, la casilla, `X` o ⋯ «Seleccionar»
// (`start()`). Salir: Esc, Atrás en Android, × o quitar la última marca.
//
//   const selection = useSelection(rows.map((r) => r.id), { total: totals.count, resetKey: filterKey });
//   <div {...selection.listProps}>{rows.map((r) => <MovementRow data-row … mark={selection.mark(r.id)} />)}</div>
//   {selection.active ? <SelectionBar count={selection.count} onClose={selection.clear} … /> : null}
import { useCallback, useEffect, useMemo, useRef, useState, type HTMLAttributes, type MouseEvent, type PointerEvent } from 'react';
import { haptic, type RowMarkState } from '../../ui';
import { allRowsMarked, countMarks, extendMarks, isMarked, markFilter, markRows, NO_MARKS, targetOf, toggleMark, type Marks, type MarkTarget } from './marks';

export type { MarkTarget } from './marks';

export interface SelectionOptions {
  /** Cuántas hay en el filtro entero. Con más que las cargadas, se puede marcar el filtro. */
  total?: number;
  /** Al cambiar (otro filtro, otra pantalla) no queda nada marcado. */
  resetKey?: string;
}

export interface Selection {
  active: boolean;
  count: number;
  /** Las marcadas. Con todo el filtro marcado, solo las cargadas: para actuar usa `target`. */
  ids: readonly string[];
  /** Todo el filtro, no solo lo cargado. */
  whole: boolean;
  has(id: string): boolean;
  toggle(id: string): void;
  /** Desde la última tocada hasta esta. */
  extend(id: string): void;
  /** Todo lo cargado; si ya lo estaba, nada. */
  toggleAll(): void;
  /** Empezar a elegir sin nada marcado. */
  start(): void;
  clear(): void;
  /** Cuántas quedan por marcar del filtro: con más de 0, ofrece `markAll()` («Marcar los 812 del filtro»). */
  offer: number | null;
  markAll(): void;
  /** Lo que hay que dar a una acción en bloque. */
  target<F>(filter: F): MarkTarget<F>;
  /** Para la prop `mark` de `ListItem`, `MovementRow` y `Table`. */
  mark(id: string): RowMarkState;
  listProps: Pick<HTMLAttributes<HTMLElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onMouseDown' | 'onClickCapture' | 'onContextMenu'>;
}

const HOLD_MS = 400;
/** Lo que se mueve un dedo quieto. Más es un desplazamiento. */
const SLOP = 10;

const rowOf = (target: EventTarget | null): string | null => (target instanceof Element ? (target.closest<HTMLElement>('[data-row]')?.dataset['row'] ?? null) : null);
/** Lo que dentro de una fila tiene su propio clic: la casilla, ⋯, un interruptor. */
const ownControl = (target: EventTarget | null): boolean => target instanceof Element && target.closest('[data-mark], .ui-row__more, .ui-row__control, .ui-row-swipe__panel, input, select, textarea') !== null;

interface CloseRequest {
  onclose: (() => void) | null;
  destroy(): void;
}

export function useSelection(rows: readonly string[], { total = rows.length, resetKey = '' }: SelectionOptions = {}): Selection {
  const [held, setHeld] = useState<{ key: string; marks: Marks }>({ key: resetKey, marks: NO_MARKS });
  const marks = held.key === resetKey ? held.marks : NO_MARKS;
  const latest = useRef(rows);
  latest.current = rows;
  const set = useCallback((next: (m: Marks) => Marks) => setHeld((h) => ({ key: resetKey, marks: next(h.key === resetKey ? h.marks : NO_MARKS) })), [resetKey]);

  const clear = useCallback(() => set(() => NO_MARKS), [set]);
  const toggle = useCallback((id: string) => set((m) => toggleMark(m, id)), [set]);
  const extend = useCallback((id: string) => set((m) => extendMarks(m, latest.current, id)), [set]);
  const toggleAll = useCallback(() => set((m) => (m.all || allRowsMarked(m, latest.current) ? NO_MARKS : markRows(latest.current))), [set]);
  const start = useCallback(() => set((m) => (m.picking ? m : { ...m, picking: true })), [set]);
  const markAll = useCallback(() => set(markFilter), [set]);

  // Esc y el botón o el gesto Atrás de Android. Donde no hay `CloseWatcher`, Esc.
  const { picking } = marks;
  useEffect(() => {
    if (!picking) return;
    const Watcher = (globalThis as { CloseWatcher?: new () => CloseRequest }).CloseWatcher;
    if (Watcher !== undefined) {
      const watcher = new Watcher();
      watcher.onclose = clear;
      return () => watcher.destroy();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && document.querySelector('dialog:modal') === null) clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking, clear]);

  const press = useRef<{ timer: number; x: number; y: number; fired: boolean; touch: boolean }>({ timer: 0, x: 0, y: 0, fired: false, touch: false });
  useEffect(() => () => window.clearTimeout(press.current.timer), []);
  const listProps = useMemo<Selection['listProps']>(() => {
    const stop = () => window.clearTimeout(press.current.timer);
    return {
      onPointerDown: (e: PointerEvent) => {
        stop();
        const id = rowOf(e.target);
        const touch = e.pointerType !== 'mouse';
        press.current = { timer: 0, x: e.clientX, y: e.clientY, fired: false, touch };
        if (!touch || id === null || ownControl(e.target)) return;
        press.current.timer = window.setTimeout(() => {
          press.current.fired = true;
          haptic('hold');
          toggle(id);
        }, HOLD_MS);
      },
      onPointerMove: (e: PointerEvent) => {
        if (Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > SLOP) stop();
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      // Mayús + clic marca un tramo: sin esto, además selecciona el texto.
      onMouseDown: (e: MouseEvent) => {
        if (e.shiftKey && rowOf(e.target) !== null) e.preventDefault();
      },
      // Mantener pulsado un enlace abre el menú del navegador encima de la selección.
      onContextMenu: (e: MouseEvent) => {
        if (press.current.touch && rowOf(e.target) !== null) e.preventDefault();
      },
      onClickCapture: (e: MouseEvent) => {
        const id = rowOf(e.target);
        const { fired } = press.current;
        press.current.fired = false;
        if (id === null || (!fired && ownControl(e.target))) return;
        const range = e.shiftKey;
        if (!fired && !range && !picking) return;
        e.preventDefault();
        e.stopPropagation();
        if (fired) return;
        if (range) extend(id);
        else toggle(id);
      },
    };
  }, [picking, toggle, extend]);

  return {
    active: picking,
    count: countMarks(marks, total),
    ids: marks.all ? rows.filter((id) => isMarked(marks, id)) : [...marks.ids],
    whole: marks.all,
    has: (id) => isMarked(marks, id),
    toggle,
    extend,
    toggleAll,
    start,
    clear,
    offer: !marks.all && total > rows.length && allRowsMarked(marks, rows) ? total : null,
    markAll,
    target: (filter) => targetOf(marks, filter, total),
    mark: (id) => ({ checked: isMarked(marks, id), picking, onToggle: (range) => (range ? extend(id) : toggle(id)) }),
    listProps,
  };
}
