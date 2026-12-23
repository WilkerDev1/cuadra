// Respuesta táctil con significado: quien la pide dice qué pasó, no cuántos milisegundos vibra.

/**
 * `key` una tecla del teclado de montos, `hold` se mantuvo pulsado, `stamp` el sello cae, `warn` no se pudo.
 */
export type HapticKind = 'key' | 'hold' | 'stamp' | 'warn';

/** En la web no hay vibraciones con nombre: estas son las nuestras, en milisegundos. */
const PATTERN: Record<HapticKind, number | number[]> = { key: 8, hold: 12, stamp: [6, 40, 10], warn: [10, 30, 10] };

type Engine = (kind: HapticKind) => void;

const web: Engine = (kind) => {
  if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
  // Sin un toque previo el navegador lo rechaza y lo escribe en la consola.
  if ('userActivation' in navigator && !navigator.userActivation.hasBeenActive) return;
  navigator.vibrate(PATTERN[kind]);
};

let engine: Engine = web;

/** La app de Android pone aquí la vibración del sistema, que obedece al ajuste del teléfono (`src/app/native.ts`). */
export function setHapticEngine(next: Engine | null): void {
  engine = next ?? web;
}

let on = true;

/** El ajuste «Vibración» de este aparato. */
export function setHapticsOn(value: boolean): void {
  on = value;
}

/** ¿Tiene este aparato con qué vibrar? Sin eso, el ajuste no se enseña. */
export function canVibrate(): boolean {
  if (engine !== web) return true;
  // Los navegadores de escritorio tienen la función aunque no haya motor: solo cuenta con pantalla táctil.
  return typeof navigator !== 'undefined' && 'vibrate' in navigator && typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
}

/** Nunca es la única señal: siempre acompaña a algo que ya se ve. */
export function haptic(kind: HapticKind): void {
  if (!on) return;
  try {
    engine(kind);
  } catch {
    /* sin vibración queda la respuesta visual */
  }
}
