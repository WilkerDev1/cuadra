import type { OutObject } from '../out';

/** Lo que ocupan las filas de una página; el resto de la respuesta cabe de sobra en lo que falta hasta el tope. */
const ROOM = 15_000;

/**
 * Una página que cabe entera. Si se cortara después, la siguiente empezaría más allá y las filas de en medio no se
 * verían nunca: cuando no caben, se pide otra vez con las que sí.
 */
export async function pageThatFits<P extends { rows: readonly OutObject[] }>(limit: number, load: (limit: number) => Promise<P>): Promise<P> {
  const first = await load(limit);
  let [size, fit] = [0, 0];
  for (const row of first.rows) {
    size += JSON.stringify(row).length + 1;
    if (size > ROOM) break;
    fit++;
  }
  return fit === first.rows.length ? first : load(Math.max(1, fit));
}
