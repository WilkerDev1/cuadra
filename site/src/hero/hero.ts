// Portada: el papel cuadriculado, las letras y la cuenta empiezan torcidos y se cuadran a medida que los papelitos del
// día entran en la libreta. Sin JavaScript, el HTML ya es el final: todo anotado y cuadrado.
import { CLOSING, CROOKED, DAY, OPENING, SPOTS, type DayPaper } from './day';
import { clamp, money, reel, Spring } from './motion';
import { drawGrid, type Ripple } from './grid';

export interface Understood {
  text: string;
  cents: number;
}

export interface HeroOptions {
  /** Entiende «pagué 300 de gas». Devuelve `null` si falta el monto. */
  parse: (text: string) => Promise<Understood | null>;
}

interface Letter {
  node: HTMLElement;
  bend: Spring;
  hop: Spring;
  crooked: readonly [number, number, number];
  x: number;
  y: number;
  hit: boolean;
}

interface Flight {
  t: number;
  x: number;
  y: number;
  turn: number;
  toX: number;
  toY: number;
  seconds: number;
  row: HTMLElement;
}

type State = 'dropping' | 'free' | 'held' | 'flying' | 'gone';

interface Paper {
  data: DayPaper;
  /** Lo escribió quien visita: entra también en la gaveta. */
  own: boolean;
  node: HTMLButtonElement;
  state: State;
  w: number;
  h: number;
  x: number;
  y: number;
  turn: number;
  vx: number;
  vy: number;
  vturn: number;
  rest: number;
  scale: number;
  opacity: number;
  lift: Spring;
  wait: number;
  toX: number;
  toY: number;
  handX: number;
  handY: number;
  flight: Flight | null;
}

const NARROW = '(max-width: 56rem)';
const AUTOPLAY_FIRST = 2100;
const AUTOPLAY_REST = 9000;

const buzz = (pattern: number | number[]): void => {
  if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(pattern);
};

export function mountHero(root: HTMLElement, { parse }: HeroOptions): void {
  const find = <T extends Element>(selector: string): T => {
    const node = root.querySelector<T>(selector);
    if (!node) throw new Error(`Portada: falta ${selector}`);
    return node;
  };
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = find<HTMLCanvasElement>('canvas');
  const context = canvas.getContext('2d');
  const sheet = find<HTMLElement>('[data-sheet]');
  const list = find<HTMLOListElement>('[data-rows]');
  const viewport = find<HTMLElement>('[data-viewport]');
  const layer = find<HTMLElement>('[data-papers]');
  const form = find<HTMLFormElement>('[data-ask]');
  const input = find<HTMLInputElement>('[data-ask] input');
  const say = find<HTMLElement>('[data-say]');
  const actions = find<HTMLElement>('[data-actions]');
  const status = find<HTMLElement>('[data-status]');
  const setNoted = reel(find('[data-noted]'));
  const setDrawer = reel(find('[data-drawer]'));

  let width = 0;
  let height = 0;
  let cell = 44;
  let narrow = false;
  /** En pantallas medianas los papeles encogen para no tapar la libreta. */
  let fit = 1;
  let box = { left: 0, top: 0, right: 0, bottom: 0 };
  let noted = OPENING;
  let drawer = CLOSING;
  let recorded = 0;
  let flying = 0;
  let touched = false;
  let visible = true;
  let topmost = 10;
  let raf = 0;
  let last = 0;
  let idle = 0;
  let round = 0;
  let papers: Paper[] = [];
  let ripple: Ripple | null = null;
  const square = new Spring(1, 90, 11);
  const pointer = { x: -999, y: -999, force: new Spring(0, 120, 18) };

  // ── Letras ──────────────────────────────────────────────────────────────
  const letters: Letter[] = [];
  root.querySelectorAll<HTMLElement>('[data-line]').forEach((line) => {
    const text = line.textContent ?? '';
    line.textContent = '';
    for (const char of text) {
      const node = document.createElement('i');
      node.textContent = char === ' ' ? '\u00a0' : char;
      line.append(node);
      if (char === ' ') continue;
      const crooked = CROOKED[letters.length % CROOKED.length] ?? [0, 0, 0];
      letters.push({ node, bend: new Spring(0, 260, 13), hop: new Spring(0, 320, 14), crooked, x: 0, y: 0, hit: false });
    }
  });
  // Se enderezan salteadas, no de izquierda a derecha.
  const mix = (i: number) => (i * 7 + 3) % letters.length;
  const order = letters.map((_, i) => i).sort((a, b) => mix(a) - mix(b));

  // ── Medidas ─────────────────────────────────────────────────────────────
  function measure(): void {
    const frame = root.getBoundingClientRect();
    const page = sheet.getBoundingClientRect();
    const before = width;
    width = frame.width;
    height = frame.height;
    narrow = matchMedia(NARROW).matches;
    fit = narrow ? 1 : clamp(width / 1320, 0.76, 1);
    papers.forEach(size);
    cell = page.width / 10;
    box = { left: page.left - frame.left, top: page.top - frame.top, right: page.right - frame.left, bottom: page.bottom - frame.top };
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context?.setTransform(ratio, 0, 0, ratio, 0, 0);
    for (const letter of letters) {
      const line = letter.node.parentElement?.getBoundingClientRect() ?? frame;
      letter.x = line.left - frame.left + letter.node.offsetLeft + letter.node.offsetWidth / 2;
      letter.y = line.top - frame.top + line.height / 2;
    }
    if (before && before !== width) {
      for (const paper of papers) {
        if (paper.state === 'flying') continue;
        [paper.x, paper.y] = [paper.toX, paper.toY] = place(paper);
        paper.vx = paper.vy = 0;
      }
    }
    wake();
  }

  function size(paper: Paper): void {
    paper.w = paper.node.offsetWidth * fit;
    paper.h = paper.node.offsetHeight * fit;
  }

  function place(paper: Paper): [number, number] {
    const spot = SPOTS[narrow ? 'tall' : 'wide'][paper.data.id];
    if (!spot) return [width / 2, height / 2];
    const [fx, fy, turn] = spot;
    paper.rest = turn;
    const frame = root.getBoundingClientRect();
    const from = actions.getBoundingClientRect().bottom - frame.top;
    const text = say.getBoundingClientRect();
    const [left, right] = narrow ? [box.left, box.right] : [text.left - frame.left, box.left - 14];
    const [top, bottom] = [from + 10, narrow ? box.top : Math.min(height, innerHeight) - 14];
    const inside = (value: number, min: number, max: number) => (min > max ? (min + max) / 2 : clamp(value, min, max));
    return [
      inside(left + fx * (right - left), left + paper.w * 0.5, right - paper.w * 0.5),
      inside(top + fy * (bottom - top), top + paper.h * 0.5, bottom - paper.h * 0.5),
    ];
  }

  // ── Papeles ─────────────────────────────────────────────────────────────
  function addPaper(data: DayPaper, own = false): Paper {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = `paper paper--${data.id}`;
    node.innerHTML = `<span>${data.html}</span>`;
    node.setAttribute('aria-label', `Anotar ${data.text}, ${money(data.cents, true)}`);
    if (own) (node.firstElementChild as HTMLElement).textContent = data.text;
    layer.append(node);
    const paper: Paper = {
      data, own, node, state: 'free', w: 0, h: 0, x: 0, y: 0, turn: 0, vx: 0, vy: 0, vturn: 0,
      rest: 0, scale: 1, opacity: 1, lift: new Spring(0, 300, 20), wait: 0, toX: 0, toY: 0, handX: 0, handY: 0, flight: null,
    };
    size(paper);
    bind(paper);
    papers.push(paper);
    return paper;
  }

  function bind(paper: Paper): void {
    const { node } = paper;
    let grab: { dx: number; dy: number } | null = null;
    let travelled = 0;
    let dragged = false;
    const local = (event: PointerEvent): [number, number] => {
      const frame = root.getBoundingClientRect();
      return [event.clientX - frame.left, event.clientY - frame.top];
    };
    node.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || (paper.state !== 'free' && paper.state !== 'dropping')) return;
      const [x, y] = local(event);
      grab = { dx: x - paper.x, dy: y - paper.y };
      travelled = 0;
      dragged = false;
      touched = true;
      paper.state = 'held';
      paper.handX = paper.x;
      paper.handY = paper.y;
      paper.lift.to = 1;
      node.style.zIndex = String(++topmost);
      node.setPointerCapture(event.pointerId);
      wake();
    });
    node.addEventListener('pointermove', (event) => {
      if (!grab) return;
      const [px, py] = local(event);
      const x = px - grab.dx;
      const y = py - grab.dy;
      travelled += Math.hypot(x - paper.handX, y - paper.handY);
      paper.handX = x;
      paper.handY = y;
      if (travelled > 8) dragged = true;
      wake();
    });
    const release = (): void => {
      if (!grab) return;
      grab = null;
      paper.lift.to = 0;
      paper.state = 'free';
      const inside = (x: number, y: number, margin: number) =>
        x > box.left - margin && x < box.right + margin && y > box.top - margin && y < box.bottom + margin;
      // Vale soltarlo encima o lanzarlo hacia la libreta.
      const lands = inside(paper.x, paper.y, 24) || inside(paper.handX, paper.handY, 24) || inside(paper.x + paper.vx * 0.2, paper.y + paper.vy * 0.2, 0);
      if (dragged && lands) record(paper);
      wake();
    };
    node.addEventListener('pointerup', release);
    node.addEventListener('pointercancel', release);
    node.addEventListener('click', () => {
      touched = true;
      if (dragged) dragged = false;
      else record(paper);
    });
    node.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'mouse' || paper.state !== 'free' || calm) return;
      paper.lift.to = 0.45;
      paper.vturn += paper.rest > 0 ? -60 : 60;
      wake();
    });
    node.addEventListener('pointerleave', () => {
      if (paper.state !== 'free') return;
      paper.lift.to = 0;
      wake();
    });
    node.addEventListener('focus', () => {
      node.style.zIndex = String(++topmost);
    });
  }

  // ── Anotar ──────────────────────────────────────────────────────────────
  function addRow({ data }: Paper): { row: HTMLElement; line: number } {
    const row = document.createElement('li');
    const name = document.createElement('span');
    const amount = document.createElement('b');
    row.className = data.cents > 0 ? 'in wait' : 'wait';
    name.textContent = data.text;
    amount.textContent = money(data.cents, true);
    row.style.setProperty('--tint', data.tint);
    row.append(name, amount);
    list.append(row);
    const room = Math.round(viewport.clientHeight / row.offsetHeight);
    const over = Math.max(0, list.children.length - room);
    list.style.transform = over ? `translateY(${-over * row.offsetHeight}px)` : '';
    return { row, line: Math.min(list.children.length, room) - 0.5 };
  }

  function record(paper: Paper): void {
    if (paper.state === 'flying' || paper.state === 'gone') return;
    const focused = document.activeElement === paper.node;
    paper.state = 'flying';
    paper.node.disabled = true;
    paper.node.style.zIndex = String(++topmost);
    flying++;
    if (focused) (papers.find((other) => other.state === 'free')?.node ?? input).focus({ preventScroll: true });
    const { row, line } = addRow(paper);
    const frame = root.getBoundingClientRect();
    const rows = viewport.getBoundingClientRect();
    paper.flight = {
      t: 0, x: paper.x, y: paper.y, turn: paper.turn, row,
      toX: rows.left - frame.left + rows.width * 0.42,
      toY: rows.top - frame.top + line * cell,
      seconds: calm ? 0.01 : clamp(Math.hypot(paper.x - box.left, paper.y - box.top) / 1500, 0.4, 0.62),
    };
    wake();
  }

  function land(paper: Paper): void {
    const mine = round;
    paper.state = 'gone';
    paper.node.remove();
    papers = papers.filter((other) => other !== paper);
    flying--;
    if (paper.flight) paper.flight.row.className = paper.data.cents > 0 ? 'in new' : 'new';
    noted += paper.data.cents;
    setNoted(noted);
    if (paper.own) {
      root.classList.remove('is-square');
      setTimeout(() => {
        if (mine !== round) return;
        drawer += paper.data.cents;
        setDrawer(drawer);
        settle();
      }, calm ? 0 : 520);
    } else {
      recorded++;
      const straight = Math.round((order.length * recorded) / DAY.length);
      for (const i of order.slice(0, straight)) {
        const letter = letters[i];
        if (letter) letter.bend.to = 0;
      }
      square.to = recorded === DAY.length ? 1 : (recorded / DAY.length) * 0.72;
      settle();
    }
    buzz(8);
    wake();
  }

  /** Pone el sello cuando no queda nada por anotar y las dos cifras son la misma. */
  function settle(): void {
    const balanced = () => noted === drawer && recorded === DAY.length && flying === 0;
    if (!balanced()) {
      root.classList.remove('is-square');
      return;
    }
    const mine = round;
    setTimeout(() => {
      if (mine !== round || !balanced() || root.classList.contains('is-square')) return;
      root.classList.add('is-square', 'can-mess');
      status.textContent = `Anotado ${money(noted)}. En la gaveta ${money(drawer)}. Cuadra.`;
      if (calm) return;
      setTimeout(() => {
        ripple = { t: 0, x: box.left + cell * 5, y: narrow ? box.top : box.top + cell * 8 };
        for (const letter of letters) letter.hit = false;
        buzz([10, 40, 16]);
        wake();
      }, 240);
    }, calm ? 0 : 620);
  }

  function scatter(first: boolean): void {
    round++;
    root.classList.remove('is-square', 'can-mess');
    status.textContent = '';
    const opening = list.firstElementChild;
    list.replaceChildren(...(opening ? [opening] : []));
    list.style.transform = '';
    noted = OPENING;
    drawer = CLOSING;
    recorded = flying = 0;
    ripple = null;
    square.to = 0;
    setNoted(noted);
    setDrawer(drawer);
    for (const letter of letters) letter.bend.to = 1;
    for (const paper of papers) paper.node.remove();
    papers = [];
    DAY.forEach((data, i) => {
      const paper = addPaper(data);
      [paper.toX, paper.toY] = place(paper);
      if (calm) {
        [paper.x, paper.y, paper.turn] = [paper.toX, paper.toY, paper.rest];
        return;
      }
      paper.state = 'dropping';
      if (first) {
        paper.wait = 0.25 + i * 0.09;
        paper.x = paper.toX + (i % 2 ? 60 : -60);
        paper.y = -paper.h - 60;
        paper.turn = paper.rest * 6;
      } else {
        paper.wait = i * 0.035;
        paper.x = (box.left + box.right) / 2;
        paper.y = box.top + cell * (3 + i);
        paper.turn = paper.rest * 9;
      }
    });
    if (calm) {
      square.snap();
      for (const letter of letters) letter.bend.snap();
    }
    wake();
  }

  // ── Cuadro a cuadro ─────────────────────────────────────────────────────
  /** Avanza un papel. Devuelve si sigue en movimiento. */
  function stepPaper(p: Paper, dt: number): boolean {
    p.lift.step(dt);
    let live = !p.lift.still;
    switch (p.state) {
      case 'dropping':
        p.wait -= dt;
        if (p.wait > 0) return true;
        p.vx += ((p.toX - p.x) * 95 - p.vx * 11.5) * dt;
        p.vy += ((p.toY - p.y) * 95 - p.vy * 11.5) * dt;
        p.vturn += ((p.rest - p.turn) * 80 - p.vturn * 9) * dt;
        if (Math.hypot(p.toX - p.x, p.toY - p.y) < 0.5 && Math.hypot(p.vx, p.vy) < 6) {
          p.state = 'free';
          p.vx = p.vy = 0;
        }
        live = true;
        break;
      case 'held': {
        const follow = 1 - Math.exp(-28 * dt);
        const blend = 1 - Math.exp(-16 * dt);
        const x = p.x + (p.handX - p.x) * follow;
        const y = p.y + (p.handY - p.y) * follow;
        p.vx += ((x - p.x) / dt - p.vx) * blend;
        p.vy += ((y - p.y) / dt - p.vy) * blend;
        p.x = x;
        p.y = y;
        p.vturn += ((clamp(p.vx * 0.022, -24, 24) - p.turn) * 160 - p.vturn * 14) * dt;
        p.turn += p.vturn * dt;
        return true;
      }
      case 'free': {
        const drag = Math.exp(-3.4 * dt);
        p.vx *= drag;
        p.vy *= drag;
        p.vturn += ((p.rest - p.turn) * 26 - p.vturn * 6) * dt;
        const mx = p.w * 0.35;
        const my = p.h * 0.35;
        if (p.x < mx) [p.x, p.vx] = [mx, Math.abs(p.vx) * 0.5];
        if (p.x > width - mx) [p.x, p.vx] = [width - mx, -Math.abs(p.vx) * 0.5];
        if (p.y < my) [p.y, p.vy] = [my, Math.abs(p.vy) * 0.5];
        if (p.y > height - my) [p.y, p.vy] = [height - my, -Math.abs(p.vy) * 0.5];
        live ||= Math.hypot(p.vx, p.vy) > 3 || Math.abs(p.vturn) > 0.6 || Math.abs(p.rest - p.turn) > 0.1;
        break;
      }
      case 'flying': {
        const f = p.flight;
        if (!f) return live;
        f.t = Math.min(1, f.t + dt / f.seconds);
        const e = f.t * f.t * (3 - 2 * f.t);
        const [a, b, c] = [(1 - e) * (1 - e), 2 * (1 - e) * e, e * e];
        p.x = a * f.x + b * ((f.x + f.toX) / 2) + c * f.toX;
        p.y = a * f.y + b * (Math.min(f.y, f.toY) - 90) + c * f.toY;
        p.turn = f.turn * (1 - e);
        p.scale = 1 + ((cell * 0.9) / p.h - 1) * c;
        p.opacity = f.t > 0.78 ? (1 - f.t) / 0.22 : 1;
        if (f.t >= 1) land(p);
        return true;
      }
      case 'gone':
        return live;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.turn += p.vturn * dt;
    return live;
  }

  function step(dt: number): boolean {
    let live = false;
    for (const paper of papers) live = stepPaper(paper, dt) || live;
    square.step(dt);
    pointer.force.step(dt);
    if (ripple) {
      ripple.t += dt;
      if (ripple.t > 1.9) ripple = null;
    }
    for (const letter of letters) {
      letter.bend.step(dt);
      letter.hop.step(dt);
      if (ripple && !letter.hit && Math.hypot(letter.x - ripple.x, letter.y - ripple.y) < ripple.t * 1250) {
        letter.hit = true;
        letter.hop.v = -3.4;
      }
      if (!letter.bend.still || !letter.hop.still) live = true;
    }
    return live || !square.still || !pointer.force.still || ripple !== null;
  }

  function draw(): void {
    for (const p of papers) {
      const waiting = p.state === 'dropping' && p.wait > 0;
      const x = p.x - p.w / fit / 2;
      const y = p.y - p.h / fit / 2 - p.lift.x * 8;
      p.node.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) rotate(${p.turn.toFixed(2)}deg) scale(${(fit * p.scale * (1 + p.lift.x * 0.07)).toFixed(4)})`;
      p.node.style.opacity = waiting ? '0' : p.opacity < 1 ? p.opacity.toFixed(3) : '';
    }
    for (const { node, bend, hop, crooked } of letters) {
      const [dx, dy, turn] = crooked;
      const b = bend.x;
      node.style.transform = Math.abs(b) + Math.abs(hop.x) < 0.002
        ? ''
        : `translate(${(dx * b).toFixed(4)}em,${(dy * b + hop.x).toFixed(4)}em) rotate(${(turn * b).toFixed(3)}deg)`;
    }
    if (!context) return;
    drawGrid(context, {
      width, height, cell, ripple,
      originX: box.left % cell,
      originY: box.top % cell,
      bend: 1 - square.x,
      pointer: { x: pointer.x, y: pointer.y, force: pointer.force.x * 15 },
      weights: papers
        .filter((p) => p.state !== 'dropping' || p.wait <= 0)
        .map((p) => ({ x: p.x, y: p.y, push: (13 + p.lift.x * 20) * p.scale * p.opacity, reach: Math.max(p.w, p.h) * 0.46 })),
    });
  }

  function frame(now: number): void {
    raf = 0;
    const dt = Math.min(0.12, (now - last) / 1000 || 0.016);
    last = now;
    // Pasos cortos: los muelles no se disparan y, si el equipo va justo, se pierden cuadros pero no tiempo.
    const steps = Math.max(2, Math.ceil(dt / 0.016));
    let live = false;
    for (let i = 0; i < steps; i++) live = step(dt / steps) || live;
    draw();
    if (live) wake();
  }

  function wake(): void {
    if (raf || !visible) return;
    if (performance.now() - last > 80) last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  // ── Escribir un papelito propio ─────────────────────────────────────────
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    touched = true;
    const text = input.value.trim() || input.placeholder;
    const understood = await parse(text);
    if (!understood || understood.cents === 0) {
      form.classList.remove('is-wrong');
      void form.offsetWidth;
      form.classList.add('is-wrong');
      input.focus();
      status.textContent = 'Falta el monto.';
      return;
    }
    input.value = '';
    const paper = addPaper({ id: 'own', tint: '#c6fc50', html: '', ...understood }, true);
    (paper.node.firstElementChild as HTMLElement).textContent = text;
    size(paper);
    const frameBox = root.getBoundingClientRect();
    const field = form.getBoundingClientRect();
    paper.x = field.left - frameBox.left + field.width * 0.4;
    paper.y = field.top - frameBox.top;
    paper.rest = -5;
    paper.node.style.zIndex = String(++topmost);
    if (calm) {
      record(paper);
      return;
    }
    paper.state = 'dropping';
    paper.toX = clamp(paper.x - cell * (narrow ? 0 : 2), paper.w / 2 + 12, width - paper.w / 2 - 12);
    paper.toY = paper.y - cell * 3.4;
    paper.vy = -900;
    paper.vturn = -160;
    const mine = round;
    setTimeout(() => {
      if (mine === round) record(paper);
    }, 1050);
    wake();
  });
  find('[data-mess]').addEventListener('click', () => {
    touched = true;
    scatter(false);
    papers[0]?.node.focus({ preventScroll: true });
  });

  root.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || calm) return;
    const frameBox = root.getBoundingClientRect();
    pointer.x = event.clientX - frameBox.left;
    pointer.y = event.clientY - frameBox.top;
    pointer.force.to = 1;
    clearTimeout(idle);
    idle = window.setTimeout(() => {
      pointer.force.to = 0;
      wake();
    }, 900);
    wake();
  });
  root.addEventListener('pointerleave', () => {
    pointer.force.to = 0;
    wake();
  });
  new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? true;
    if (visible) wake();
  }).observe(root);
  new ResizeObserver(measure).observe(root);

  measure();
  root.classList.add('is-live');
  scatter(true);
  if (calm) return;

  // El primero entra solo y enseña cómo va. Si nadie toca nada, los demás lo siguen de una vez.
  setTimeout(() => {
    const ticket = papers.find((paper) => paper.data.id === 'ticket');
    if (ticket && !touched) record(ticket);
  }, AUTOPLAY_FIRST);
  setTimeout(function rest() {
    if (touched) return;
    if (!visible || document.hidden) {
      setTimeout(rest, 1500);
      return;
    }
    papers.slice().forEach((paper, i) => {
      setTimeout(() => {
        if (!touched) record(paper);
      }, i * 430);
    });
  }, AUTOPLAY_REST);
}
