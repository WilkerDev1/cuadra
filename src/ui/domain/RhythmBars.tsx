// El ritmo de un periodo: en cada paso (un día, una semana, un mes), lo que entró hacia arriba y lo que salió hacia abajo.
// Se toca un paso o se arrastra un tramo para quedarse con él. Da la forma, no la medida: la altura va por raíz cuadrada,
// para que un día de sueldo no aplaste a los demás. Las cifras las dice quien lo usa.
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { Minor } from '../../core/types';
import { cx } from '../lib';

export type RhythmRange = readonly [first: number, last: number];

export interface RhythmColumn {
  id: string;
  /** Todo lo que se ve, dicho: «miércoles 23 dic, entró RD$46,975.00, salió RD$2,200.00». */
  label: string;
  inMinor: Minor;
  outMinor: Minor;
  /** Lo que tiene fecha de más adelante: va hueco. */
  later?: { inMinor: Minor; outMinor: Minor } | null;
  /** Lo escrito debajo. `null` donde no va nada. */
  tick: string | null;
  now?: boolean;
  /** Sábado o domingo. */
  weekend?: boolean;
}

export interface RhythmBarsProps {
  label: string;
  /** De corrido, sin huecos. */
  columns: readonly RhythmColumn[];
  selected: RhythmRange | null;
  /** La lista va de un solo lado: el otro se apaga. */
  only?: 'in' | 'out' | undefined;
  /** Al soltar. `null`: se quita el tramo. */
  onSelect: (range: RhythmRange | null) => void;
  /** Mientras se arrastra o se mantiene una flecha, para que las cifras de arriba vayan cambiando. */
  onDraft?: (range: RhythmRange | null) => void;
  /** Cómo se llama un tramo: «19 al 20 dic». Sale mientras se elige. */
  name: (range: RhythmRange) => string;
  className?: string;
}

/** Que lo más pequeño se vea: de aquí hacia arriba. */
const FLOOR = 0.07;

export function RhythmBars({ label, columns, selected, only, onSelect, onDraft, name, className }: RhythmBarsProps) {
  const id = useId();
  const plot = useRef<HTMLDivElement>(null);
  /** De dónde se empezó a arrastrar, o la punta que no se mueve con las flechas. */
  const from = useRef<number | null>(null);
  const [draft, setDraftState] = useState<RhythmRange | null>(null);
  const live = useRef<RhythmRange | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const setDraft = (range: RhythmRange | null) => {
    if (range?.[0] === live.current?.[0] && range?.[1] === live.current?.[1]) return;
    live.current = range;
    setDraftState(range);
    onDraft?.(range);
  };
  const most = Math.max(1, ...columns.flatMap((c) => [c.inMinor, c.outMinor, c.later?.inMinor ?? 0, c.later?.outMinor ?? 0]));
  const height = (minor: Minor) => ({ '--h': minor <= 0 ? 0 : FLOOR + (1 - FLOOR) * Math.sqrt(minor / most) }) as CSSProperties;
  const at = (e: PointerEvent) => {
    const box = plot.current!.getBoundingClientRect();
    return Math.max(0, Math.min(columns.length - 1, Math.floor(((e.clientX - box.left) / box.width) * columns.length)));
  };
  const span = (a: number, b: number): RhythmRange => (a < b ? [a, b] : [b, a]);
  /** Se queda lo que se estaba eligiendo. El mismo paso otra vez, solo él, lo suelta. */
  const commit = (toggles: boolean) => {
    const range = live.current;
    if (range === null) return;
    live.current = null;
    setDraftState(null);
    onDraft?.(null);
    const same = selected !== null && selected[0] === range[0] && selected[1] === range[1];
    if (same && !toggles) return;
    onSelect(same ? null : range);
  };
  const drop = () => {
    from.current = null;
    setDraft(null);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && (live.current !== null || selected !== null)) {
      e.preventDefault();
      drop();
      if (selected !== null) onSelect(null);
      return;
    }
    const now = live.current ?? selected;
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, Home: -Infinity, End: Infinity }[e.key];
    if (step === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const start = columns.findIndex((c) => c.now === true);
    const clamp = (i: number) => Math.max(0, Math.min(columns.length - 1, i));
    if (now === null) {
      from.current = clamp(Number.isFinite(step) ? (start < 0 ? columns.length - 1 : start) : step);
      return setDraft([from.current, from.current]);
    }
    // Con Mayús crece desde donde se empezó; sin ella, se corre entero a un paso.
    const anchor = e.shiftKey ? (from.current ?? now[0]) : null;
    const tip = anchor === null ? (step > 0 ? now[1] : now[0]) : now[0] === anchor ? now[1] : now[0];
    const next = clamp(tip + step);
    if (anchor === null) from.current = next;
    setDraft(anchor === null ? [next, next] : span(anchor, next));
    return undefined;
  };

  const shown = draft ?? selected;
  const bubble = draft ?? (over === null ? null : ([over, over] as const));
  const middle = bubble === null ? 0 : ((bubble[0] + bubble[1] + 1) / 2 / columns.length) * 100;
  return (
    <div className={cx('ui-rhythm', className)} data-only={only} data-picked={shown !== null || undefined} data-drafting={draft !== null || undefined}>
      <div
        ref={plot}
        className="ui-rhythm__plot"
        role="listbox"
        aria-label={label}
        aria-orientation="horizontal"
        aria-multiselectable="true"
        aria-activedescendant={shown === null ? undefined : `${id}-${from.current === shown[0] ? shown[1] : shown[0]}`}
        tabIndex={0}
        onKeyDown={onKey}
        onKeyUp={() => (from.current === null ? undefined : commit(false))}
        onBlur={() => commit(false)}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          from.current = at(e);
          plot.current!.setPointerCapture(e.pointerId);
          setDraft([from.current, from.current]);
        }}
        onPointerMove={(e) => {
          const i = at(e);
          if (e.pointerType === 'mouse') setOver(i);
          if (from.current !== null && plot.current!.hasPointerCapture(e.pointerId)) setDraft(span(from.current, i));
        }}
        onPointerUp={() => commit(true)}
        onPointerCancel={drop}
        onPointerLeave={() => setOver(null)}
      >
        {columns.map((c, i) => {
          const ahead = c.inMinor === 0 && c.outMinor === 0 && c.later != null;
          const on = shown !== null && i >= shown[0] && i <= shown[1];
          return (
            <div
              key={c.id}
              id={`${id}-${i}`}
              role="option"
              aria-label={c.label}
              aria-selected={on}
              className="ui-rhythm__step"
              data-ahead={ahead || undefined}
              data-now={c.now === true || undefined}
              data-weekend={c.weekend === true || undefined}
              data-edge={on ? (shown[0] === shown[1] ? 'only' : i === shown[0] ? 'first' : i === shown[1] ? 'last' : 'middle') : undefined}
            >
              <i data-way="in" style={height(ahead ? c.later!.inMinor : c.inMinor)} />
              <i data-way="out" style={height(ahead ? c.later!.outMinor : c.outMinor)} />
              <small>{c.tick}</small>
            </div>
          );
        })}
        {bubble === null ? null : (
          <span className="ui-rhythm__say" aria-hidden="true" style={{ '--at': `${middle}%` } as CSSProperties}>
            {name(bubble)}
          </span>
        )}
      </div>
    </div>
  );
}
