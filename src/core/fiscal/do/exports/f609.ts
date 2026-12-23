// Formato 609: pagos por servicios al exterior. Norma General 07-18 (art. 6), instructivo de marzo de 2026 y plantilla de
// la DGII. La herramienta de prevalidación no lo comprueba: las reglas son las de la plantilla.
import type { IsoDate, Minor, Person } from '../types';
import { amount, buildFiling, day, monthOf, repeatedBy, type Checker, type FilingFile, type FilingRequest } from './common';

export interface ForeignPaymentRow {
  id: string;
  name: string;
  person: Person;
  /** Pasaporte, NIT u otro número fiscal. */
  taxId: string;
  /** ISO 3166-1 numérico de tres cifras: '840'. */
  country: string;
  /** Dos cifras; la primera es el tipo de servicio: 24, 52, 84… */
  serviceDetail: number | null;
  /** ¿Es parte relacionada? (Código Tributario, art. 281). */
  related: boolean;
  document: string;
  date: IsoDate;
  amountMinor: Minor;
  /** Día del pago, si se retuvo. */
  withheldOn: IsoDate | null;
  /** Base del ISR. */
  presumedMinor: Minor;
  isrWithheldMinor: Minor;
}

export interface ForeignPaymentTotals {
  count: number;
  amountMinor: Minor;
  presumedMinor: Minor;
  isrWithheldMinor: Minor;
}

/** Detalles que ofrece la plantilla. */
export const SERVICE_DETAILS: ReadonlySet<number> = new Set([
  11, 12, 21, 22, 23, 24, 31, 32, 33, 41, 42, 51, 52, 53, 54, 61, 62, 63, 64, 65, 71, 81, 82, 83, 84,
]);

/** La plantilla solo admite letras sin acento, cifras y espacios: «Diseños & Más, S.A.» → «Disenos Mas S A». */
export const plainText = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim();

const NAME_MAX = 50;
const ID_MAX = 50;
const DOCUMENT_MAX = 30;
const name = (s: string): string => plainText(s).slice(0, NAME_MAX).trimEnd();
const compact = (s: string): string => plainText(s).replaceAll(' ', '');

const columns = (r: ForeignPaymentRow): string[] => [
  name(r.name),
  r.person === 'natural' ? '1' : '2',
  compact(r.taxId),
  r.country,
  String(Math.trunc((r.serviceDetail ?? 0) / 10)),
  String(r.serviceDetail ?? ''),
  r.related ? '1' : '0',
  plainText(r.document),
  day(r.date),
  amount(r.amountMinor),
  day(r.withheldOn),
  amount(r.presumedMinor),
  amount(r.isrWithheldMinor),
];

function checkRow(r: ForeignPaymentRow, c: Checker, period: string, today: IsoDate): void {
  const text = (value: string, clean: string, column: number, max: number, tooLong: 'block' | 'warn') => {
    if (clean === '') c.block(value.trim() === '' ? 'text_missing' : 'text_characters', column, { value });
    else if (clean.length > max) c[tooLong]('text_too_long', column, { value, max });
  };
  text(r.name, plainText(r.name), 1, NAME_MAX, 'warn');
  text(r.taxId, compact(r.taxId), 3, ID_MAX, 'block');
  text(r.document, plainText(r.document), 8, DOCUMENT_MAX, 'block');
  if (!/^\d{3}$/.test(r.country) || r.country === '000' || r.country === '214') c.block('country_invalid', 4, { value: r.country });
  if (r.serviceDetail === null) c.block('service_detail_missing', 6);
  else if (!SERVICE_DETAILS.has(r.serviceDetail)) c.block('service_detail_invalid', 6, { value: r.serviceDetail });

  const goodDate = c.date(r.date, 9, today);
  if (!c.amounts([[10, r.amountMinor], [12, r.presumedMinor], [13, r.isrWithheldMinor]])) return;
  if (r.amountMinor === 0) c.block('amount_missing', 10);
  if (r.isrWithheldMinor > r.presumedMinor) c.block('isr_exceeds_rate', 13, { amount: r.isrWithheldMinor, max: r.presumedMinor, rateBp: 10_000 });
  if (r.presumedMinor > r.amountMinor) c.warn('presumed_exceeds', 12, { amount: r.presumedMinor, max: r.amountMinor });
  if (r.withheldOn === null) {
    if (r.presumedMinor > 0 || r.isrWithheldMinor > 0) c.block('withheld_date_missing', 11);
  } else if (c.date(r.withheldOn, 11, today)) {
    // La plantilla quiere exigirlo y por un error suyo no lo hace.
    if (monthOf(r.withheldOn) !== period) c.block('withheld_month_mismatch', 11, { value: r.withheldOn, period });
    if (goodDate && r.withheldOn < r.date) c.warn('paid_before_document', 11, { value: r.withheldOn, date: r.date });
  }
}

export function export609(request: FilingRequest<ForeignPaymentRow>): FilingFile & { totals: ForeignPaymentTotals } {
  // Un documento pagado en dos partes puede salir dos veces: se avisa.
  const repeated = repeatedBy<ForeignPaymentRow>((r) => `${compact(r.taxId)}|${plainText(r.document)}`, 'warn');
  const file = buildFiling('609', request, columns, (row, checker) => {
    checkRow(row, checker, request.period, request.today);
    repeated(row, checker, 8);
  });
  const sum = (of: (r: ForeignPaymentRow) => Minor) => request.rows.reduce((total, r) => total + of(r), 0);
  return {
    ...file,
    totals: { count: request.rows.length, amountMinor: sum((r) => r.amountMinor), presumedMinor: sum((r) => r.presumedMinor), isrWithheldMinor: sum((r) => r.isrWithheldMinor) },
  };
}
