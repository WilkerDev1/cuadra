// Una lista por días, virtualizada, con el desplazamiento de la página. Se pinta solo lo que se ve, más la cabecera del día que toca,
// que queda pegada arriba.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { defaultRangeExtractor, useWindowVirtualizer, type Range } from '@tanstack/react-virtual';
import { activeDayIndex, type DayListItem } from './dayList';

/** Medidas de los tokens en píxeles, y las vuelve a mirar si cambian (ratón, texto grande, densidad). */
export function useTokenPx<K extends string>(tokens: Readonly<Record<K, string>>): Record<K, number> {
  const names = Object.keys(tokens) as K[];
  const [px, setPx] = useState<Record<K, number>>(() => Object.fromEntries(names.map((n) => [n, 0])) as Record<K, number>);
  const wanted = useRef(tokens);
  useLayoutEffect(() => {
    const probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:absolute;visibility:hidden;inset:0 auto auto 0;inline-size:0;pointer-events:none';
    const bars = names.map((name) => {
      const bar = document.createElement('div');
      bar.style.blockSize = wanted.current[name];
      probe.append(bar);
      return bar;
    });
    // Dentro del marco: sus propiedades (`--sticky-top`) no existen fuera de él.
    (document.getElementById('main') ?? document.body).append(probe);
    const read = () => {
      const next = Object.fromEntries(names.map((name, i) => [name, bars[i]!.getBoundingClientRect().height])) as Record<K, number>;
      setPx((now) => (names.every((n) => now[n] === next[n]) ? now : next));
    };
    read();
    const watch = new ResizeObserver(read);
    for (const bar of bars) watch.observe(bar);
    return () => {
      watch.disconnect();
      probe.remove();
    };
  }, []);
  return px;
}

/** Dónde empieza la lista en la página, sin contar lo que hay pegado arriba. */
function useScrollMargin(ref: RefObject<HTMLElement | null>, above: number): number {
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const measure = () => {
      const top = el.getBoundingClientRect().top + window.scrollY - above;
      setMargin((m) => (Math.abs(m - top) < 1 ? m : top));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(document.body);
    if (el.parentElement !== null) watch.observe(el.parentElement);
    return () => watch.disconnect();
  }, [ref, above]);
  return margin;
}

export interface VirtualDaysOptions {
  /** El elemento que contiene las filas: la lista, o el cuerpo de la tabla. */
  ref: RefObject<HTMLElement | null>;
  row: number;
  day: number;
  /** Alto de lo pegado arriba: el encabezado del marco y, en la tabla, los nombres de las columnas. */
  above: number;
  onEnd: () => void;
}

export function useVirtualDays(items: readonly DayListItem[], { ref, row, day, above, onEnd }: VirtualDaysOptions) {
  const margin = useScrollMargin(ref, above);
  const days = useMemo(() => items.flatMap((it, i) => (it.type === 'day' ? [i] : [])), [items]);
  const active = useRef<number | null>(null);
  const rangeExtractor = useCallback(
    (range: Range) => {
      active.current = activeDayIndex(items, days, range.startIndex);
      const seen = defaultRangeExtractor(range);
      return active.current === null || seen.includes(active.current) ? seen : [active.current, ...seen];
    },
    [items, days],
  );
  const v = useWindowVirtualizer({
    count: items.length,
    estimateSize: (i) => (items[i]?.type === 'day' ? day : row) || 56,
    overscan: 8,
    scrollMargin: margin,
    // Una fila traída con el teclado no queda debajo de la cabecera de su día.
    scrollPaddingStart: day,
    rangeExtractor,
    getItemKey: (i) => items[i]?.key ?? i,
  });
  // Con otra medida de fila (de ratón a dedo, letra más grande), lo estimado se rehace y lo que está a la vista se mide de nuevo:
  // si no, las filas de alto libre se quedan con la medida supuesta y se tapan.
  useEffect(() => {
    v.measure();
    v.getTotalSize(); // Con lo supuesto ya puesto, o medir lo mismo que antes no contaría como cambio.
    v.elementsCache.forEach((el) => v.measureElement(el as HTMLElement));
  }, [v, row, day]);
  const virtual = v.getVirtualItems();
  const last = virtual.at(-1)?.index ?? -1;
  useEffect(() => {
    if (last >= items.length - 20) onEnd();
  }, [last, items.length, onEnd]);
  /** Dónde va cada día entero, aunque de él solo se vea un trozo: para pintarlo en su propia caja, con su cabecera pegada dentro. */
  const blocks = useMemo(() => {
    const byDay: Array<{ day: number; seen: typeof virtual }> = [];
    let k = -1;
    for (const vi of virtual) {
      while (k + 1 < days.length && days[k + 1]! <= vi.index) k += 1;
      const day = k < 0 ? 0 : days[k]!;
      const at = byDay.at(-1);
      if (at?.day === day) at.seen.push(vi);
      else byDay.push({ day, seen: [vi] });
    }
    return byDay.map(({ day, seen }) => {
      const next = days.find((d) => d > day);
      const all = v.measurementsCache;
      const start = (all[day]?.start ?? margin) - margin;
      const end = (next === undefined ? v.getTotalSize() + margin : (all[next]?.start ?? margin)) - margin;
      return { day, start, size: end - start, seen };
    });
  }, [v, virtual, days, margin]);
  return { v, virtual, margin, active: active.current, blocks };
}
