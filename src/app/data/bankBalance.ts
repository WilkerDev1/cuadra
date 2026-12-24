import type { Minor } from '../../core';

/** Lo que se escribe a mano del banco, con el signo del libro. En una tarjeta se escribe lo que se debe; en negativo, a favor. */
export const typedBalance = (minor: Minor, card: boolean): Minor => (card ? -minor || 0 : minor);
