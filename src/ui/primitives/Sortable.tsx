// Ordenar arrastrando, con flechas o con un menú. El arrastre sigue a un solo dedo, enseña con una raya dónde caerá y no
// mueve nada más hasta soltar. Quien no arrastra tiene el mismo resultado: flechas en el asa, o tocarla y elegir.
import { ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUp, ArrowUpToLine, GripHorizontal, GripVertical, Minus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefCallback } from 'react';
import { useT } from '../../i18n';
import { cx, prefersReducedMotion } from '../lib';
import { dropIndex, moveTo } from './order';
import { Menu, type MenuItem } from './Overlay';

export interface SortItem {
  id: string;
  name: string;
}
export interface SortableOptions<T extends SortItem> {
  items: readonly T[];
  axis?: 'x' | 'y';
  /** Las primeras que no se mueven. */
  fixed?: number;
  /** Guarda el orden nuevo. `false`: no se pudo, y vuelve como estaba. */
  onOrder: (ids: string[]) => Promise<boolean>;
}
export interface Sortable<T extends SortItem> {
  /** En el orden que se ve: el recién elegido, aunque aún se esté guardando. */
  items: T[];
  axis: 'x' | 'y';
  itemProps: (id: string) => { ref: RefCallback<HTMLElement>; 'data-lifted'?: ''; 'data-drop'?: 'before' | 'after' };
  grip: (id: string) => GripBind;
  /** Dilo en la pantalla una vez: anuncia a los lectores dónde quedó. */
  status: ReactNode;
}
export interface GripBind {
  name: string;
  axis: 'x' | 'y';
  index: number;
  total: number;
  fixed: number;
  moveBy: (to: number) => void;
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
}

/** Hasta aquí es un toque; más allá, un arrastre. */
const THRESHOLD = 5;
const EDGE = 72;

export function useSortable<T extends SortItem>({ items, axis = 'y', fixed = 0, onOrder }: SortableOptions<T>): Sortable<T> {
  const t = useT();
  const nodes = useRef(new Map<string, HTMLElement>());
  const refs = useRef(new Map<string, RefCallback<HTMLElement>>());
  const before = useRef<Map<string, DOMRect> | null>(null);
  const [pending, setPending] = useState<string[] | null>(null);
  const [drag, setDrag] = useState<{ id: string; from: number; to: number } | null>(null);
  const [said, setSaid] = useState('');

  const incoming = items.map((i) => i.id).join();
  useEffect(() => setPending(null), [incoming]);
  const sorted = pending === null ? [...items] : pending.flatMap((id) => items.find((i) => i.id === id) ?? []);
  const order = sorted.map((i) => i.id);

  // Lo que cambió de sitio llega deslizándose desde donde estaba.
  useLayoutEffect(() => {
    const from = before.current;
    before.current = null;
    if (from === null || prefersReducedMotion()) return;
    for (const [id, el] of nodes.current) {
      const was = from.get(id);
      if (was === undefined) continue;
      const now = el.getBoundingClientRect();
      const [dx, dy] = [was.left - now.left, was.top - now.top];
      if (Math.abs(dx) + Math.abs(dy) < 1) continue;
      const css = getComputedStyle(el);
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 320, easing: css.getPropertyValue('--ease-spatial-fast').trim() || 'ease-out' });
    }
  });

  const place = (id: string, to: number) => {
    const from = order.indexOf(id);
    const target = Math.max(fixed, Math.min(to, order.length - 1));
    const item = sorted[from];
    if (item === undefined || from < fixed || target === from) return;
    before.current = new Map([...nodes.current].map(([k, el]) => [k, el.getBoundingClientRect()]));
    nodes.current.get(id)?.style.removeProperty('translate');
    const next = moveTo(order, from, target);
    setPending(next);
    setSaid(t('common.sort.moved', { name: item.name, position: target + 1, total: order.length }));
    void onOrder(next).then((ok) => {
      if (!ok) setPending(null);
    });
  };
  const latest = useRef(place);
  latest.current = place;

  const start = (e: PointerEvent<HTMLElement>, id: string) => {
    const el = nodes.current.get(id);
    const from = order.indexOf(id);
    if (e.button !== 0 || el === undefined || from < fixed) return;
    const grip = e.currentTarget;
    const pointer = e.pointerId;
    const y = axis === 'y';
    const at = (ev: { clientX: number; clientY: number }) => (y ? ev.clientY + window.scrollY : ev.clientX);
    const origin = at(e);
    const centers = order.map((k) => {
      const r = nodes.current.get(k)?.getBoundingClientRect();
      return r === undefined ? 0 : y ? r.top + r.height / 2 + window.scrollY : r.left + r.width / 2;
    });
    let moving = false;
    let to = from;
    let last = e.nativeEvent;
    let frame = 0;

    const paint = () => {
      const delta = at(last) - origin;
      el.style.translate = y ? `0 ${delta}px` : `${delta}px 0`;
      const next = dropIndex(centers, from, (centers[from] ?? 0) + delta, fixed);
      if (next !== to) {
        to = next;
        setDrag({ id, from, to });
      }
    };
    /** Cerca del borde, la página se corre sola. */
    const roll = () => {
      frame = requestAnimationFrame(roll);
      const over = last.clientY < EDGE ? last.clientY - EDGE : last.clientY > window.innerHeight - EDGE ? last.clientY - window.innerHeight + EDGE : 0;
      if (over === 0) return;
      window.scrollBy({ top: over / 6, behavior: 'instant' });
      paint();
    };
    const move = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      last = ev;
      if (!moving) {
        if (Math.abs(at(ev) - origin) < THRESHOLD) return;
        moving = true;
        setDrag({ id, from, to });
        if (y) frame = requestAnimationFrame(roll);
      }
      paint();
    };
    const end = (ev?: globalThis.PointerEvent) => {
      if (ev !== undefined && ev.pointerId !== pointer) return;
      cancelAnimationFrame(frame);
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', drop);
      grip.removeEventListener('pointercancel', end);
      grip.removeEventListener('lostpointercapture', end);
      document.removeEventListener('keydown', escape, true);
      if (moving) {
        // El clic que sigue a soltar no abre el menú.
        const swallow = (c: Event) => {
          c.preventDefault();
          c.stopPropagation();
        };
        grip.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => grip.removeEventListener('click', swallow, { capture: true }), 0);
      }
      moving = false;
      setDrag(null);
    };
    const drop = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      const moved = moving && to !== from;
      if (moved) latest.current(id, to);
      end();
      settle(el, moved);
    };
    const escape = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape' || !moving) return;
      ev.preventDefault();
      ev.stopPropagation();
      end();
      settle(el, false);
    };
    grip.setPointerCapture(pointer);
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', drop);
    grip.addEventListener('pointercancel', end);
    grip.addEventListener('lostpointercapture', end);
    document.addEventListener('keydown', escape, true);
  };

  // Si se va la pantalla o se cancela el gesto, nada se queda levantado.
  useEffect(() => {
    if (drag !== null) return;
    for (const el of nodes.current.values()) el.style.removeProperty('translate');
  }, [drag]);

  const refOf = useCallback((id: string): RefCallback<HTMLElement> => {
    let ref = refs.current.get(id);
    if (ref === undefined) {
      ref = (el) => {
        if (el === null) nodes.current.delete(id);
        else nodes.current.set(id, el);
      };
      refs.current.set(id, ref);
    }
    return ref;
  }, []);

  const mark = drag === null || drag.to === drag.from ? null : { id: order[drag.to], side: drag.to < drag.from ? ('before' as const) : ('after' as const) };
  return {
    items: sorted,
    axis,
    itemProps: (id) => ({ ref: refOf(id), ...(drag?.id === id ? { 'data-lifted': '' as const } : {}), ...(mark?.id === id ? { 'data-drop': mark.side } : {}) }),
    grip: (id) => ({
      name: items.find((i) => i.id === id)?.name ?? '',
      axis,
      index: order.indexOf(id),
      total: order.length,
      fixed,
      moveBy: (to) => place(id, to),
      onPointerDown: (e) => start(e, id),
    }),
    status: (
      <p className="visually-hidden" role="status">
        {said}
      </p>
    ),
  };
}

/** Lo soltado sin cambiar de sitio vuelve al suyo. Lo que sí cambió lo anima el orden nuevo. */
function settle(el: HTMLElement, moved: boolean) {
  const from = el.style.translate;
  if (moved || from === '' || prefersReducedMotion()) return;
  el.style.removeProperty('translate');
  el.animate([{ translate: from }, { translate: '0 0' }], { duration: 200, easing: 'ease-out' });
}

/** Dónde se coge. Tocarla abre las mismas opciones escritas; con flechas se mueve sin abrir nada. */
export function SortGrip({ bind, remove, children, className }: { bind: GripBind; remove?: { label: string; onSelect: () => void } | undefined; children?: ReactNode; className?: string }) {
  const t = useT();
  const { index, total, fixed, axis, moveBy, name } = bind;
  const y = axis === 'y';
  const first = index <= fixed;
  const last = index >= total - 1;
  const items: MenuItem[] = [
    { id: 'prev', label: t(y ? 'common.sort.up' : 'common.sort.left'), icon: y ? ArrowUp : ArrowLeft, disabled: first, onSelect: () => moveBy(index - 1) },
    { id: 'next', label: t(y ? 'common.sort.down' : 'common.sort.right'), icon: y ? ArrowDown : ArrowRight, disabled: last, onSelect: () => moveBy(index + 1) },
    ...(total > 3
      ? [
          { id: 'first', label: t('common.sort.first'), icon: ArrowUpToLine, disabled: first, onSelect: () => moveBy(fixed) },
          { id: 'last', label: t('common.sort.last'), icon: ArrowDownToLine, disabled: last, onSelect: () => moveBy(total - 1) },
        ]
      : []),
    ...(remove === undefined ? [] : [{ id: 'remove', label: remove.label, icon: Minus, onSelect: remove.onSelect }]),
  ];
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const to = { ArrowUp: index - 1, ArrowLeft: index - 1, ArrowDown: index + 1, ArrowRight: index + 1, Home: fixed, End: total - 1 }[e.key];
    if (to === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    moveBy(to);
    // El orden nuevo mueve el nodo: el foco se queda en el asa.
    const el = e.currentTarget;
    requestAnimationFrame(() => el.focus({ preventScroll: false }));
  };
  const Icon = y ? GripVertical : GripHorizontal;
  return (
    <Menu
      label={t('common.sort.move', { name })}
      items={items}
      trigger={({ style, ...props }) => (
        <button type="button" className={cx('ui-grip', className)} style={style} {...props} onPointerDown={bind.onPointerDown} onKeyDown={onKeyDown}>
          {children ?? <Icon aria-hidden="true" />}
        </button>
      )}
    />
  );
}
