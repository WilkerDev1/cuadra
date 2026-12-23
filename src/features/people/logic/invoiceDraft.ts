// Lo que se está escribiendo en el formulario de factura, y cómo pasa a líneas del núcleo. Puro.
import { computeLine, type Id, type InvoiceContent, type InvoiceDetail, type InvoiceLine, type InvoiceLineInput, type IsoDate, type LineSuggestion, type Minor, type Tax } from '../../../core';
import { formatQuantity, parseQuantity } from './quantity';

export interface DraftLine {
  key: string;
  description: string;
  quantity: string;
  priceMinor: Minor | null;
  /** «10 %» o «150»: lo que se escriba. */
  discount: { minor: Minor | null; bp: number | null };
  taxId: Id | null;
  /** Lo que ya estaba calculado al volver a abrir el borrador. Se suelta en cuanto cambia un número. */
  taxMinor?: Minor;
}

export interface Draft {
  contactId: Id | null;
  issueDate: IsoDate;
  dueDate: IsoDate | null;
  categoryOptionId: Id | null;
  fiscalNumber: string;
  notes: string;
  /** Los precios se escriben con el impuesto dentro. */
  taxIncluded: boolean;
  lines: DraftLine[];
}

let seq = 0;
export const newLine = (taxId: Id | null = null): DraftLine => ({ key: `l${(seq += 1)}`, description: '', quantity: '1', priceMinor: null, discount: { minor: null, bp: null }, taxId });

export const lineFrom = (s: Pick<LineSuggestion, 'description' | 'unitPriceMinor' | 'taxId'>, line: DraftLine): DraftLine => ({ ...line, description: s.description, priceMinor: s.unitPriceMinor, taxId: s.taxId });

export const isBlank = (l: DraftLine): boolean => l.description.trim() === '' && l.priceMinor === null;

export type LineProblem = 'description' | 'quantity' | 'price' | 'discount';
export function lineProblem(l: DraftLine): LineProblem | null {
  if (l.description.trim() === '') return 'description';
  if (parseQuantity(l.quantity) === null) return 'quantity';
  if (l.priceMinor === null) return 'price';
  return null;
}

export function toInput(l: DraftLine, taxIncluded: boolean): InvoiceLineInput {
  return {
    description: l.description.trim(),
    quantityMilli: parseQuantity(l.quantity) ?? 1000,
    unitPriceMinor: l.priceMinor ?? 0,
    taxId: l.taxId,
    ...(l.discount.bp !== null ? { discountBp: l.discount.bp } : l.discount.minor !== null ? { discountMinor: l.discount.minor } : {}),
    ...(taxIncluded && l.taxId !== null ? { priceIncludesTax: true } : l.taxMinor === undefined ? {} : { taxMinor: l.taxMinor }),
  };
}

export type Computed = { ok: true; line: InvoiceLine } | { ok: false; problem: LineProblem };
/** La línea con su importe, por la misma cuenta que la guardará. */
export function compute(l: DraftLine, taxIncluded: boolean, taxes: ReadonlyMap<Id, Tax>): Computed {
  const problem = lineProblem(l);
  if (problem !== null) return { ok: false, problem };
  try {
    return { ok: true, line: computeLine(toInput(l, taxIncluded), l.taxId === null ? null : (taxes.get(l.taxId)?.rateBp ?? null)) };
  } catch {
    // Lo demás ya se miró: solo queda un descuento mayor que la línea, o un total que no cabe.
    return { ok: false, problem: l.discount.minor !== null || l.discount.bp !== null ? 'discount' : 'price' };
  }
}

/** Las que ya tienen algo, para el papel que se ve al lado. A la que está a medio escribir se le supone lo que falta. */
export function previewLines(d: Draft, taxes: ReadonlyMap<Id, Tax>): InvoiceLine[] {
  return d.lines.filter((l) => !isBlank(l)).flatMap((l) => {
    const filled: DraftLine = { ...l, description: l.description.trim() === '' ? '…' : l.description, priceMinor: l.priceMinor ?? 0, quantity: parseQuantity(l.quantity) === null ? '1' : l.quantity };
    const whole = compute(filled, d.taxIncluded, taxes);
    const r = whole.ok ? whole : compute({ ...filled, discount: { minor: null, bp: null } }, d.taxIncluded, taxes);
    return r.ok ? [r.line] : [];
  });
}

export const toContent = (d: Draft): InvoiceContent => ({
  contactId: d.contactId,
  issueDate: d.issueDate,
  dueDate: d.dueDate,
  categoryOptionId: d.categoryOptionId,
  fiscalNumber: d.fiscalNumber.trim() === '' ? null : d.fiscalNumber.trim(),
  notes: d.notes,
  lines: d.lines.filter((l) => !isBlank(l)).map((l) => toInput(l, d.taxIncluded)),
});

/**
 * «Deshacer» de un borrador tirado: vuelve con lo que se veía. Si eso no se puede guardar (un precio sin concepto, un
 * comprobante a medias), vuelve con lo último guardado: perderlo entero no es una opción.
 */
export const recoverDraft = <T>(restore: (content: InvoiceContent) => Promise<T>, typed: Draft, saved: InvoiceDetail): Promise<T> =>
  restore(toContent(typed)).catch(() => restore(toContent(draftOf(saved))));

export function draftOf(i: InvoiceDetail): Draft {
  return {
    contactId: i.contactId,
    issueDate: i.issueDate,
    dueDate: i.dueDate,
    categoryOptionId: i.categoryOptionId,
    fiscalNumber: i.fiscalNumber ?? '',
    notes: i.notes,
    taxIncluded: false,
    lines: i.lines.map((l) => ({
      ...newLine(l.taxId),
      description: l.description,
      quantity: formatQuantity(l.quantityMilli),
      priceMinor: l.unitPriceMinor,
      discount: { minor: l.discountMinor === 0 ? null : l.discountMinor, bp: null },
      taxMinor: l.taxMinor,
    })),
  };
}

export type DraftProblem = { at: 'contact' | 'lines' } | { at: 'line'; key: string; problem: LineProblem };
/** Lo que falta para emitir, de arriba abajo. El primero recibe el foco. */
export function draftProblems(d: Draft, taxes: ReadonlyMap<Id, Tax>): DraftProblem[] {
  const out: DraftProblem[] = [];
  if (d.contactId === null) out.push({ at: 'contact' });
  const written = d.lines.filter((l) => !isBlank(l));
  if (written.length === 0) out.push({ at: 'lines' });
  for (const l of written) {
    const r = compute(l, d.taxIncluded, taxes);
    if (!r.ok) out.push({ at: 'line', key: l.key, problem: r.problem });
  }
  return out;
}

/** De lo que se señaló al intentar emitir, lo que sigue mal. Lo que se va escribiendo después no se regaña hasta volver a intentarlo. */
export function stillWrong(shown: readonly DraftProblem[], now: readonly DraftProblem[]): DraftProblem[] {
  const id = (p: DraftProblem) => (p.at === 'line' ? `${p.key} ${p.problem}` : p.at);
  const left = new Set(now.map(id));
  return shown.filter((p) => left.has(id(p)));
}

/** «10 %», «10%» es un porcentaje; «150», dinero, que se lee fuera con la moneda del espacio. null: no es porcentaje. */
export function parsePercent(text: string): number | null {
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?\s*%$/.exec(text.trim());
  if (m === null) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bp <= 10_000 ? bp : null;
}
