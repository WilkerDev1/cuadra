// El final de la portada: el aparato de quien mira, ya elegido, y el cuadro de la marca que se estampa como punto.
import { isCalm, onceSeen } from '../hero/motion';

export function mount(root: HTMLElement): void {
  const agent = navigator.userAgent;
  const device = /Android/.test(agent) ? 'android' : /iPhone|iPad|iPod/.test(agent) ? 'iphone' : 'computadora';
  const choices = [...root.querySelectorAll<HTMLInputElement>('input[name="aparato"]')];
  const mine = choices.find(({ value }) => value === device);
  if (mine && choices.every((choice) => choice.checked === choice.defaultChecked)) mine.checked = true;

  const word = document.querySelector('[data-word]');
  if (word && !isCalm()) onceSeen(word, 0.9, () => word.classList.add('is-stamped'));
}
