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

export function money(cents: number, signed = false): string {
  const all = Math.abs(cents);
  const whole = String(Math.trunc(all / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
  return `${cents < 0 ? '−' : signed ? '+' : ''}${whole}.${String(all % 100).padStart(2, '0')}`;
}

const STRIP = Array.from({ length: 10 }, (_, n) => `<i>${n}</i>`).join('');

/** Cifra con rodillos. Se alinea desde la derecha: solo gira lo que cambia, y la primera vez aparece ya puesta. */
export function reel(node: HTMLElement): (cents: number) => void {
  const cells: HTMLElement[] = [];
  node.textContent = '';
  return (cents) => {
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
          next.innerHTML = `<span>${STRIP}</span>`;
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
