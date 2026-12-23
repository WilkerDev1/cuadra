// La hoja: se escribe o se pega encima y el analizador de la app la lee a cada tecla.
import { isCalm, money } from '../hero/motion';
import { dayName, read, signed, todayIso, type Line, type Reading, type Role } from './read';
import { SAMPLES } from './samples';

const KIND_WORD = { income: 'Entrada', expense: 'Salida', transfer: 'Transferencia' } as const;

export function mount(root: HTMLElement): void {
  const find = <T extends HTMLElement>(name: string): T => {
    const node = root.querySelector<T>(`[data-${name}]`);
    if (!node) throw new Error(`Hoja: falta ${name}`);
    return node;
  };
  const box = find('text');
  const marks = find('marks');
  const input = find<HTMLTextAreaElement>('input');
  const list = find('lines');
  const total = find('total');
  const heard = find('heard');
  const calm = isCalm();
  let talk = 0;

  const size = (text: string): string => {
    const rows = text.split('\n').length;
    return rows > 9 || text.length > 260 ? 's' : rows > 1 || text.length > 70 ? 'm' : 'l';
  };

  function paint({ segments }: Reading, all: boolean): void {
    const known = new Set(all ? [] : [...marks.querySelectorAll('mark')].map((mark) => `${mark.dataset['r']}:${mark.textContent}`));
    let i = 0;
    marks.replaceChildren(
      ...segments.map(({ text, role }) => {
        if (!role) return text;
        const mark = document.createElement('mark');
        mark.dataset['r'] = role;
        mark.textContent = text;
        if (!known.has(`${role}:${text}`)) {
          mark.className = 'new';
          mark.style.setProperty('--i', String(i++));
        }
        return mark;
      }),
      // Un renglón vacío al final también ocupa sitio en el campo.
      '\u200b',
    );
  }

  function cell(row: HTMLElement, name: string, role: Role | null, text: string): void {
    let node = row.querySelector<HTMLElement>(`.l-${name}`);
    if (!node) {
      node = document.createElement(name === 'sum' ? 'b' : 'span');
      node.className = `l-${name}`;
      row.append(node);
    }
    const inked = role !== null && text !== '';
    if (node.textContent === text && !!node.querySelector('mark') === inked) return;
    if (!inked) node.textContent = text;
    else {
      const mark = document.createElement('mark');
      mark.dataset['r'] = role;
      mark.textContent = text;
      node.replaceChildren(mark);
    }
  }

  function write(lines: readonly Line[]): void {
    const today = todayIso();
    while (list.children.length > lines.length) list.lastElementChild?.remove();
    while (list.children.length < lines.length) list.append(document.createElement('li'));
    lines.forEach((line, i) => {
      const row = list.children[i] as HTMLElement;
      cell(row, 'date', line.date === null ? null : 'date', dayName(line.date, today));
      cell(row, 'what', 'what', line.what);
      cell(row, 'cat', null, line.category);
      cell(row, 'where', 'where', line.where);
      if (line.cents === null) cell(row, 'sum', null, '¿cuánto?');
      else cell(row, 'sum', 'amount', money(signed(line) || line.cents, line.kind === 'income' || line.kind === 'expense'));
    });
    const summed = lines.filter((line) => line.cents !== null && (line.kind === 'income' || line.kind === 'expense'));
    total.hidden = summed.length < 2;
    const sum = total.querySelector('b');
    if (sum) sum.textContent = money(summed.reduce((all, line) => all + signed(line), 0), true);
  }

  /** Cada dato sale de su palabra y cae en su sitio. */
  function fly(): void {
    if (calm) return;
    const ease = 'cubic-bezier(0.3, 0.9, 0.25, 1.04)';
    const used = new Set<Element>();
    let i = 0;
    for (const row of list.children) {
      for (const cellMark of row.querySelectorAll('mark')) {
        const role = cellMark.dataset['r'];
        const source = [...marks.querySelectorAll('mark')].find((mark) => mark.dataset['r'] === role && !used.has(mark));
        const to = cellMark.getBoundingClientRect();
        if (source) used.add(source);
        const from = source?.getBoundingClientRect() ?? to;
        const grow = Math.min(3, Math.max(1, from.height / Math.max(1, to.height)));
        const delay = 220 + i++ * 60;
        cellMark.parentElement?.animate(
          [
            { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${grow})`, opacity: 0 },
            { opacity: 1, offset: 0.2 },
            { transform: 'none', opacity: 1 },
          ],
          { duration: 620, delay, easing: ease, fill: 'backwards' },
        );
      }
    }
  }

  function update(all = false): void {
    const text = input.value;
    const reading = read(text, todayIso());
    box.dataset['size'] = size(text);
    paint(reading, all);
    write(reading.lines);
    clearTimeout(talk);
    talk = window.setTimeout(() => {
      heard.textContent = reading.lines
        .map((line) => [line.kind ? KIND_WORD[line.kind] : '', line.cents === null ? 'falta el monto' : money(line.cents), line.what, line.where, dayName(line.date, todayIso())].filter(Boolean).join(', '))
        .join('. ');
    }, 900);
  }

  input.readOnly = false;
  input.addEventListener('input', () => update());
  root.querySelectorAll<HTMLButtonElement>('[data-sample]').forEach((button) => {
    button.addEventListener('click', () => {
      input.value = SAMPLES.find(({ id }) => id === button.dataset['sample'])?.text ?? '';
      update(true);
      fly();
    });
  });
}
