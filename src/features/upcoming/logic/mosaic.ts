// El mosaico de Fijos: el mes que entra, partido en lo que ya tiene dueño y lo que queda. El tamaño de cada pieza es lo que
// pesa al mes. Todo en partes de 0 a 1: la caja que lo pinta pone las medidas.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Tile<T> extends Box {
  item: T;
}

/** Lo alargada que queda la peor pieza de una tira. */
const worst = (row: readonly number[], side: number): number => {
  const sum = row.reduce((n, a) => n + a, 0);
  return Math.max((side * side * Math.max(...row)) / (sum * sum), (sum * sum) / (side * side * Math.min(...row)));
};

/**
 * Reparte `box` entre `items` según su peso, con piezas lo más cuadradas posible (Bruls, Huizing y Van Wijk, «Squarified
 * Treemaps»). `aspect`: cuántas veces más ancha que alta es la caja de verdad. Llegan de más a menos peso.
 */
export function mosaic<T>(items: readonly T[], weight: (item: T) => number, aspect: number, box: Box = { x: 0, y: 0, w: 1, h: 1 }): Tile<T>[] {
  const list = items.filter((i) => weight(i) > 0);
  const total = list.reduce((n, i) => n + weight(i), 0);
  if (total <= 0 || box.w <= 0 || box.h <= 0) return [];
  // Se trabaja en una caja con sus proporciones reales y se devuelve en partes.
  let [x, y, w, h] = [0, 0, box.w * aspect, box.h];
  const area = (w * h) / total;
  const out: Tile<T>[] = [];
  let at = 0;
  while (at < list.length) {
    const side = Math.min(w, h);
    const row: number[] = [weight(list[at]!) * area];
    while (at + row.length < list.length) {
      const next = weight(list[at + row.length]!) * area;
      if (worst([...row, next], side) > worst(row, side)) break;
      row.push(next);
    }
    const thick = row.reduce((n, a) => n + a, 0) / side;
    let along = 0;
    row.forEach((a, i) => {
      const long = a / thick;
      const b = w >= h ? { x, y: y + along, w: thick, h: long } : { x: x + along, y, w: long, h: thick };
      out.push({ item: list[at + i]!, x: box.x + b.x / aspect, y: box.y + b.y, w: b.w / aspect, h: b.h });
      along += long;
    });
    if (w >= h) [x, w] = [x + thick, w - thick];
    else [y, h] = [y + thick, h - thick];
    at += row.length;
  }
  return out;
}

/** Con más, o de menos peso que esto, las piezas ya no se distinguen: van juntas. */
const MOST = 12;
const LEAST = 0.005;

/** Lo que se dibuja con su nombre y lo que va junto, detrás. De más a menos peso. */
export function gather<T>(items: readonly T[], weight: (item: T) => number, most = MOST): { shown: T[]; rest: T[] } {
  const list = items.filter((i) => weight(i) > 0).sort((a, b) => weight(b) - weight(a));
  const total = list.reduce((n, i) => n + weight(i), 0);
  let n = 0;
  while (n < list.length && n < most && (n < 2 || weight(list[n]!) / total >= LEAST)) n += 1;
  // Una sola suelta se dibuja como las demás.
  if (list.length - n === 1) n += 1;
  return { shown: list.slice(0, n), rest: list.slice(n) };
}

/** Lo menos que ocupa una pieza, en parte del total: la de un fijo pequeño tiene que dejar ver su icono. */
const LEAST_DRAWN = 0.02;
/** El peso con el que se dibuja cada una: las pequeñas, un poco más de lo que les toca. */
export function drawnWeight<T>(items: readonly T[], weight: (item: T) => number): (item: T) => number {
  const least = items.reduce((n, i) => n + weight(i), 0) * LEAST_DRAWN;
  return (item) => Math.max(weight(item), least);
}

/** Si lo que va junto pesa más que esto, el dibujo ya no dice en qué se va el mes. */
const TOO_MUCH = 0.4;
/** ¿Se entiende pieza a pieza? Con cientos parecidos, no: casi todo cae en «y 188 más». */
export function readable<T>(items: readonly T[], weight: (item: T) => number, most = MOST): boolean {
  const sum = (list: readonly T[]) => list.reduce((n, i) => n + weight(i), 0);
  const { shown, rest } = gather(items, weight, most);
  return shown.length > 1 && sum(rest) <= TOO_MUCH * (sum(shown) + sum(rest));
}

/** Desde dónde lo que sale va a escala y, si es menos, cuánto se le da. En ancho, a la mitad de la mitad deja de leerse. */
const SCALED = { wide: { from: 0.275, drawn: 0.55 }, narrow: { from: 0.7, drawn: 0.7 } } as const;
/**
 * Qué parte del dibujo es para lo que sale: la de lo que entra fijo que ya está comprometida. Sin ingreso fijo, o si no alcanza,
 * toda. Si es poca se dibuja más grande de lo que toca, y `more` dice que lo libre sigue más allá del borde. En el teléfono lo
 * libre va debajo y empujaría la lista: ahí nunca pasa de una franja.
 */
export function splitMonth(outMinor: number, inMinor: number, room: keyof typeof SCALED = 'wide'): { share: number; more: boolean } {
  if (inMinor <= 0 || outMinor >= inMinor) return { share: 1, more: false };
  const share = outMinor / inMinor;
  const { from, drawn } = SCALED[room];
  return share < from ? { share: drawn, more: true } : { share, more: false };
}
