// RNC y cédula dominicanos: qué forma tienen y si el último dígito cuadra. Sin red: que el número esté bien escrito
// no dice que esté registrado ni de quién es.
//
// - RNC (9 dígitos): pesos 7 9 8 6 5 4 3 2 y módulo 11.
// - Cédula (11 dígitos): módulo 10 (Luhn).
// Hay documentos reales y viejos cuyo dígito no cuadra: quien llama avisa y deja guardar si la persona insiste.
import type { TaxIdKind } from '../types';

export interface TaxIdValue {
  kind: TaxIdKind;
  value: string;
}
/** length: no tiene los dígitos que toca. digit: el último no cuadra. characters: letras donde van números. */
export type TaxIdProblem = 'empty' | 'characters' | 'length' | 'digit';

const RNC_WEIGHTS = [7, 9, 8, 6, 5, 4, 3, 2];
const LENGTH = { rnc: 9, cedula: 11 } as const;

export function isValidRnc(digits: string): boolean {
  if (!/^\d{9}$/.test(digits)) return false;
  const rest = RNC_WEIGHTS.reduce((sum, w, i) => sum + w * Number(digits[i]), 0) % 11;
  return Number(digits[8]) === (rest === 0 ? 2 : rest === 1 ? 1 : 11 - rest);
}

export function isValidCedula(digits: string): boolean {
  if (!/^\d{11}$/.test(digits) || /^0+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 11; i += 1) {
    const n = Number(digits[i]) * (i % 2 === 0 ? 1 : 2);
    sum += n > 9 ? n - 9 : n;
  }
  return sum % 10 === 0;
}

/** «RNC: 1-01-01063-2» → «101010632». En pasaporte y otros solo se recortan espacios. */
export function normalizeTaxId(kind: TaxIdKind, text: string): string {
  const s = text.normalize('NFKC').trim();
  if (kind !== 'rnc' && kind !== 'cedula') return s.replace(/\s+/g, ' ').toUpperCase();
  return s
    .replace(/^(?:r\.?\s*n\.?\s*c\.?|c[eé]dula)(?:\s*n[.º°o]*)?\s*[:#]?\s*/i, '')
    .replace(/[\s.\-_/]/g, '');
}

export function checkTaxId(id: TaxIdValue): TaxIdProblem | null {
  if (id.value === '') return 'empty';
  if (id.kind !== 'rnc' && id.kind !== 'cedula') return null;
  if (/\D/.test(id.value)) return 'characters';
  if (id.value.length !== LENGTH[id.kind]) return 'length';
  return (id.kind === 'rnc' ? isValidRnc(id.value) : isValidCedula(id.value)) ? null : 'digit';
}

/** Qué documento es, por su largo. null: no parece ni RNC ni cédula. Sirve para pegar sin elegir el tipo. */
export function guessTaxId(text: string): (TaxIdValue & { problem: TaxIdProblem | null }) | null {
  const value = normalizeTaxId('rnc', text);
  if (/\D/.test(value)) return null;
  const kind = value.length === LENGTH.rnc ? 'rnc' : value.length === LENGTH.cedula ? 'cedula' : null;
  return kind === null ? null : { kind, value, problem: checkTaxId({ kind, value }) };
}

/** Como se escribe a mano: 1-01-01063-2 y 402-1234567-8. Lo demás, tal cual. */
export function formatTaxId(id: TaxIdValue): string {
  if (id.kind === 'rnc' && /^\d{9}$/.test(id.value)) return id.value.replace(/^(\d)(\d{2})(\d{5})(\d)$/, '$1-$2-$3-$4');
  if (id.kind === 'cedula' && /^\d{11}$/.test(id.value)) return id.value.replace(/^(\d{3})(\d{7})(\d)$/, '$1-$2-$3');
  return id.value;
}
