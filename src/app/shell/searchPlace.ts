// Dónde se abre Buscar: del botón que lo abre, con la lupa en el mismo punto. Puro: medidas dentro, medidas fuera.

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Place {
  x: number;
  y: number;
  width: number;
  height: number;
  /** El recorte del que nace: el hueco exacto del botón. `null` sin botón a la vista. */
  from: string | null;
}

export interface PlaceSources {
  /** El botón y su lupa, en coordenadas de la ventana. */
  button: { box: Box; lens: Box } | null;
  view: { width: number; height: number };
  /** Lo que mide la letra de la raíz. */
  rem: number;
  /** Ancho deseado, en rem. `full`: toda la pantalla. */
  width: number | 'full';
}

/** Dónde queda el centro de la lupa dentro del panel, en rem: los mismos números que `.search__bar`. */
const LENS = { x: 1.75, y: 2 };
const EDGE = 1;
const TALL = 38;
/** Con menos alto que esto debajo del botón, el panel sube lo justo. */
const SHORT = 32;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(value, Math.max(min, max)));

export function placeSearch({ button, view, rem, width }: PlaceSources): Place {
  const edge = EDGE * rem;
  const spot = (x: number, y: number, w: number, h: number): Place => {
    if (button === null) return { x, y, width: w, height: h, from: null };
    const { left, top, width: bw, height: bh } = button.box;
    const sides = [top - y, x + w - (left + bw), y + h - (top + bh), left - x].map((n) => `${Math.round(n)}px`).join(' ');
    return { x, y, width: w, height: h, from: `inset(${sides} round ${Math.round(Math.min(bw, bh) / 2)}px)` };
  };
  if (width === 'full') return spot(0, 0, view.width, view.height);

  const w = Math.min(width * rem, view.width - 2 * edge);
  const lens = button?.lens;
  const x = lens === undefined ? (view.width - w) / 2 : clamp(lens.left + lens.width / 2 - LENS.x * rem, edge / 2, view.width - w - edge);
  const least = Math.min(SHORT * rem, view.height - 2 * edge);
  const y = clamp(lens === undefined ? view.height * 0.1 : lens.top + lens.height / 2 - LENS.y * rem, edge / 2, view.height - edge - least);
  return spot(Math.round(x), Math.round(y), Math.round(w), Math.round(Math.min(TALL * rem, view.height - edge - y)));
}
