// Mensajes de notificación (consumo, transferencia, retiro) pegados o compartidos. Heurísticas generales sobre las
// palabras que suelen llevar, probadas con ejemplos inventados: no sigue el formato de ningún banco en concreto.
import type { Span } from './types';

const SIGNS = [
  /(?<![a-z])(?:tarjeta|cta|cuenta|producto)(?![a-z])/, /consumo|transaccion|operacion|movimiento/, /aprobad|autorizad|procesad|declinad|rechazad|exitos/,
  /balance|disponible|saldo/, /comercio|establecimiento/, /autorizacion|referencia|confirmacion|(?<![a-z])ref\. ?\d|(?<![a-z])ref: ?\d/, /cajero|retiro/, /transferencia|deposito|acreditad|debitad/,
  /estimad[ao]|le informamos|te informamos|notificacion|alerta|realizaste|realizo|has recibido|recibiste/, /(?:\*+|x{3,}|•{2,}) ?\d{3,4}|terminad[ao]s? en/,
];

/** ¿Parece una notificación y no una nota escrita a mano? Pide varias señales a la vez. */
export function isBankMessage(folded: string): boolean {
  return SIGNS.filter((re) => re.test(folded)).length >= 3;
}

export const isDeclined = (folded: string): boolean =>
  /declinad|rechazad|denegad|fallid|no (?:fue |ha sido |pudo ser |se pudo )?(?:aprobad|autorizad|procesad|realizad|complet)|fondos insuficientes/.test(folded);

const LABEL = /^[ *•-]*(?:monto|importe|valor|total|comercio|establecimiento|fecha|hora|tarjeta|cuenta|producto|balance|saldo|disponible|referencia|ref|autorizacion|aprobacion|concepto|descripcion|beneficiario|origen|destino|remitente|tipo|estado|moneda)[^:\n]{0,20}:/;
export const isLabelledLine = (foldedLine: string): boolean => LABEL.test(foldedLine);

const STOP = "(?= +(?:el (?:\\d+|dia|lunes|martes|miercoles|jueves|viernes|sabado|domingo)|con (?:tu|su|la|tarjeta|cargo)|por (?:un|rd|us|\\$|\\d+)|a las|fecha|hora|balance|bal|saldo|disponible|aprobad\\w*|autoriz\\w*|ref|referencia|fue|desde|en (?:tu|su)|a (?:tu|su)|rd|us|dop|usd|monto|\\d{1,2}[/-]\\d|\\$)(?![a-z])| *[.,;|\\n(]| +- | *$)";
const NAME = "([a-z0-9][a-z0-9&'*#/ -]{1,58}?)";
/** Hasta 60 caracteres de la misma frase (el punto de «5,000.00» no la corta). */
const GAP = '(?:[^.\\n;]|\\.(?=\\d)){0,60}?';
const PARTY: readonly RegExp[] = [
  new RegExp(`(?:comercio|establecimiento|beneficiario|remitente|concepto|descripcion) ?: *${NAME}${STOP}`),
  new RegExp(`(?:enviad[ao]|realizad[ao]|recibid[ao]|hech[ao]) por (?!rd(?![a-z])|us\\$|usd|\\$|\\d)${NAME}${STOP}`),
  new RegExp(`(?:consumo|compra|transaccion|pago|cargo)${GAP} en (?!tu |su |la cuenta|el cajero|cajero|rd(?![a-z])|us\\$|usd|\\$)${NAME}${STOP}`),
  new RegExp(`(?:transferencia|deposito|recibiste|recibido|pago)${GAP} de (?!rd(?![a-z])|us\\$|usd|\\$|\\d|tu |su |la cuenta|cuenta|tarjeta|credito|debito)${NAME}${STOP}`),
  new RegExp(`(?:transferencia|transferiste|enviaste|pago)${GAP} a (?!tu |su |la cuenta|cuenta|las? \\d|rd(?![a-z])|us\\$|usd|\\$)${NAME}${STOP}`),
  new RegExp(`(?:^|[^a-z])en (?!tu |su |la cuenta|el cajero|cajero|rd(?![a-z])|us\\$|usd|\\$|\\d)${NAME}${STOP}`),
];

/** Comercio o persona del mensaje. */
export function findParty(folded: string, within: Span): Span | null {
  const text = folded.slice(within.start, within.end);
  for (const re of PARTY) {
    const m = re.exec(text);
    if (m === null) continue;
    const start = within.start + m.index + m[0].indexOf(m[1]!, m[0].search(/(?::|por | en | de | a |^en |[^a-z]en )/));
    const end = start + m[1]!.trimEnd().length;
    if (/[a-z]{2}/.test(folded.slice(start, end))) return { start, end };
  }
  return null;
}

/** Últimos dígitos de tarjeta o cuenta que cita el mensaje. */
export function lastDigits(folded: string): string | null {
  return /(?:\*+|x{2,}|•+|\.{3,}|…|#{2,}|terminad[ao]s?(?: en)?|terminacion|tarjeta|cuenta)[ -:*]*(\d{4})(?![\d.,]*\d)/.exec(folded)?.[1] ?? null;
}

/** «SUPERMERCADO EL SOL» → «Supermercado El Sol». Lo que ya mezcla mayúsculas se deja igual. */
export function calmCaps(text: string): string {
  if (text !== text.toUpperCase() || !/\p{L}{4}/u.test(text)) return text;
  return text.toLowerCase().replace(/(^|[\s/&-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}
