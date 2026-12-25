// Una factura electrónica leída de su foto o de su PDF, puesta en el formulario. Regla: lo que trae el QR (y lo que el texto
// del PDF dice sin duda) entra donde no se había escrito nada; lo que falta se queda vacío y se marca, nunca se inventa.
// Puro: el papel lo mira components/usePhotoInvoice.
import { evaluateExpression } from '../../../ui/domain/amountLogic';
import { normalizeSearch, paperFits, type Field, type FieldOption, type FieldValue, type FieldValues, type Id, type IsoDate, type Minor, type PaperReading, type Tax, type TaxInput, type TxDraft } from '../../../core';
import { exprFromMinor } from './amount';
import { fieldValueEquals, type EntryState } from './entry';
import { valueFits } from './quick';

/** Lo que el papel puede decir de un movimiento. */
export type PaperPart = 'amount' | 'date' | 'description' | 'taxes' | `field:${Id}`;

export interface InvoiceContext {
  fields: ReadonlyArray<Field & { options?: readonly FieldOption[] }>;
  currency: { code: string; minorDigits: number };
  /** Hasta qué día está cerrado el libro: la fecha de un papel de entonces no va en el movimiento. */
  closedThrough?: IsoDate | null;
  /** Los impuestos del libro, si los lleva: con ellos se pone el ITBIS que diga el PDF. */
  taxRules?: readonly Tax[] | undefined;
}

export interface FillInvoice extends InvoiceContext {
  /** La fecha con la que se abrió el formulario: mientras siga puesta, nadie la ha elegido. */
  openedOn: IsoDate;
  /** Poner lo del papel aunque ya hubiera otra cosa escrita. */
  force?: boolean;
  /** Otra anotación de una factura ya anotada: su número se queda en la primera. */
  again?: boolean;
  /** El tipo lo dijo la persona o el enlace, y no es solo el de siempre. */
  kindSaid?: boolean;
  /** La persona tocó el tipo en esta hoja. */
  kindTouched?: boolean;
}

/** Los comprobantes fiscales van en pesos: en un libro en otra moneda ese total no es el del libro. */
export const amountOf = (r: PaperReading, currency: InvoiceContext['currency']): Minor | null => (currency.code === 'DOP' ? r.amountMinor : null);

const fieldOf = <F extends Field>(fields: readonly F[], role: Field['role']): F | undefined => fields.find((f) => f.role === role && f.active);

/** La plantilla de despacho trae «Fecha de factura»; quien la crea a mano queda con la otra clave. */
const DATE_KEYS = ['fecha_factura', 'fecha_de_factura'];

/** El campo para la fecha del papel, si el libro lo lleva. */
export const invoiceDateField = (fields: readonly Field[]) => fields.find((f) => f.type === 'date' && f.active && DATE_KEYS.includes(f.key));

/** El día del papel cae en un mes ya cerrado. */
export const paperClosed = (r: PaperReading, closedThrough: IsoDate | null | undefined): boolean => r.draft.date !== null && closedThrough != null && r.draft.date <= closedThrough;

/** «Almacén Ficticio, S.R.L.» y «Almacén Ficticio» son la misma ficha. */
const bare = (name: string): string =>
  normalizeSearch(name)
    .replace(/[.,]/g, '')
    .replace(/(?: (?:srl|sas|sa|eirl|cxa|c por a|inc|corp))+$/, '')
    .trim();

const namesakes = (options: readonly FieldOption[], name: string): FieldOption[] => options.filter((o) => o.active && o.mergedIntoId == null && bare(o.label) === bare(name));

/** La ficha que ya se llama como dice el PDF. Con dos que se llamen así no se elige. */
function namesake(options: readonly FieldOption[], name: string): Id | null {
  const same = namesakes(options, name);
  return same.length === 1 ? same[0]!.id : null;
}

/** El nombre leído del PDF que no tiene ninguna ficha: se ofrece crearla. */
export function newContactName(r: PaperReading, fields: InvoiceContext['fields']): string | null {
  const contact = fieldOf(fields, 'contact');
  const name = r.contact === null ? (r.paper?.name ?? null) : null;
  return contact === undefined || name === null || namesakes(contact.options ?? [], name).length > 0 ? null : name;
}

/** De quién es: por su RNC o, si no, la ficha que se llame como dice el PDF. */
function whoOf(r: PaperReading, fields: InvoiceContext['fields']): { id: Id; value: FieldValue | null; fromPdf: boolean } | null {
  const contact = fieldOf(fields, 'contact');
  if (contact === undefined) return null;
  const named = r.contact === null && r.paper?.name != null ? namesake(contact.options ?? [], r.paper.name) : null;
  const optionId = r.contact?.id ?? named;
  return { id: contact.id, value: optionId === null ? null : { type: 'list', optionId }, fromPdf: named !== null };
}

/** El nombre que trae el PDF cuando el libro no tiene dónde apuntar a la persona: va de concepto. */
const conceptOf = (r: PaperReading, fields: InvoiceContext['fields']): string | null => (fieldOf(fields, 'contact') === undefined ? (r.paper?.name ?? null) : null);

export interface PaperTaxes {
  ids: readonly Id[];
  /** Con los montos del papel, que mandan sobre la tasa. */
  inputs: readonly TaxInput[];
  totalMinor: Minor;
}

/**
 * El ITBIS que dice el PDF, con los impuestos del libro. null: el papel no lo dice sin duda, o el libro no tiene ese
 * impuesto (ponerlo a medias sería inventar). Sin ninguno: el papel dice que no lleva.
 */
export function paperTaxes(r: PaperReading, rules: readonly Tax[] | undefined, kind: 'income' | 'expense', date: IsoDate): PaperTaxes | null {
  const vat = r.paper?.vat;
  if (rules === undefined || vat == null) return null;
  const side = kind === 'income' ? 'in' : 'out';
  const inputs: TaxInput[] = [];
  for (const line of vat) {
    const rule = rules.find((t) => t.kind === 'vat' && t.rateBp === line.rateBp && t.active && (t.appliesTo === 'both' || t.appliesTo === side) && (t.from === null || date >= t.from) && (t.to === null || date <= t.to));
    if (rule === undefined) return null;
    inputs.push({ taxId: rule.id, amountMinor: line.amountMinor, ...(line.baseMinor === null ? {} : { baseMinor: line.baseMinor }) });
  }
  return { ids: inputs.map((i) => i.taxId), inputs, totalMinor: r.amountMinor };
}

const sameSet = (a: readonly Id[], b: readonly Id[]): boolean => a.length === b.length && a.every((id) => b.includes(id));

/** Los montos del papel valen mientras el monto y los impuestos marcados sigan siendo los suyos. */
export const paperApplies = (paper: PaperTaxes | null, amountMinor: Minor | null, ids: readonly Id[] | undefined): paper is PaperTaxes =>
  paper !== null && paper.ids.length > 0 && amountMinor === paper.totalMinor && sameSet(paper.ids, ids ?? []);

/** El borrador con el ITBIS del papel en vez del calculado. */
export const withPaperTaxes = (draft: TxDraft, paper: PaperTaxes | null): TxDraft =>
  paperApplies(paper, draft.amountMinor, draft.taxes?.map((t) => t.taxId)) ? { ...draft, taxes: paper.inputs } : draft;

/** Los datos del papel que van en campos: el número, su fecha y de quién es, si ya tiene ficha. */
export function paperValues(r: PaperReading, fields: InvoiceContext['fields']): Array<{ id: Id; value: FieldValue | null }> {
  const out: Array<{ id: Id; value: FieldValue | null }> = [];
  const who = whoOf(r, fields);
  const reference = fieldOf(fields, 'reference');
  if (who !== null) out.push({ id: who.id, value: who.value });
  if (reference !== undefined) out.push({ id: reference.id, value: { type: 'text', value: r.draft.voucher } });
  // Si el QR no trae la fecha ya se pide la del movimiento: marcar también este campo sería pedirla dos veces.
  const issued = invoiceDateField(fields);
  if (issued !== undefined && r.draft.date !== null) out.push({ id: issued.id, value: { type: 'date', value: r.draft.date } });
  return out;
}

export function fillInvoice(state: EntryState, r: PaperReading, { fields, currency, openedOn, closedThrough, taxRules, force = false, again = false, kindSaid = false, kindTouched = false }: FillInvoice): EntryState {
  // Sin el RNC propio el papel no sabe de qué lado está: vale lo que dijo la persona y, si no dijo nada, lo que es casi
  // siempre un papel que se guarda, una compra. Nunca el tipo que más se anota.
  // El tipo que la persona tocó en esta hoja manda siempre, aunque el papel sea del otro.
  const kind = kindTouched || (kindSaid && paperFits(r, state.kind)) ? state.kind : r.kind;
  /** En el otro sentido, el número, de quién es y el ITBIS del papel no valen: entran el monto, la fecha y el concepto. */
  const fits = paperFits(r, kind);
  const values: FieldValues = {};
  for (const [id, v] of Object.entries(state.values)) if (kind === state.kind || valueFits(fields, id, v, kind)) values[id] = v;
  const number = again ? fieldOf(fields, 'reference')?.id : undefined;
  for (const { id, value } of fits ? paperValues(r, fields) : []) if (id !== number && value !== null && (force || values[id] === undefined)) values[id] = value;
  const amount = amountOf(r, currency);
  const { date } = r.draft;
  const untouched = state.date === openedOn || state.date === '';
  const concept = conceptOf(r, fields);
  // Si el papel dice que no lleva ITBIS, se apunta sin ninguno para que la costumbre no lo añada.
  const taxes = amount === null || !fits ? null : paperTaxes(r, taxRules, kind, date ?? openedOn);
  return {
    ...state,
    kind,
    values,
    ...(amount !== null && (force || state.expr === '') ? { expr: exprFromMinor(amount, currency.minorDigits) } : {}),
    // Una de consumo no trae la fecha. Dejar la de hoy sería inventarla. La de un mes cerrado no se puede anotar.
    ...(!paperClosed(r, closedThrough) && (untouched || (force && date !== null)) ? { date: date ?? '' } : {}),
    ...(concept !== null && state.description.trim() === '' ? { description: concept } : {}),
    ...(taxes !== null && (force || state.taxes === undefined) ? { taxes: taxes.ids } : {}),
  };
}

export interface InvoiceMarks {
  /** Está como lo dice el papel. */
  read: ReadonlySet<PaperPart>;
  /** De lo anterior, lo que salió del texto del PDF y no del QR. */
  fromPdf: ReadonlySet<PaperPart>;
  /** El papel no lo trae y sigue vacío, en el orden del formulario. */
  missing: readonly PaperPart[];
  /** Hay escrita otra cosa que la del papel. */
  other: readonly PaperPart[];
  /** El total del papel cuando el libro va en otra moneda: no se pone, pero se dice. */
  pesos: Minor | null;
  /** El papel es de este otro tipo: su número, de quién es y su ITBIS no van en el que está puesto. */
  turn: 'income' | 'expense' | null;
}

export const NO_MARKS: InvoiceMarks = { read: new Set(), fromPdf: new Set(), missing: [], other: [], pesos: null, turn: null };

/** Cómo va el formulario frente al papel. Sale de lo que hay puesto ahora: al rellenar o corregir algo, su marca cambia. */
export function invoiceMarks(state: EntryState, r: PaperReading, { fields, currency, closedThrough, taxRules, taxes, again = false }: InvoiceContext & Pick<FillInvoice, 'again'> & { /** El espacio lleva impuestos. */ taxes: boolean }): InvoiceMarks {
  const read = new Set<PaperPart>();
  const fromPdf = new Set<PaperPart>();
  const missing: PaperPart[] = [];
  const other: PaperPart[] = [];
  const compare = (part: PaperPart, paper: boolean, empty: boolean, same: boolean, text = false) => {
    if (!paper) {
      if (empty) missing.push(part);
    } else if (same) {
      read.add(part);
      if (text) fromPdf.add(part);
    } else other.push(part);
  };
  const amount = amountOf(r, currency);
  const written = state.expr === '' ? null : evaluateExpression(state.expr, currency.minorDigits);
  const writtenMinor = written?.ok === true ? written.minor : null;
  if (amount !== null) compare('amount', true, state.expr === '', writtenMinor === amount);
  // De un mes cerrado ni se compara: que sea otra es lo que toca.
  if (!paperClosed(r, closedThrough)) compare('date', r.draft.date !== null, state.date === '', state.date === r.draft.date, r.paper?.date != null);
  const concept = conceptOf(r, fields);
  if (state.description.trim() === '') missing.push('description');
  // Un concepto propio no contradice al papel: solo se marca el que salió de él.
  else if (concept !== null && state.description === concept) compare('description', true, false, true, true);
  const pesos = amount === null ? r.amountMinor : null;
  // Puesto en el otro sentido, de lo demás no hay nada que marcar ni que discutir: se dice qué es el papel.
  if (!paperFits(r, state.kind)) return { read, fromPdf, missing, other: [], pesos, turn: r.kind };
  const who = whoOf(r, fields);
  const number = again ? fieldOf(fields, 'reference')?.id : undefined;
  for (const { id, value } of paperValues(r, fields)) {
    // Un nombre leído que aún no tiene ficha no falta: se ofrece crearla.
    if (id === who?.id && state.values[id] === undefined && newContactName(r, fields) !== null) continue;
    // Otra anotación de la misma factura va sin su número a propósito.
    if (id === number) continue;
    compare(`field:${id}`, value !== null, state.values[id] === undefined, value !== null && fieldValueEquals(state.values[id], value), id === who?.id && who.fromPdf);
  }
  const vat = amount === null ? null : paperTaxes(r, taxRules, state.kind, r.draft.date ?? state.date);
  const chosen = state.taxes ?? [];
  if (taxes && vat !== null && vat.ids.length > 0) {
    // Con otro monto, el ITBIS ya no es el del papel: ni se marca ni se discute.
    if (chosen.length === 0) missing.push('taxes');
    else if (!sameSet(vat.ids, chosen)) other.push('taxes');
    else if (writtenMinor === amount) compare('taxes', true, false, true, true);
  }
  // El de una factura de consumo no se adelanta: no hace falta copiarlo.
  else if (taxes && vat === null && r.draft.vatMinor > 0 && !r.draft.warnings.includes('no_credit') && chosen.length === 0) missing.push('taxes');
  return { read, fromPdf, missing, other, pesos, turn: null };
}
