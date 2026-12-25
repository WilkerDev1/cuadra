// Borradores de facturas, cotizaciones y notas de crédito. Un borrador no debe nada ni mueve dinero: emitirlo (que le da
// número), anularlo, cobrarlo y descartarlo lo hace la persona.
import { computeLine, invoiceTotals, type InvoiceLineInput } from '../../invoice-math';
import type { InvoiceDetail, InvoiceSummary } from '../../services/invoices';
import { normalizeSearch } from '../../text';
import type { Id, InvoiceKind, InvoiceLine, IsoDate, Tax } from '../../types';
import { readDay } from '../filter';
import { fromRef, pick, roleField } from '../names';
import { argument, count, day, joined, own, phrase, quote, wordOf, type Said } from '../out';
import type { Step } from '../plan';
import { RefBook } from '../refs';
import { flag, listOf, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineWrite, ToolFault, type Desk, type Planned } from '../tool';
import { atItem, categoriesFor, clean, People, readAmount, readDate, REPEAT } from './writing';

const MAX_OPERATIONS = 20;
const MAX_LINES = 100;
const WHAT = ['crear', 'cambiar', 'desde_cotizacion', 'duplicar', 'nota_de_credito'] as const;
const KIND = { factura: 'invoice', cotizacion: 'quote' } as const satisfies Record<string, InvoiceKind>;
const DOCUMENT: Record<InvoiceKind, string> = { invoice: 'factura', quote: 'cotización', credit_note: 'nota de crédito' };

const LINE = object(
  {
    descripcion: text('Qué se vende.'),
    cantidad: text('Con punto para los decimales: "1.5". Sin ella, 1.'),
    precio: text('De cada uno, como texto: "1250.00".'),
    descuento: text('En dinero, de la línea entera.'),
    descuento_porciento: text('O en porcentaje: "10".'),
    itbis_incluido: flag('true si el precio ya trae el impuesto dentro.'),
    sin_itbis: flag('true si la persona dice que no lleva.'),
    impuesto: text('Nombre del impuesto, si no es el de siempre.'),
  },
  ['descripcion'],
);
const OPERATION = object(
  {
    que: oneOf(WHAT, 'Todas dejan un borrador. cambiar: solo un borrador. desde_cotizacion: la factura de una cotización ya emitida. nota_de_credito: devuelve una factura emitida.'),
    factura: text('Cuál documento ya hecho: referencia (fac_…), número o nombre del cliente. En crear no va.'),
    tipo: oneOf(['factura', 'cotizacion'], 'En crear y duplicar. Sin él, factura.'),
    cliente: text('A nombre de quién: nombre o referencia (per_…).'),
    crear_persona: flag('true si ese cliente es nuevo.'),
    lineas: listOf(LINE, 'Lo que lleva. En cambiar reemplaza todas las líneas; en nota_de_credito, sin ellas devuelve todo.'),
    categoria: text('Categoría de ingreso.'),
    fecha: text('AAAA-MM-DD. Sin ella, hoy.'),
    vence: text('AAAA-MM-DD, o "no". Sin él, los días de crédito del cliente.'),
    ncf: text('El NCF o e-NCF que dio el sistema autorizado. Nunca se inventa.'),
    nota: text('Nota del documento.'),
  },
  ['que'],
);
const INPUT = object({ operaciones: listOf(OPERATION, `Hasta ${String(MAX_OPERATIONS)} de una vez.`), repetir: REPEAT }, ['operaciones']);
type Operation = InputOf<typeof OPERATION>;
type Line = InputOf<typeof LINE>;
type What = Operation['que'];
type Arg = Exclude<keyof Operation, 'que'>;
type At = (field: string) => Said;

const CONTENT: readonly Arg[] = ['cliente', 'crear_persona', 'lineas', 'categoria', 'fecha', 'vence', 'ncf', 'nota'];
/** Lo que cada operación usa. Un dato de más no se ignora en silencio: se dice. */
const TAKES: Record<What, readonly Arg[]> = {
  crear: [...CONTENT, 'tipo'],
  cambiar: [...CONTENT, 'factura'],
  desde_cotizacion: ['factura'],
  duplicar: ['factura', 'tipo'],
  nota_de_credito: ['factura', 'lineas', 'nota'],
};

interface Book {
  plan: Step[];
  notes: Said[];
  unsure: Said[];
  people: People;
  /** Documentos que otra operación de esta misma llamada ya toca. */
  taken: Set<Id>;
}

/** Cuáles sirven para cada operación, y cómo se dice. */
const FITS: Record<Exclude<What, 'crear'>, { test: (i: InvoiceSummary) => boolean; none: string }> = {
  cambiar: { test: (i) => i.status === 'draft', none: 'No hay ningún borrador así. Lo emitido no se cambia: la persona lo anula y hace otro.' },
  desde_cotizacion: { test: (i) => i.kind === 'quote' && i.status === 'issued', none: 'No hay ninguna cotización emitida así.' },
  duplicar: { test: () => true, none: 'No hay ningún documento así.' },
  nota_de_credito: { test: (i) => i.kind === 'invoice' && i.status === 'issued', none: 'No hay ninguna factura emitida así.' },
};

const named = (desk: Desk, i: InvoiceSummary): Said =>
  phrase`${wordOf(DOCUMENT, i.kind)}${i.number === null ? own(' en borrador') : phrase` ${count(i.number)}`}${i.contact === null ? own('') : phrase` de ${quote(i.contact.name)}`} por ${desk.money(i.totalMinor)} (${desk.ref('factura', i.id)})`;

/** Por su referencia, por su número o su comprobante, o por el cliente si solo tiene uno que sirva. */
async function invoiceOf(desk: Desk, o: Operation & { que: Exclude<What, 'crear'> }, at: At): Promise<InvoiceDetail> {
  const said = clean(o.factura);
  if (said === '') throw badInput(at('factura'), own('Di cuál documento.'));
  const { test, none } = FITS[o.que];
  if (RefBook.looksLikeRef(said)) return desk.cuadra.invoices.get(fromRef(desk, 'factura', at('factura'), said));
  const coded = (await desk.cuadra.invoices.list(desk.ws, { code: said, limit: 50 })).items;
  let found = coded.filter(test);
  if (coded.length === 0) {
    const wanted = normalizeSearch(said);
    const all = (await desk.cuadra.invoices.list(desk.ws, { limit: 1000 })).items.filter((i) => test(i) && i.contact !== null);
    const exact = all.filter((i) => normalizeSearch(i.contact!.name) === wanted);
    found = exact.length > 0 ? exact : all.filter((i) => normalizeSearch(i.contact!.name).includes(wanted));
  }
  if (found.length === 1) return desk.cuadra.invoices.get(found[0]!.id);
  if (found.length === 0) throw new ToolFault('no_existe', phrase`${wordOf({ x: none }, 'x')} Búscalo con consultar_personas, tema facturas.`, { field: at('factura') });
  const options = found.slice(0, 10).map((i) => named(desk, i));
  throw new ToolFault('ambiguo', phrase`Hay varios: ${joined(options)}. Pregunta cuál y usa su referencia.`, { field: at('factura'), options });
}

/** Las líneas como las pide el servicio. El impuesto: el que se diga, o el de `usual` (como estaba o como otras veces). */
async function linesOf(desk: Desk, book: Book, said: readonly Line[], at: At, date: IsoDate, contactId: Id | null, usual: (description: string) => Id | null): Promise<InvoiceLineInput[]> {
  if (said.length === 0) throw badInput(at('lineas'), own('Di al menos una línea.'));
  if (said.length > MAX_LINES) throw badInput(at('lineas'), own('Demasiadas líneas.'));
  const taxes = await desk.cuadra.taxes.list(desk.ws, { date });
  const byId = new Map<Id, Tax>(taxes.map((t) => [t.id, t]));
  const assumed = new Set<Id>();
  const out: InvoiceLineInput[] = [];
  for (const l of said) {
    const description = clean(l.descripcion);
    if (description === '') throw badInput(at('lineas'), own('Cada línea dice qué se vende.'));
    if (l.precio === undefined) {
      const [before] = await desk.cuadra.invoices.suggestLines(desk.ws, { text: description, contactId, limit: 1 });
      throw badInput(at('lineas'), before === undefined
        ? phrase`¿A cuánto es ${quote(description)}?`
        : phrase`¿A cuánto es ${quote(description)}? La última vez, ${quote(before.description)} fue a ${desk.money(before.unitPriceMinor)} el ${day(before.lastDate)}: pregunta si es lo mismo.`);
    }
    const quantity = l.cantidad === undefined ? '1' : l.cantidad.trim();
    if (!/^\d{1,7}(\.\d{1,3})?$/.test(quantity) || Number(quantity) === 0) throw badInput(at('lineas'), phrase`La cantidad de ${quote(description)} es un número mayor que cero, con hasta tres decimales.`);
    if (l.descuento !== undefined && l.descuento_porciento !== undefined) throw badInput(at('lineas'), own('El descuento va en dinero o en porcentaje, no los dos.'));
    let discountBp: number | undefined;
    if (l.descuento_porciento !== undefined) {
      const percent = l.descuento_porciento.replace('%', '').trim();
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(percent) || Number(percent) > 100) throw badInput(at('lineas'), own('El descuento en porcentaje va de 0 a 100.'));
      discountBp = Math.round(Number(percent) * 100);
    }
    let taxId: Id | null = null;
    if (l.impuesto !== undefined) {
      if (l.sin_itbis === true) throw badInput(at('lineas'), own('O sin_itbis o impuesto, no los dos.'));
      const vat = taxes.filter((t) => t.kind === 'vat' && t.appliesTo !== 'out').map((t) => ({ id: t.id, name: t.name }));
      // Sin referencia propia: se busca solo por nombre.
      taxId = pick(desk, 'categoria', at('lineas'), vat, l.impuesto).id;
    } else if (l.sin_itbis !== true) {
      taxId = usual(description);
      if (taxId !== null && byId.has(taxId)) assumed.add(taxId);
    }
    out.push({
      description,
      quantityMilli: Math.round(Number(quantity) * 1000),
      unitPriceMinor: readAmount(desk, at('lineas'), l.precio),
      ...(l.itbis_incluido === true ? { priceIncludesTax: true } : {}),
      ...(l.descuento === undefined ? {} : { discountMinor: readAmount(desk, at('lineas'), l.descuento) }),
      ...(discountBp === undefined ? {} : { discountBp }),
      taxId,
    });
  }
  if (assumed.size > 0) book.notes.push(phrase`Con ${joined([...assumed].map((id) => quote(byId.get(id)!.name)))}, como las otras veces. Si no lleva, sin_itbis: true.`);
  const computed: InvoiceLine[] = out.map((l) => computeLine(l, l.taxId === null || l.taxId === undefined ? null : (byId.get(l.taxId)?.rateBp ?? null)));
  book.notes.push(phrase`El borrador suma ${desk.money(invoiceTotals(computed).totalMinor)}.`);
  return out;
}

async function categoryOf(desk: Desk, said: string, at: Said): Promise<Id> {
  return pick(desk, 'categoria', at, categoriesFor(roleField(await desk.fields(), 'category'), 'in'), said).id;
}

const dueOf = (at: At, said: string): IsoDate | null => (normalizeSearch(said) === 'no' ? null : readDay(at('vence'), said));

async function create(desk: Desk, book: Book, o: Operation, at: At): Promise<void> {
  const kind = KIND[o.tipo ?? 'factura'];
  const person = clean(o.cliente) === '' ? null : book.people.find(at('cliente'), o.cliente!, o.crear_persona);
  if (person === null && (o.lineas ?? []).length === 0) throw badInput(at('cliente'), own('¿A nombre de quién es y qué lleva?'));
  const issueDate = readDate(desk, at('fecha'), o.fecha);
  const known = person?.known ?? null;
  const usual = await desk.cuadra.invoices.defaults(desk.ws, { kind, contactId: known, date: issueDate });
  const lines = o.lineas === undefined ? undefined : await linesOf(desk, book, o.lineas, at, issueDate, known, () => usual.taxId);
  let categoryOptionId = usual.categoryOptionId;
  if (o.categoria !== undefined) categoryOptionId = await categoryOf(desk, o.categoria, at('categoria'));
  else if (categoryOptionId !== null) {
    const name = categoriesFor(roleField(await desk.fields(), 'category'), 'in').find((c) => c.id === categoryOptionId)?.name;
    if (name !== undefined) book.notes.push(phrase`En la categoría ${quote(name)}, como las otras veces.`);
  }
  if (person === null) book.notes.push(own('Sin cliente: hay que ponerlo antes de emitirlo.'));
  book.plan.push([
    'invoices.create',
    {
      workspaceId: desk.ws,
      kind,
      ...(person === null ? {} : { contactId: person.id }),
      issueDate,
      ...(o.vence === undefined ? {} : { dueDate: dueOf(at, o.vence) }),
      ...(categoryOptionId === null ? {} : { categoryOptionId }),
      ...(o.ncf === undefined ? {} : { fiscalNumber: clean(o.ncf) }),
      ...(o.nota === undefined ? {} : { notes: clean(o.nota) }),
      ...(lines === undefined ? {} : { lines }),
    },
  ]);
}

/** El impuesto de cada línea de un documento: el de la que dice lo mismo, o el de la primera. */
const asBefore = (lines: readonly InvoiceLine[]) => (description: string): Id | null => {
  const wanted = normalizeSearch(description);
  return (lines.find((l) => normalizeSearch(l.description) === wanted) ?? lines[0])?.taxId ?? null;
};

async function change(desk: Desk, book: Book, i: InvoiceDetail, o: Operation, at: At): Promise<void> {
  const person = clean(o.cliente) === '' ? null : book.people.find(at('cliente'), o.cliente!, o.crear_persona);
  const issueDate = o.fecha === undefined ? i.issueDate : readDay(at('fecha'), o.fecha);
  const contactId = person === null ? i.contactId : person.known;
  let usual = asBefore(i.lines);
  if (i.lines.length === 0) {
    const fallback = (await desk.cuadra.invoices.defaults(desk.ws, { kind: i.kind, contactId, date: issueDate })).taxId;
    usual = () => fallback;
  }
  const patch = {
    ...(person === null ? {} : { contactId: person.id }),
    ...(o.fecha === undefined ? {} : { issueDate }),
    ...(o.vence === undefined ? {} : { dueDate: dueOf(at, o.vence) }),
    ...(o.categoria === undefined ? {} : { categoryOptionId: await categoryOf(desk, o.categoria, at('categoria')) }),
    ...(o.ncf === undefined ? {} : { fiscalNumber: clean(o.ncf) }),
    ...(o.nota === undefined ? {} : { notes: clean(o.nota) }),
    ...(o.lineas === undefined ? {} : { lines: await linesOf(desk, book, o.lineas, at, issueDate, contactId, usual) }),
  };
  if (Object.keys(patch).length === 0) throw badInput(at('lineas'), own('Di qué cambiar.'));
  book.plan.push(['invoices.update', i.id, patch]);
}

async function one(desk: Desk, book: Book, o: Operation, at: At): Promise<void> {
  const extra = (Object.keys(o) as (keyof Operation)[]).find((key) => key !== 'que' && o[key] !== undefined && !TAKES[o.que].includes(key));
  if (extra !== undefined) throw badInput(at(extra), phrase`En ${argument(o.que)} no va ${argument(extra)}.`);
  if (o.que === 'crear') return create(desk, book, o, at);
  const i = await invoiceOf(desk, o as Operation & { que: Exclude<What, 'crear'> }, at);
  if (book.taken.has(i.id)) throw badInput(at('factura'), own('Ese documento ya lo toca otra operación de esta llamada.'));
  book.taken.add(i.id);
  switch (o.que) {
    case 'cambiar':
      if (i.status !== 'draft') throw new ToolFault('no_se_puede', own('Eso ya se emitió y no se cambia: la persona lo anula y hace otro en su pantalla.'), { field: at('factura') });
      return change(desk, book, i, o, at);
    case 'desde_cotizacion': {
      if (i.kind !== 'quote' || i.status !== 'issued') throw new ToolFault('no_se_puede', own('Solo se factura una cotización emitida. Emitirla lo hace la persona.'), { field: at('factura') });
      const bill = i.invoices.find((x) => x.status !== 'voided');
      if (bill !== undefined) {
        throw new ToolFault('no_se_puede', phrase`Esa cotización ya tiene su factura${bill.status === 'draft' ? own(', en borrador') : own('')} (${desk.ref('factura', bill.id)}).`, { field: at('factura') });
      }
      book.plan.push(['invoices.fromQuote', i.id]);
      return;
    }
    case 'duplicar':
      book.plan.push(['invoices.duplicate', i.id, o.tipo === undefined ? {} : { kind: KIND[o.tipo] }]);
      return;
    case 'nota_de_credito': {
      if (i.kind !== 'invoice' || i.status !== 'issued') throw new ToolFault('no_se_puede', own('La nota de crédito sale de una factura emitida.'), { field: at('factura') });
      const open = i.creditNotes.find((x) => x.status === 'draft');
      if (open !== undefined) book.unsure.push(phrase`Esa factura ya tiene una nota de crédito en borrador (${desk.ref('factura', open.id)}): mira que no sea la misma.`);
      book.plan.push([
        'invoices.creditNote',
        i.id,
        {
          ...(o.lineas === undefined ? {} : { lines: await linesOf(desk, book, o.lineas, at, i.issueDate, i.contactId, asBefore(i.lines)) }),
          ...(o.nota === undefined ? {} : { notes: clean(o.nota) }),
        },
      ]);
    }
  }
}

export const facturar = defineWrite({
  name: 'facturar',
  title: 'Facturas en borrador',
  modules: ['invoices'],
  description:
    'Guardar en borrador una factura o una cotización, cambiar un borrador, facturar una cotización, duplicar o preparar una nota de crédito. Un borrador no se debe ni mueve dinero. Emitir, anular, cobrar y descartar lo hace la persona. Cómo van lo dice consultar_personas con tema facturas.',
  input: INPUT,
  risk: 'write',
  async plan(desk, input): Promise<Planned> {
    const items = input.operaciones;
    if (items.length === 0) throw badInput(own('operaciones'), own('Di al menos una.'));
    if (items.length > MAX_OPERATIONS) throw badInput(own('operaciones'), own('Demasiadas de una vez: repártelas en varias llamadas.'));
    const fields = await desk.fields();
    const plan: Step[] = [];
    const notes: Said[] = [own('Quedan en borrador: no se debe nada ni se mueve dinero hasta que la persona los emita.')];
    const unsure: Said[] = [];
    const book: Book = { plan, notes, unsure, taken: new Set(), people: new People(desk, fields, plan, notes, unsure) };
    for (const [i, o] of items.entries()) await one(desk, book, o, atItem('operaciones', items.length > 1, i));
    return { plan, notes, unsure };
  },
});
