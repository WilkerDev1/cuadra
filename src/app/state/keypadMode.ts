import { useSyncExternalStore } from 'react';
import { useSetting } from '../data/hooks';
import { useBreakpoint } from './breakpoint';

const COARSE = '(pointer: coarse)';
function subscribeCoarse(cb: () => void) {
  if (typeof matchMedia === 'undefined') return () => undefined;
  const mq = matchMedia(COARSE);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}
const isCoarse = () => (typeof matchMedia === 'undefined' ? false : matchMedia(COARSE).matches);

/** Teclado propio en pantalla: en móvil (compacta) y con puntero táctil (tableta). En escritorio, campo de texto. */
export function useKeypadMode(): boolean {
  const breakpoint = useBreakpoint();
  const coarse = useSyncExternalStore(subscribeCoarse, isCoarse, () => false);
  // Ajustes › «Usar el teclado del sistema para montos»: formulario con campo de monto normal en cualquier ancho.
  const [systemKeyboard] = useSetting('capture.systemKeyboard');
  if (systemKeyboard === true) return false;
  return breakpoint === 'compact' || coarse;
}
