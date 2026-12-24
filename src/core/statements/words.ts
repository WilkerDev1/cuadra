// Vocabulario de los bancos: qué suena a entrada, a salida, a saldo inicial y a saldo final. Palabras generales del
// español (y las inglesas que se cuelan en los archivos); no sigue el formato de ningún banco en concreto.
import { normalizeSearch } from '../text';

const OUT =
  /(?<![a-z])(?:compras?|consumos?|pagos?(?! recibid)|retiros?|cargos?|comision(?:es)?|debitos?|db|dr|cheques?|impuestos?|transferencia (?:enviada|a|hacia|saliente)|transf(?:er)?\.? (?:a|enviada)|envio a|intereses? (?:de financiamiento|por mora)|mora|purchase|withdrawal|payment to|fee|charge)(?![a-z])/;
const IN =
  /(?<![a-z])(?:depositos?|nominas?|abonos?|creditos?|cr|sueldo|salario|devolucion(?:es)?|reembolsos?|reversos?|reversion|transferencia (?:recibida|de|desde|entrante)|transf(?:er)?\.? (?:de|recibida)|pagos? recibidos?|intereses? (?:ganados?|generados?)|cobros?|deposit|payroll|refund|interest paid)(?![a-z])/;

/** −1 sale, 1 entra, 0 no se sabe. La primera palabra que aparece manda: «Reverso de cargo» entra. */
export function signFromWords(description: string): -1 | 0 | 1 {
  const text = normalizeSearch(description);
  const out = text.search(OUT);
  const into = text.search(IN);
  if (out < 0 && into < 0) return 0;
  if (out < 0) return 1;
  return into < 0 || out < into ? -1 : 1;
}

const OPENING =
  /^(?:(?:saldo|balance)(?: \w+)? (?:inicial|anterior|previo|de apertura|al inicio|al corte anterior|arrastrado)|(?:saldo|balance) (?:inicial|anterior|previo)|opening balance|previous balance|beginning balance|balance forward|saldo al inicio)/;
const CLOSING =
  /^(?:(?:saldo|balance)(?: \w+)? (?:final|actual|de cierre|al cierre|al corte|nuevo|contable)|nuevo (?:saldo|balance)|closing balance|ending balance|current balance|ledger balance)/;

const AVAILABLE = /^(?:(?:saldo|balance) )?disponible(?: al .+)?:?$|^available balance/;
/** Con fecha, un total solo lo es si además su cifra cuadra con lo de arriba: «Total» también es una gasolinera. */
const DATED_TOTAL =
  /^(?:(?:sub ?|gran |monto )?total(?:es)?|suma(?:toria)?(?: total)?)(?: (?:general|del? .+|(?:cargos|abonos|creditos|debitos|consumos|compras|pagos|depositos|retiros|a pagar|al corte)(?: del? .+)?))?:?$/;
const DAY_BALANCE = /^(?:saldo|balance)(?: (?:del dia|diario|promedio))?:?$/;

export const isOpeningLabel = (text: string): boolean => OPENING.test(normalizeSearch(text));
export const isClosingLabel = (text: string): boolean => CLOSING.test(normalizeSearch(text));
/** Saldo final, al cierre o disponible: nunca es un movimiento. */
export const isBalanceLabel = (text: string): boolean => isClosingLabel(text) || AVAILABLE.test(normalizeSearch(text));
export const isDatedTotalLabel = (text: string): boolean => DATED_TOTAL.test(normalizeSearch(text));
export const isBareTotalLabel = (text: string): boolean => /^total(?:es)?:?$/.test(normalizeSearch(text));
export const isDayBalanceLabel = (text: string): boolean => DAY_BALANCE.test(normalizeSearch(text));
/** Totales y saldos: hablan de la cuenta, no son un movimiento. */
export const isSummaryLabel = (text: string): boolean =>
  /^(?:sub ?)?total(?:es)?(?![a-z])|^(?:saldo|balance)(?![a-z])|^(?:disponible|available balance)(?![a-z])/.test(normalizeSearch(text));

/** Un número de cuenta detrás de su etiqueta, también enmascarado («****1234»). */
export function accountNumberIn(text: string): string | null {
  const m = /(?:cuenta|account|iban|producto|tarjeta|card)[^\d*x]{0,40}((?:[a-z]{2}\d{2})?[\dx*][\dx*\- ]{2,38}[\dx*])/i.exec(text.slice(0, 400));
  const value = m?.[1]?.replace(/\s+/g, '') ?? '';
  return (value.match(/\d/g)?.length ?? 0) >= 4 ? value : null;
}
