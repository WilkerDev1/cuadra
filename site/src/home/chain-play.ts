// Cambiar un monto por fuera y ver qué sello deja de casar.
import { isCalm, money, onceSeen } from '../hero/motion';
import { codeFrom, ENTRIES, FORGED, links, stampPath, VICTIM, type Entry } from './chain';

const cents = (text: string): number => {
  const [whole = '', part = ''] = text.replace(/[^\d.]/g, '').split('.');
  return Math.min(Number(whole || '0'), 999_999_999) * 100 + Number(part.padEnd(2, '0').slice(0, 2));
};

export function mount(root: HTMLElement): void {
  const ruling = root.querySelector<HTMLElement>('[data-ruling]');
  const undo = root.querySelector<HTMLButtonElement>('[data-undo]');
  const code = root.querySelector<HTMLElement>('[data-code]');
  if (!ruling || !undo || !code) return;
  const kept = links(ENTRIES);
  const now: Entry[] = ENTRIES.map((entry) => ({ ...entry }));
  let touched = false;

  const rows = ENTRIES.map(({ id }, i) => {
    const node = root.querySelector<HTMLElement>(`[data-link="${id}"]`);
    const input = node?.querySelector('input');
    if (!node || !input) throw new Error('Cadena: falta un movimiento');
    input.readOnly = false;
    input.addEventListener('input', () => {
      touched = true;
      set(i, cents(input.value));
    });
    input.addEventListener('blur', () => { input.value = money(now[i]?.cents ?? 0); });
    return { node, input, own: node.querySelector('.half--own path') };
  });

  const written = (parts: string[], className: string): HTMLElement => {
    const line = document.createElement('span');
    line.className = className;
    line.append(...parts.map((part) => Object.assign(document.createElement('b'), { textContent: part })));
    return line;
  };

  function check(): void {
    const forged = now.filter((entry, i) => entry.cents !== ENTRIES[i]?.cents);
    // Cada eslabón se compara con el que quedó guardado: solo falla el del movimiento cambiado.
    rows.forEach(({ node, own }, i) => {
      const entry = now[i];
      if (!entry) return;
      const changed = entry.cents !== ENTRIES[i]?.cents;
      const alone = links(ENTRIES.map((other, j) => (j === i ? entry : other)))[i] ?? '';
      node.classList.toggle('is-forged', changed);
      node.classList.toggle('is-broken', changed);
      own?.setAttribute('d', stampPath(alone));
    });
    root.classList.toggle('is-forged', forged.length > 0);
    const before = codeFrom(kept.at(-1) ?? '');
    code?.replaceChildren(...(forged.length === 0 ? [written(before, '')] : [written(before, 'was'), written(codeFrom(links(now).at(-1) ?? ''), 'now')]));
    const names = forged.map(({ text }) => text).join(' y ');
    const said = forged.length === 0 ? 'Los cuatro sellos cuadran.' : `${names}: ${forged.length === 1 ? 'el sello no cuadra' : 'los sellos no cuadran'}.`;
    if (ruling && ruling.textContent !== said) ruling.textContent = said;
    if (undo) undo.hidden = forged.length === 0;
  }
  function set(i: number, value: number): void {
    const entry = now[i];
    if (!entry || entry.cents === value) return;
    entry.cents = value;
    check();
  }

  undo.addEventListener('click', () => {
    touched = true;
    rows.forEach(({ input }, i) => {
      const original = ENTRIES[i]?.cents ?? 0;
      input.value = money(original);
      set(i, original);
    });
    rows[0]?.input.focus({ preventScroll: true });
  });

  // Una sola vez: alguien le quita 5,000 al suplidor delante de quien mira.
  const at = ENTRIES.findIndex(({ id }) => id === VICTIM);
  const victim = rows[at]?.input;
  if (isCalm() || !victim) return;
  onceSeen(root, 0.75, () => {
    const type = (step: number): void => {
      if (touched) return;
      const text = [money(ENTRIES[at]?.cents ?? 0), ',670.00', money(FORGED)][step];
      if (text === undefined) return;
      victim.value = text;
      if (text === money(FORGED)) set(at, FORGED);
      else setTimeout(() => type(step + 1), 220);
    };
    setTimeout(() => type(0), 900);
  });
}
