// Una factura electrónica leída de su foto, puesta en el formulario. Regla: lo que trae el QR entra donde no se había
// escrito nada; lo que no trae se queda vacío y se marca, nunca se inventa. Puro: la foto la mira components/usePhotoInvoice.
import { evaluateExpression } from '../../../ui/domain/amountLogic';
import type { EcfReading, Field, FieldValue, FieldValues, Id, IsoDate, Minor } from '../../../core';
import { exprFromMinor } from './amount';
import { fieldValueEquals, type EntryState } from './entry';
import { valueFits } from './quick';

/** Lo que el papel puede decir de un movimiento. */
export type PaperPart = 'amount' | 'date' | 'description' | 'taxes' | `field:${Id}`;

export interface InvoiceContext {
  fields: readonly Field[];
  currency: { code: string; minorDigits: number };
  /** Hasta qué día está cerrado el libro: la fecha de un papel de entonces no va en el movimiento. */
  closedThrough?: IsoDate | null;
}

export interface FillInvoice extends InvoiceContext {
  /** La fecha con la que se abrió el formulario: mientras siga puesta, nadie la ha elegido. */
  openedOn: IsoDate;
  /** Poner lo del papel aunque ya hubiera otra cosa escrita. */
  force?: boolean;
  /** Otra anotación de una factura ya anotada: su número se queda en la primera. */
  again?: boolean;
}

/** Los comprobantes fiscales van en pesos: en un libro en otra moneda ese total no es el del libro. */
export const amountOf = (r: EcfReading, currency: InvoiceContext['currency']): Minor | null => (currency.code === 'DOP' ? r.amountMinor : null);

const fieldOf = (fields: readonly Field[], role: Field['role']) => fields.find((f) => f.role === role && f.active);

/** La plantilla de despacho trae «Fecha de factura»; quien la crea a mano queda con la otra clave. */
const DATE_KEYS = ['fecha_factura', 'fecha_de_factura'];

/** El campo para la fecha del papel, si el libro lo lleva. */
export const invoiceDateField = (fields: readonly Field[]) => fields.find((f) => f.type === 'date' && f.active && DATE_KEYS.includes(f.key));

/** El día del papel cae en un mes ya cerrado. */
export const paperClosed = (r: EcfReading, closedThrough: IsoDate | null | undefined): boolean => r.draft.date !== null && closedThrough != null && r.draft.date <= closedThrough;

/** Los datos del papel que van en campos: el número, su fecha y de quién es, si ya tiene ficha. */
export function paperValues(r: EcfReading, fields: readonly Field[]): Array<{ id: Id; value: FieldValue | null }> {
  const out: Array<{ id: Id; value: FieldValue | null }> = [];
  const contact = fieldOf(fields, 'contact');
  const reference = fieldOf(fields, 'reference');
  if (contact !== undefined) out.push({ id: contact.id, value: r.contact === null ? null : { type: 'list', optionId: r.contact.id } });
  if (reference !== undefined) out.push({ id: reference.id, value: { type: 'text', value: r.draft.voucher } });
  // Si el QR no trae la fecha ya se pide la del movimiento: marcar también este campo sería pedirla dos veces.
  const issued = invoiceDateField(fields);
  if (issued !== undefined && r.draft.date !== null) out.push({ id: issued.id, value: { type: 'date', value: r.draft.date } });
  return out;
}

export function fillInvoice(state: EntryState, r: EcfReading, { fields, currency, openedOn, closedThrough, force = false, again = false }: FillInvoice): EntryState {
  // Sin el RNC propio no se sabe si es compra o venta: se queda el tipo que tenía puesto.
  const kind = r.draft.warnings.includes('own_unknown') ? state.kind : r.kind;
  const values: FieldValues = {};
  for (const [id, v] of Object.entries(state.values)) if (kind === state.kind || valueFits(fields, id, v, kind)) values[id] = v;
  const number = again ? fieldOf(fields, 'reference')?.id : undefined;
  for (const { id, value } of paperValues(r, fields)) if (id !== number && value !== null && (force || values[id] === undefined)) values[id] = value;
  const amount = amountOf(r, currency);
  const { date } = r.draft;
  const untouched = state.date === openedOn || state.date === '';
  return {
    ...state,
    kind,
    values,
    ...(amount !== null && (force || state.expr === '') ? { expr: exprFromMinor(amount, currency.minorDigits) } : {}),
    // Una de consumo no trae la fecha. Dejar la de hoy sería inventarla. La de un mes cerrado no se puede anotar.
    ...(!paperClosed(r, closedThrough) && (untouched || (force && date !== null)) ? { date: date ?? '' } : {}),
  };
}

export interface InvoiceMarks {
  /** Está como lo dice el papel. */
  read: ReadonlySet<PaperPart>;
  /** El QR no lo trae y sigue vacío, en el orden del formulario. */
  missing: readonly PaperPart[];
  /** Hay escrita otra cosa que la del papel. */
  other: readonly PaperPart[];
  /** El total del papel cuando el libro va en otra moneda: no se pone, pero se dice. */
  pesos: Minor | null;
}

export const NO_MARKS: InvoiceMarks = { read: new Set(), missing: [], other: [], pesos: null };

/** Cómo va el formulario frente al papel. Sale de lo que hay puesto ahora: al rellenar o corregir algo, su marca cambia. */
export function invoiceMarks(state: EntryState, r: EcfReading, { fields, currency, closedThrough, taxes }: InvoiceContext & { /** El espacio lleva impuestos. */ taxes: boolean }): InvoiceMarks {
  const read = new Set<PaperPart>();
  const missing: PaperPart[] = [];
  const other: PaperPart[] = [];
  const compare = (part: PaperPart, paper: boolean, empty: boolean, same: boolean) => {
    if (!paper) {
      if (empty) missing.push(part);
    } else if (same) read.add(part);
    else other.push(part);
  };
  const amount = amountOf(r, currency);
  const written = state.expr === '' ? null : evaluateExpression(state.expr, currency.minorDigits);
  if (amount !== null) compare('amount', true, state.expr === '', written?.ok === true && written.minor === amount);
  // De un mes cerrado ni se compara: que sea otra es lo que toca.
  if (!paperClosed(r, closedThrough)) compare('date', r.draft.date !== null, state.date === '', state.date === r.draft.date);
  if (state.description.trim() === '') missing.push('description');
  for (const { id, value } of paperValues(r, fields)) compare(`field:${id}`, value !== null, state.values[id] === undefined, value !== null && fieldValueEquals(state.values[id], value));
  // El de una factura de consumo no se adelanta: no hace falta copiarlo.
  if (taxes && r.draft.vatMinor > 0 && !r.draft.warnings.includes('no_credit') && (state.taxes ?? []).length === 0) missing.push('taxes');
  return { read, missing, other, pesos: amount === null ? r.amountMinor : null };
}
