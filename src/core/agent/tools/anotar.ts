// Anotar entradas, salidas y transferencias. Lo que la persona no dijo lo pone la costumbre del libro, como en el
// formulario, y se dice; lo que ni así se sabe se pregunta o queda marcado.
import { autofill, taxHintOf, type FillContext, type FillResult } from '../../autofill';
import type { TaxInput } from '../../tax-math';
import type { Field, FieldValue, FieldValues, Id } from '../../types';
import { pick, roleField } from '../names';
import { argument, count, own, phrase, quote, type Said } from '../out';
import type { Step } from '../plan';
import { flag, listOf, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineWrite, type Desk, type Planned } from '../tool';
import { askAccount, atItem, categoriesFor, clean, CUSTOM_FIELDS, customValues, openAccounts, People, pickAccount, readAmount, readDate, REPEAT } from './writing';

const KINDS = { entrada: 'income', salida: 'expense', transferencia: 'transfer' } as const;
const MAX_ITEMS = 50;

const PART = object({ monto: text('Lo de esta parte, como texto.'), categoria: text('Su categoría: nombre o referencia.'), concepto: text('Qué es esta parte, si hace falta.') }, ['monto']);
const MOVEMENT = object(
  {
    tipo: oneOf(['entrada', 'salida', 'transferencia'], 'salida: se gastó o se pagó. entrada: se cobró o entró. transferencia: de una cuenta propia a otra. Si no se sabe, no lo pongas.'),
    monto: text('Como texto, con punto para los decimales: "1250.00".'),
    concepto: text('Qué fue, en pocas palabras, como lo dijo la persona.'),
    fecha: text('AAAA-MM-DD. Sin ella, hoy.'),
    cuenta: text('De qué cuenta salió o a cuál entró: nombre o referencia (cta_…). Sin ella se usa la de siempre para ese concepto.'),
    cuenta_destino: text('Solo en una transferencia: a qué cuenta llega.'),
    categoria: text('Nombre o referencia (cat_…). Sin ella se usa la de siempre.'),
    persona: text('A quién se le pagó o quién pagó: nombre o referencia (per_…).'),
    crear_persona: flag('true si esa persona es nueva y hay que crearla en el mismo paso.'),
    nota: text('Una nota, si la persona dio algún detalle más.'),
    partes: listOf(PART, 'Solo si una misma compra va a varias categorías: las partes suman el monto.'),
    campos: CUSTOM_FIELDS,
    sin_impuestos: flag('true si la persona dice que no lleva ITBIS.'),
  },
  ['monto', 'concepto'],
);
const INPUT = object({ movimientos: listOf(MOVEMENT, `Lo que hay que anotar, hasta ${String(MAX_ITEMS)} de una vez.`), repetir: REPEAT }, ['movimientos']);
type Movement = InputOf<typeof MOVEMENT>;

interface Book {
  fields: Field[];
  context: FillContext;
  plan: Step[];
  unsure: Said[];
  notes: Said[];
  people: People;
}

async function one(desk: Desk, book: Book, m: Movement, at: (field: string) => Said): Promise<void> {
  const { fields, context, plan, unsure, notes, people } = book;
  const amountMinor = readAmount(desk, at('monto'), m.monto);
  const date = readDate(desk, at('fecha'), m.fecha);
  const description = clean(m.concepto);
  const note = clean(m.nota);
  const custom = customValues(desk, fields, at('campos'), m.campos ?? []);
  const account = m.cuenta === undefined ? null : await pickAccount(desk, at('cuenta'), m.cuenta);
  const extra = note === '' ? {} : { notes: note };

  if (m.tipo === 'transferencia' || m.cuenta_destino !== undefined) {
    if (m.tipo !== undefined && m.tipo !== 'transferencia') throw badInput(at('cuenta_destino'), own('cuenta_destino es solo para una transferencia entre cuentas propias.'));
    if (account === null) return askAccount(desk, at('cuenta'), own('¿De qué cuenta sale?'));
    if (m.cuenta_destino === undefined) return askAccount(desk, at('cuenta_destino'), own('¿A qué cuenta llega?'));
    const to = await pickAccount(desk, at('cuenta_destino'), m.cuenta_destino);
    plan.push(['transactions.createTransfer', { fromAccountId: account.id, toAccountId: to.id, amountMinor, date, description, ...extra, values: custom }]);
    return;
  }

  const categoryField = roleField(fields, 'category');
  const contactField = roleField(fields, 'contact');
  const person = m.persona === undefined || clean(m.persona) === '' ? null : people.find(at('persona'), m.persona, m.crear_persona);
  const said: FieldValues = { ...custom };
  if (person?.known != null) said[contactField!.id] = { type: 'list', optionId: person.known };

  const draft = (kind: 'income' | 'expense' | null, values: FieldValues) =>
    autofill({ kind, accountId: account?.id ?? null, amountMinor, date, description: description === '' ? null : description, values }, context);
  const asked = m.tipo === undefined ? null : (KINDS[m.tipo] as 'income' | 'expense');
  const kind = asked ?? (draft(null, said).kind?.value as 'income' | 'expense' | undefined) ?? null;
  if (kind === null) throw badInput(at('tipo'), phrase`¿${quote(description)} entró o salió? Pregúntaselo a la persona y pon tipo.`);
  const direction = kind === 'income' ? 'in' : 'out';
  if (asked === null) notes.push(phrase`${quote(description)} se toma como ${kind === 'income' ? own('entrada') : own('salida')}, como otras veces.`);

  const categories = categoriesFor(categoryField, direction);
  const category = m.categoria === undefined || clean(m.categoria) === '' ? null : pick(desk, 'categoria', at('categoria'), categories, m.categoria);
  if (category !== null) said[categoryField!.id] = { type: 'list', optionId: category.id };
  const fill: FillResult = draft(kind, said);

  let accountId: Id | null = account?.id ?? null;
  if (accountId === null) {
    const open = await openAccounts(desk);
    const usual = fill.accountId === null ? undefined : open.find((a) => a.id === fill.accountId!.value);
    if (usual !== undefined) {
      accountId = usual.id;
      notes.push(phrase`${quote(description)}: con ${quote(usual.name)}, como otras veces.`);
    } else if (open.length === 1) accountId = open[0]!.id;
    else return askAccount(desk, at('cuenta'), phrase`¿Con qué cuenta se ${kind === 'income' ? own('cobró') : own('pagó')} ${quote(description)}?`);
  }

  // Lo que puso la costumbre, dicho por su nombre.
  const values: FieldValues = { ...said };
  if (person !== null && person.known === null) values[person.field] = { type: 'list', optionId: person.id as unknown as Id };
  for (const [fieldId, filled] of Object.entries(fill.values)) {
    if (filled.source === 'said' || values[fieldId] !== undefined) continue;
    // Si la persona es nueva, no se le pone la de otra vez.
    if (person !== null && fieldId === contactField?.id) continue;
    values[fieldId] = filled.value;
    const field = fields.find((f) => f.id === fieldId)!;
    const label = labelOf(field, filled.value);
    if (filled.confidence === 'low') unsure.push(phrase`${quote(description)}: ${quote(field.label)} ${label} es solo por parecido con otras veces.`);
    else notes.push(phrase`${quote(description)}: ${quote(field.label)} ${label}, como otras veces.`);
  }
  const parts = m.partes ?? [];
  const uncategorized = (v: FieldValues): boolean => categoryField !== undefined && categoryField.active && v[categoryField.id] === undefined;

  let taxes: TaxInput[] | undefined;
  const hint = desk.modules.has('taxes') && m.sin_impuestos !== true ? taxHintOf(fields, kind, date, values) : null;
  // Se pregunta solo por lo que se va a anotar: saber los impuestos de siempre de todo lee miles de movimientos.
  const proposed = hint === null ? [] : (await desk.cuadra.taxes.suggest(desk.ws, [hint]))[0]!;
  if (proposed.length > 0) {
    taxes = proposed;
    notes.push(phrase`${quote(description)}: con los impuestos de siempre.`);
  }
  const base = { accountId, kind, amountMinor, date, description, ...extra, ...(taxes === undefined ? {} : { taxes }) };

  if (parts.length === 0) {
    if (uncategorized(values)) unsure.push(phrase`${quote(description)} queda sin categoría.`);
    plan.push(['transactions.create', { ...base, values }]);
    return;
  }
  if (categoryField === undefined) throw badInput(at('partes'), own('Este libro no tiene categorías: anótalo en una sola.'));
  delete values[categoryField.id];
  const split = parts.map((part, i) => {
    const where = (field: string): Said => phrase`${at('partes')}[${count(i)}].${argument(field)}`;
    const picked = part.categoria === undefined || clean(part.categoria) === '' ? null : pick(desk, 'categoria', where('categoria'), categories, part.categoria);
    const name = clean(part.concepto);
    if (picked === null) unsure.push(phrase`${quote(description)}: una parte queda sin categoría.`);
    return {
      amountMinor: readAmount(desk, where('monto'), part.monto),
      ...(name === '' ? {} : { description: name }),
      values: picked === null ? {} : { [categoryField.id]: { type: 'list' as const, optionId: picked.id } },
    };
  });
  plan.push(['transactions.createSplit', { ...base, values, parts: split }]);
}

function labelOf(field: Field, value: FieldValue): Said {
  if (value.type === 'list') return quote(field.options.find((o) => o.id === value.optionId)?.label ?? '');
  if (value.type === 'bool') return value.value ? own('sí') : own('no');
  return quote(String(value.value));
}

export const anotar = defineWrite({
  name: 'anotar_movimientos',
  title: 'Anotar',
  description:
    'Anota dinero que entró, salió o pasó de una cuenta propia a otra: un gasto, una venta, un cobro, una compra repartida en categorías. Según el permiso, entra o queda en propuesta para que la persona lo acepte: la respuesta dice cuál de las dos, y si queda en propuesta NO está anotado. No sirve para corregir ni anular (corregir_movimientos) ni para lo que queda debiendo (deudas_y_cobros). No inventes categoría, cuenta ni fecha: si la persona no las dijo, no las pongas.',
  input: INPUT,
  risk: 'write',
  async plan(desk, input): Promise<Planned> {
    const items = input.movimientos;
    if (items.length === 0) throw badInput(own('movimientos'), own('Di al menos uno.'));
    if (items.length > MAX_ITEMS) throw badInput(own('movimientos'), own('Demasiados de una vez: repártelos en varias llamadas.'));
    const [fields, context] = await Promise.all([desk.fields(), desk.cuadra.transactions.fillContext(desk.ws, { taxes: false })]);
    const plan: Step[] = [];
    const unsure: Said[] = [];
    const notes: Said[] = [];
    const book: Book = { fields, context, plan, unsure, notes, people: new People(desk, fields, plan, notes, unsure) };
    for (const [i, m] of items.entries()) await one(desk, book, m, atItem('movimientos', items.length > 1, i));
    return { plan, unsure, notes };
  },
});
