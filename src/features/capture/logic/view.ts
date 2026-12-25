// Mirar un papel: ampliarlo, moverlo y girarlo sin perder el sitio. Se guarda el punto que está en el centro, no un
// desplazamiento: así el papel sigue donde iba aunque su hueco cambie de tamaño (el teclado, el divisor). Puro.
export interface PaperView {
  /** 1: todo el ancho. */
  zoom: number;
  /** Punto del papel, ya girado, que está en el centro del hueco: de 0 a 1. */
  x: number;
  y: number;
  /** Cuartos de vuelta. */
  turn: number;
}
export interface Size {
  w: number;
  h: number;
}

export const START_VIEW: PaperView = { zoom: 1, x: 0.5, y: 0, turn: 0 };
export const MAX_ZOOM = 8;

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
export const turned = (paper: Size, turn: number): Size => (turn % 2 === 0 ? paper : { w: paper.h, h: paper.w });

/** Cuántos puntos de pantalla mide un punto del papel con ese zoom. */
export const scaleOf = (view: PaperView, paper: Size, box: Size): number => (box.w / turned(paper, view.turn).w) * view.zoom;

/** Lo más lejos que se puede ver: el papel entero en su hueco. */
export function minZoom(turn: number, paper: Size, box: Size): number {
  const { w, h } = turned(paper, turn);
  return Math.min(1, box.h / ((box.w / w) * h));
}

/** El papel no se sale de su hueco dejando un vacío; si es más pequeño, queda centrado. */
export function settle(view: PaperView, paper: Size, box: Size): PaperView {
  if (box.w <= 0 || box.h <= 0 || paper.w <= 0 || paper.h <= 0) return view;
  const zoom = clamp(view.zoom, minZoom(view.turn, paper, box), MAX_ZOOM);
  const size = turned(paper, view.turn);
  const scale = scaleOf({ ...view, zoom }, paper, box);
  const axis = (at: number, long: number, room: number) => {
    const half = room / 2 / (long * scale);
    return half >= 0.5 ? 0.5 : clamp(at, half, 1 - half);
  };
  return { ...view, zoom, x: axis(view.x, size.w, box.w), y: axis(view.y, size.h, box.h) };
}

/** Arrastrar: `dx`, `dy` en puntos de pantalla. */
export function pan(view: PaperView, dx: number, dy: number, paper: Size, box: Size): PaperView {
  const size = turned(paper, view.turn);
  const scale = scaleOf(view, paper, box);
  return settle({ ...view, x: view.x - dx / (size.w * scale), y: view.y - dy / (size.h * scale) }, paper, box);
}

/** Acercar sin que se mueva lo que hay bajo `at` (desde el centro del hueco). */
export function zoomAt(view: PaperView, factor: number, at: { x: number; y: number }, paper: Size, box: Size): PaperView {
  const zoom = clamp(view.zoom * factor, minZoom(view.turn, paper, box), MAX_ZOOM);
  const size = turned(paper, view.turn);
  const before = scaleOf(view, paper, box);
  const after = scaleOf({ ...view, zoom }, paper, box);
  const shift = (along: number, long: number) => along / (long * before) - along / (long * after);
  return settle({ ...view, zoom, x: view.x + shift(at.x, size.w), y: view.y + shift(at.y, size.h) }, paper, box);
}

/** Un cuarto de vuelta a la derecha, con el mismo sitio en el centro. */
export function rotate(view: PaperView, paper: Size, box: Size): PaperView {
  return settle({ ...view, turn: (view.turn + 1) % 4, x: 1 - view.y, y: view.x }, paper, box);
}

/** El `transform` de la imagen, puesta con su centro en el del hueco. */
export function transformOf(view: PaperView, paper: Size, box: Size): string {
  const size = turned(paper, view.turn);
  const scale = scaleOf(view, paper, box);
  return `translate(-50%, -50%) translate(${(0.5 - view.x) * size.w * scale}px, ${(0.5 - view.y) * size.h * scale}px) rotate(${view.turn * 90}deg) scale(${scale})`;
}
