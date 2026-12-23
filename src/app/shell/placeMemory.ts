// Dónde estaba la persona en cada entrada del historial: el desplazamiento y lo último que tocó. Al volver, la pantalla
// se vuelve a montar y sus datos pueden tardar, así que se espera a que la página dé de sí y a que la fila exista.

/** Cómo reencontrar un elemento que ya no es el mismo nodo. */
export interface Locator {
  by: 'id' | 'href' | 'text';
  value: string;
  /** Cuál de los que coinciden, en orden de documento. */
  nth: number;
}

export interface Place {
  top: number;
  focus: Locator | null;
}

const LIMIT = 100;
const STORE = 'cuadra.places';
const places = new Map<string, Place>();

/** Lo que guarda la pestaña al recargar: solo desplazamientos, nunca textos de la libreta. */
function load(): void {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(STORE) ?? '[]') as [string, number][];
    for (const [key, top] of saved) if (typeof key === 'string' && typeof top === 'number') places.set(key, { top, focus: null });
  } catch {
    /* sin sessionStorage: se empieza de cero */
  }
}

let started = false;
function start(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  load();
  window.history.scrollRestoration = 'manual';
  window.addEventListener('pagehide', () => {
    try {
      window.sessionStorage.setItem(STORE, JSON.stringify([...places].map(([key, p]) => [key, Math.round(p.top)])));
    } catch {
      /* lleno o bloqueado: no pasa nada */
    }
  });
}

export function placeOf(key: string): Place | undefined {
  start();
  return places.get(key);
}

export function remember(key: string, patch: Partial<Place>): void {
  start();
  const place = { ...(places.get(key) ?? { top: 0, focus: null }), ...patch };
  // Al final del mapa: se olvida la entrada que lleva más tiempo sin usarse.
  places.delete(key);
  places.set(key, place);
  if (places.size > LIMIT) places.delete(places.keys().next().value as string);
}

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex="0"]';
const textOf = (el: Element) => (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
/** Los de `useId` cambian al volver a montar. */
const stableId = (id: string) => id !== '' && !/^[:«_]/.test(id);

function matching(root: ParentNode, by: Locator['by'], value: string): HTMLElement[] {
  if (by === 'id') return [...root.querySelectorAll<HTMLElement>(`[id="${CSS.escape(value)}"]`)];
  if (by === 'href') return [...root.querySelectorAll<HTMLElement>('a[href]')].filter((a) => a.getAttribute('href') === value);
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => textOf(el) === value);
}

/** Lo que se tocó, descrito para encontrarlo después. Dentro de un menú, lo que lo abrió. */
export function locate(root: HTMLElement, target: Element): Locator | null {
  const pop = target.closest('[popover]');
  const el = pop === null ? target.closest(FOCUSABLE) : root.querySelector(`[popovertarget="${CSS.escape(pop.id)}"]`);
  if (el === null || !root.contains(el)) return null;
  const href = el.getAttribute('href');
  const by = stableId(el.id) ? 'id' : href !== null ? 'href' : 'text';
  const value = by === 'id' ? el.id : by === 'href' ? (href ?? '') : textOf(el);
  if (value === '') return null;
  return { by, value, nth: Math.max(0, matching(root, by, value).indexOf(el as HTMLElement)) };
}

export function find(root: HTMLElement, locator: Locator): HTMLElement | null {
  const found = matching(root, locator.by, locator.value);
  return found[locator.nth] ?? found[0] ?? null;
}

/** Lo que se desplaza: la ventana o el cuerpo de una hoja. */
export interface Scroller {
  target: EventTarget;
  top(): number;
  max(): number;
  to(top: number): void;
}

export const windowScroller: Scroller = {
  get target() {
    return window;
  },
  top: () => window.scrollY,
  max: () => document.documentElement.scrollHeight - window.innerHeight,
  to: (top) => window.scrollTo({ top, behavior: 'instant' }),
};

export function elementScroller(el: HTMLElement): Scroller {
  return { target: el, top: () => el.scrollTop, max: () => el.scrollHeight - el.clientHeight, to: (top) => el.scrollTo({ top, behavior: 'instant' }) };
}

const PATIENCE = 3000;
const TAKES_OVER = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * Vuelve a un sitio. Lo intenta ya y en cada fotograma hasta que la página llegue y la fila exista; si la persona se
 * mueve antes, manda ella. `onMissing` avisa de que la fila no apareció. Devuelve cómo dejarlo.
 */
export function returnTo(place: Place, root: HTMLElement, scroller: Scroller, opts: { focus: boolean; onMissing?: () => void }): { cancel(): void; done(): boolean } {
  const until = performance.now() + PATIENCE;
  let frame = 0;
  let over = false;
  let arrived = place.top <= 0;
  const stop = () => {
    over = true;
    cancelAnimationFrame(frame);
    for (const type of TAKES_OVER) window.removeEventListener(type, stop, true);
  };
  const step = () => {
    const late = performance.now() > until;
    if (!arrived && (late || scroller.max() >= place.top - 1)) {
      scroller.to(place.top);
      arrived = true;
    }
    const row = arrived && opts.focus && place.focus !== null ? find(root, place.focus) : null;
    row?.focus({ preventScroll: true });
    if (late && row === null) opts.onMissing?.();
    if (late || (arrived && (!opts.focus || place.focus === null || row !== null))) stop();
    else frame = requestAnimationFrame(step);
  };
  for (const type of TAKES_OVER) window.addEventListener(type, stop, { capture: true, passive: true });
  step();
  return { cancel: stop, done: () => over };
}
