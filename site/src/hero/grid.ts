// El papel cuadriculado del fondo. Es una malla que se deforma: torcida al principio, hundida bajo cada papelito,
// tirada por el puntero y recorrida por la onda del sello cuando todo cuadra.

export interface Ripple {
  t: number;
  x: number;
  y: number;
}

export interface Weight {
  x: number;
  y: number;
  push: number;
  reach: number;
}

export interface GridState {
  width: number;
  height: number;
  /** Lado de un cuadro: el mismo de la libreta, para que sus líneas continúen las del fondo. */
  cell: number;
  originX: number;
  originY: number;
  /** 1 torcido del todo, 0 cuadrado. */
  bend: number;
  weights: readonly Weight[];
  pointer: { x: number; y: number; force: number };
  ripple: Ripple | null;
}

const LINE = '#1a5a38';
const TILT = (-3.2 * Math.PI) / 180;
export const RIPPLE_SPEED = 1250;

let points = new Float32Array(0);

export function drawGrid(g: CanvasRenderingContext2D, s: GridState): void {
  const { width, height, cell, bend, ripple, pointer } = s;
  const half = cell / 2;
  const columns = Math.ceil(width / half) + 6;
  const rows = Math.ceil(height / half) + 6;
  if (points.length < columns * rows * 2) points = new Float32Array(columns * rows * 2);
  const p = points;
  const sin = Math.sin(TILT * bend);
  const cos = Math.cos(TILT * bend);
  const wave = cell * 0.46 * bend;

  for (let j = 0, n = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++, n += 2) {
      let x = s.originX + (i - 3) * half - cell;
      let y = s.originY + (j - 3) * half - cell;
      if (Math.abs(bend) > 0.001) {
        const u = i * 0.5;
        const v = j * 0.5;
        const cx = x - width / 2;
        const cy = y - height / 2;
        x = width / 2 + cx * cos - cy * sin + wave * (0.62 * Math.sin(v * 0.62 + u * 0.23 + 1.3) + 0.38 * Math.sin(v * 0.29 - u * 0.41 + 4));
        y = height / 2 + cx * sin + cy * cos + wave * (0.62 * Math.sin(u * 0.57 - v * 0.19 + 0.4) + 0.38 * Math.sin(u * 0.31 + v * 0.37 + 2.2));
      }
      for (const w of s.weights) {
        const dx = x - w.x;
        const dy = y - w.y;
        const d2 = dx * dx + dy * dy;
        const e = d2 / (2 * w.reach * w.reach);
        if (e >= 5) continue;
        const f = (w.push * Math.exp(-e)) / (Math.sqrt(d2) + 14);
        x += dx * f;
        y += dy * f;
      }
      if (pointer.force > 0.05) {
        const dx = x - pointer.x;
        const dy = y - pointer.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 60_000) {
          const f = (pointer.force * Math.exp(-d2 / 13_000)) / (Math.sqrt(d2) + 20);
          x -= dx * f;
          y -= dy * f;
        }
      }
      if (ripple) {
        const dx = x - ripple.x;
        const dy = y - ripple.y;
        const d = Math.sqrt(dx * dx + dy * dy) + 1;
        const w = (d - ripple.t * RIPPLE_SPEED) / 95;
        if (w > -3 && w < 3) {
          const f = (24 * Math.exp(-ripple.t * 1.5) * Math.exp(-w * w)) / d;
          x += dx * f;
          y += dy * f;
        }
      }
      p[n] = x;
      p[n + 1] = y;
    }
  }

  const X = (i: number, j: number) => p[(j * columns + i) * 2] ?? 0;
  const Y = (i: number, j: number) => p[(j * columns + i) * 2 + 1] ?? 0;

  g.clearRect(0, 0, width, height);
  g.lineJoin = 'round';
  g.strokeStyle = LINE;
  g.lineWidth = 1.25;
  g.beginPath();
  // La malla va a medio cuadro; se trazan solo las líneas enteras, que son las que siguen a la libreta.
  for (let j = 1; j < rows; j += 2) {
    g.moveTo(X(0, j), Y(0, j));
    for (let i = 1; i < columns; i++) g.lineTo(X(i, j), Y(i, j));
  }
  for (let i = 1; i < columns; i += 2) {
    g.moveTo(X(i, 0), Y(i, 0));
    for (let j = 1; j < rows; j++) g.lineTo(X(i, j), Y(i, j));
  }
  g.stroke();
  if (!ripple) return;

  // La onda enciende los tramos por los que pasa, en tres intensidades: un trazo por intensidad, no por tramo.
  const front = ripple.t * RIPPLE_SPEED;
  const fade = Math.max(0, 1 - ripple.t / 1.5);
  const glow = (i: number, j: number) => {
    const d = Math.hypot(X(i, j) - ripple.x, Y(i, j) - ripple.y) - front;
    return Math.exp(-(d * d) / 15_000);
  };
  g.lineWidth = 2;
  for (const [alpha, from, to] of [[0.24, 0.12, 0.4], [0.48, 0.4, 0.75], [0.72, 0.75, 2]] as const) {
    g.beginPath();
    g.strokeStyle = `rgb(198 252 80 / ${(alpha * fade).toFixed(3)})`;
    const lit = (i: number, j: number) => {
      const q = glow(i, j);
      return q > from && q <= to;
    };
    for (let j = 1; j < rows; j += 2) {
      for (let i = 1; i < columns; i++) {
        if (!lit(i, j)) continue;
        g.moveTo(X(i - 1, j), Y(i - 1, j));
        g.lineTo(X(i, j), Y(i, j));
      }
    }
    for (let i = 1; i < columns; i += 2) {
      for (let j = 1; j < rows; j++) {
        if (!lit(i, j)) continue;
        g.moveTo(X(i, j - 1), Y(i, j - 1));
        g.lineTo(X(i, j), Y(i, j));
      }
    }
    g.stroke();
  }
}
