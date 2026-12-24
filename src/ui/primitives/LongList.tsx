// Una lista que puede ser muy larga dentro de una página: con pocas filas es una `List` normal; con muchas, solo se pintan
// las que se ven. Las filas miden lo que midan. Dentro de una hoja no sirve: se desplaza con la ventana.
import { useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import type { ListItemProps } from './List';
import { List } from './List';

/** Hasta aquí se pintan todas: el buscador del navegador las encuentra y no hay nada que medir. */
const ALL_AT_ONCE = 60;

export interface LongListHandle {
  /** Trae la fila a la pantalla, para que el teclado pueda enfocarla (`useListKeys.scrollTo`). */
  scrollTo: (index: number) => void;
}

export interface LongListProps<T> {
  items: readonly T[];
  keyOf: (item: T) => string;
  label: string;
  /** Lo que suele medir una fila, en píxeles, antes de verla. */
  estimate?: number;
  ref?: Ref<LongListHandle>;
  /** `place` va tal cual a la fila: redondea las esquinas de los extremos. */
  children: (item: T, place: ListItemProps['place']) => ReactNode;
}

export function LongList<T>(props: LongListProps<T>) {
  return props.items.length > ALL_AT_ONCE ? <Windowed {...props} /> : <Whole {...props} />;
}

function Whole<T>({ items, keyOf, label, ref, children }: LongListProps<T>) {
  useImperativeHandle(ref, () => ({ scrollTo: () => undefined }), []);
  return (
    <List label={label}>
      {items.map((item) => (
        <div role="listitem" key={keyOf(item)}>
          {children(item, undefined)}
        </div>
      ))}
    </List>
  );
}

function Windowed<T>({ items, keyOf, label, estimate = 64, ref, children }: LongListProps<T>) {
  const list = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  // Lo de encima cambia de alto (se resuelve una línea, se abre un pliegue): la lista empieza en otro sitio.
  useLayoutEffect(() => {
    const el = list.current;
    if (el === null) return;
    const measure = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      setMargin((m) => (Math.abs(m - top) < 1 ? m : top));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(document.body);
    return () => watch.disconnect();
  }, []);
  const v = useWindowVirtualizer({ count: items.length, estimateSize: () => estimate, overscan: 8, scrollMargin: margin, getItemKey: (i) => (items[i] === undefined ? i : keyOf(items[i])) });
  useImperativeHandle(ref, () => ({ scrollTo: (index) => v.scrollToIndex(index) }), [v]);
  return (
    <div ref={list} role="list" aria-label={label} className="ui-longlist" style={{ blockSize: v.getTotalSize() }}>
      {v.getVirtualItems().map((vi) => {
        const item = items[vi.index];
        if (item === undefined) return null;
        return (
          <div key={vi.key} ref={v.measureElement} data-index={vi.index} role="listitem" aria-setsize={items.length} aria-posinset={vi.index + 1} style={{ transform: `translateY(${vi.start - margin}px)` }}>
            {children(item, vi.index === 0 ? 'first' : vi.index === items.length - 1 ? 'last' : 'middle')}
          </div>
        );
      })}
    </div>
  );
}
