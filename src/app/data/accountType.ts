// Qué tipo de cuenta es, por su nombre. Solo para nacer: se cambia en su ficha.
import type { AccountType } from '../../core';
import { normalizeForSearch } from '../../ui';

/** En orden: «Tarjeta del Popular» es una tarjeta aunque nombre un banco, y «Ahorros BHD», un ahorro. */
const HINTS: ReadonlyArray<readonly [AccountType, RegExp]> = [
  ['card', /\b(tarjetas?|visa|master ?card|amex|american express|credito|tc)\b/],
  ['savings', /\b(ahorros?|alcancia|fondo|certificado|inversion(es)?)\b/],
  ['wallet', /\b(billetera|monedero|wallet|paypal|tpago|zelle|cash ?app)\b/],
  ['bank', /\b(bancos?|bank|cuenta corriente|corriente|nomina|banreservas|popular|bhd|scotiabank|santa cruz|promerica|caribe|asociacion|apap|cooperativa)\b/],
  ['cash', /\b(cajas?|caja chica|efectivo|cartera|gaveta|cash)\b/],
];

/** `cash` si el nombre no dice nada, como el núcleo. */
export function accountTypeFromName(name: string): AccountType {
  const text = normalizeForSearch(name);
  return HINTS.find(([, re]) => re.test(text))?.[0] ?? 'cash';
}
