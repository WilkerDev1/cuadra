// Mover un pago de día y ver qué le pasa al saldo.
import { clamp, isCalm, money, Spring, ticker } from '../hero/motion';
import { ABOVE, BILLS, DAYS, isWeekend, lowest, monthAfter, PAY, plan, UNIT, verdict, weekday, type Bill } from './month';

export function mount(root: HTMLElement): void {
  const find = <T extends Element>(selector: string): T => {
    const node = root.querySelector<T>(selector);
    if (!node) throw new Error(`Mes: falta ${selector}`);
    return node;
  };
  const month = monthAfter(new Date());
  const title = find('[data-verdict]');
  const low = find<HTMLElement>('[data-low]');
  const area = find<HTMLElement>('[data-slips]');
  const bars = [...root.querySelectorAll<SVGRectElement>('[data-bars] rect')];
  const springs = bars.map(() => new Spring(0, 240, 19));
  const calm = isCalm();
  const bills: Bill[] = BILLS.map((bill) => ({ ...bill, days: [...bill.days] }));

  function draw(): void {
    bars.forEach((bar, i) => {
      const value = springs[i]?.x ?? 0;
      bar.style.transform = `translateY(${ABOVE}px) scaleY(${(-value).toFixed(4)})`;
      bar.classList.toggle('under', value < 0);
    });
  }
  const wake = ticker(root, (dt) => {
    let live = false;
    for (const spring of springs) {
      spring.step(dt);
      if (spring.still) spring.snap();
      else live = true;
    }
    draw();
    return live;
  });

  function update(): string {
    const result = plan(month, [PAY, ...bills]);
    springs.forEach((spring, i) => {
      spring.to = (result.balances[i] ?? 0) / UNIT;
      if (calm) spring.snap();
    });
    const said = verdict(month, result);
    const { word, cents, from } = lowest(result);
    title.textContent = said;
    low.style.setProperty('--d', String(from));
    const [label, figure] = [low.querySelector('span'), low.querySelector('b')];
    if (label) label.textContent = word;
    if (figure) figure.textContent = money(cents);
    wake();
    return `${said} ${word} ${money(cents)}.`;
  }

  // El HTML se dibujó al compilar: aquí se pone el mes que toca hoy.
  const days = [...find('[data-days]').children];
  days.forEach((item, i) => {
    const day = i + 1;
    const pays = day === 15 || day === month.length;
    item.className = [day > month.length ? 'none' : isWeekend(month, day) ? 'rest' : '', pays ? 'pay' : ''].join(' ').trim();
    const mark = item.querySelector('small');
    if (pays && !mark) item.append(Object.assign(document.createElement('small'), { textContent: 'Cobras' }));
    else if (!pays) mark?.remove();
  });

  bills.forEach((bill) => {
    const slip = find<HTMLElement>(`[data-slip="${bill.id}"]`);
    const pin = find<HTMLElement>(`[data-pin="${bill.id}"]`);
    let grab: number | null = null;
    const say = (result: string): void => {
      const day = bill.days[0] ?? 1;
      slip.setAttribute('aria-valuenow', String(day));
      slip.setAttribute('aria-valuetext', `${weekday(month, day)} ${day}. ${result}`);
    };
    /** `at` puede ir entre dos días mientras se arrastra; la cuenta se hace con el más cercano. */
    const move = (at: number): void => {
      for (const node of [slip, pin]) node.style.setProperty('--d', at.toFixed(3));
      const day = Math.round(at);
      if (day === bill.days[0]) return;
      bill.days = [day];
      say(update());
      if (grab !== null && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(6);
    };
    const dayAt = (x: number): number => {
      const box = area.getBoundingClientRect();
      return clamp(((x - box.left) / box.width) * DAYS + 0.5, 1, month.length);
    };
    const hold = (held: boolean): void => [slip, pin].forEach((node) => node.classList.toggle('is-held', held));

    slip.setAttribute('aria-valuemax', String(month.length));
    slip.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      grab = dayAt(event.clientX) - (bill.days[0] ?? 1);
      slip.setPointerCapture(event.pointerId);
      hold(true);
    });
    slip.addEventListener('pointermove', (event) => {
      if (grab !== null) move(clamp(dayAt(event.clientX) - grab, 1, month.length));
    });
    const drop = (): void => {
      if (grab === null) return;
      grab = null;
      hold(false);
      move(bill.days[0] ?? 1);
    };
    slip.addEventListener('pointerup', drop);
    slip.addEventListener('pointercancel', drop);
    slip.addEventListener('keydown', (event) => {
      const now = bill.days[0] ?? 1;
      const to = { ArrowRight: now + 1, ArrowUp: now + 1, ArrowLeft: now - 1, ArrowDown: now - 1, PageUp: now + 7, PageDown: now - 7, Home: 1, End: month.length }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      move(clamp(to, 1, month.length));
    });
    if ((bill.days[0] ?? 1) > month.length) bill.days = [month.length];
    say('');
  });

  const first = plan(month, [PAY, ...bills]);
  springs.forEach((spring, i) => {
    spring.to = (first.balances[i] ?? 0) / UNIT;
    spring.snap();
  });
  update();
}
