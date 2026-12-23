// Piezas de movimiento de la portada: un muelle, las cifras de rodillo y el formato del dinero.

export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export class Spring {
  x: number;
  to: number;
  v = 0;
  readonly #stiffness: number;
  readonly #damping: number;

  constructor(value: number, stiffness = 210, damping = 15) {
    this.x = this.to = value;
    this.#stiffness = stiffness;
    this.#damping = damping;
  }

  step(dt: number): void {
    this.v += ((this.to - this.x) * this.#stiffness - this.v * this.#damping) * dt;
    this.x += this.v * dt;
  }

  get still(): boolean {
    return Math.abs(this.to - this.x) < 0.0015 && Math.abs(this.v) < 0.01;
  }

  snap(): void {
    this.x = this.to;
    this.v = 0;
  }
}

export const isCalm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Bucle que solo corre mientras algo se mueve y se ve. `step` dice si queda movimiento; se arranca con lo que devuelve. */
export function ticker(root: Element, step: (dt: number) => boolean): () => void {
  let raf = 0;
  let last = 0;
  let visible = true;
  let owed = false;
  const frame = (now: number): void => {
    raf = 0;
    if (!visible) {
      owed = true;
      return;
    }
    const dt = Math.min(0.034, (now - last) / 1000 || 0.016);
    last = now;
    if (step(dt)) wake();
  };
  const wake = (): void => {
    if (raf) return;
    if (performance.now() - last > 80) last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? true;
    if (visible && owed) {
      owed = false;
      wake();
    }
  }).observe(root);
  return wake;
}

/** Llama una vez cuando `root` ya se ve de verdad: la fracción `part` está dentro de la pantalla. */
export function onceSeen(root: Element, part: number, run: () => void): void {
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting) return;
    observer.disconnect();
    run();
  }, { threshold: part });
  observer.observe(root);
}

export function money(cents: number, signed = false): string {
  const all = Math.abs(cents);
  const whole = String(Math.trunc(all / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
  return `${cents < 0 ? '−' : signed ? '+' : ''}${whole}.${String(all % 100).padStart(2, '0')}`;
}

/** Cifra con rodillos. Se alinea desde la derecha: solo gira lo que cambia, y la primera vez aparece ya puesta. */
export function reel(node: HTMLElement): (cents: number) => void {
  const cells: HTMLElement[] = [];
  node.textContent = '';
  // Los rodillos son un dibujo: la cifra se lee aquí.
  node.setAttribute('role', 'img');
  return (cents) => {
    node.setAttribute('aria-label', money(cents));
    const first = cells.length === 0;
    const chars = [...money(cents)].reverse();
    while (cells.length > chars.length) cells.pop()?.remove();
    chars.forEach((char, i) => {
      const digit = char >= '0' && char <= '9';
      let cell = cells[i];
      if (!cell || cell.classList.contains('d') !== digit) {
        const next = document.createElement('span');
        if (digit) {
          next.className = 'd';
          next.append(document.createElement('span'));
        }
        if (cell) cell.replaceWith(next);
        else node.prepend(next);
        cells[i] = cell = next;
        if (digit) {
          (cell.firstElementChild as HTMLElement).style.setProperty('--n', first ? char : '0');
          void cell.offsetWidth;
        }
      }
      if (digit) (cell.firstElementChild as HTMLElement).style.setProperty('--n', char);
      else cell.textContent = char;
    });
  };
}
