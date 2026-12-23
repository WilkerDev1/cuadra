// Datos con forma: teléfono, RNC o cédula y correo. Se ordenan solos al escribirlos y dicen con palabras qué les falta.
// Es un aviso, no un cerrojo: un número de otro país o de otra época se guarda igual.
import { checkTaxId, formatTaxId, guessTaxId } from '../../core/fiscal/tax-id';

export type DataFormat = 'phone' | 'taxId' | 'email';

const digits = (text: string) => text.replace(/\D/g, '');
/** Con letras, extensión o prefijo de otro país se deja como se escribió. */
const local = (text: string) => /^[\d\s().-]*$/.test(text);

/** `809-555-0143`, y a medias `809-555`. */
export function phoneText(text: string): string {
  if (!local(text)) return text;
  const d = digits(text);
  const one = d.length === 11 && d.startsWith('1') ? '1-' : '';
  const n = one === '' ? d : d.slice(1);
  if (n.length > 10) return text;
  return one + [n.slice(0, 3), n.slice(3, 6), n.slice(6)].filter((x) => x !== '').join('-');
}

function taxText(text: string): string {
  const doc = local(text) ? guessTaxId(text) : null;
  return doc === null ? text : formatTaxId(doc);
}

/** Al dejar el campo. */
export function tidy(format: DataFormat, text: string): string {
  const clean = text.trim();
  return format === 'phone' ? phoneText(clean) : format === 'taxId' ? taxText(clean) : clean.replace(/\s+/g, '');
}

/** Mientras se escribe al final. Los nueve de un RNC pueden ser los primeros de una cédula: hasta salir no se tocan. */
export function whileTyping(format: DataFormat, text: string): string {
  if (format === 'phone') return digits(text).length > 3 ? phoneText(text) : text;
  return format === 'taxId' && digits(text).length === 11 ? taxText(text) : text;
}

/** Clave de `ui.format.*` con lo que falta; `null` si está bien o vacío. */
export function formatProblem(format: DataFormat, text: string): string | null {
  const clean = text.trim();
  if (clean === '') return null;
  if (format === 'phone') return local(clean) && digits(clean).length < 10 ? 'phone.short' : null;
  if (format === 'email') return !clean.includes('@') ? 'email.at' : /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(clean) ? null : 'email.end';
  const doc = guessTaxId(clean);
  if (doc === null) return 'taxId.length';
  return checkTaxId(doc) === null ? null : 'taxId.digit';
}
