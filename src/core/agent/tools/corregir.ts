// Corregir, anular y recuperar movimientos que ya estaban. Se piden por su referencia, que sale de buscar_movimientos.
import { DomainError } from '../../errors';
import type { TxPatch } from '../../services/transactions';
import type { Field, FieldValue, Id, TransactionRow } from '../../types';
import { fromRef, pick, roleField } from '../names';
import { own, phrase, quote, type Said } from '../out';
import type { Step } from '../plan';
import { flag, listOf, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineWrite, type Desk, type Planned } from '../tool';
import { atItem, categoriesFor, clean, CUSTOM_FIELDS, customValues, People, pickAccount, readAmount, readDate, REPEAT } from './writing';

const MAX_ITEMS = 100;

const CHANGE = object(
  {
    movimiento: text('Referencia del movimiento (mov_…), de una respuesta de buscar_movimientos.'),
    anular: flag('true para anularlo: deja de contar y queda en el historial. Nada se borra.'),
    recuperar: flag('true para volver a contar uno anulado.'),
    motivo: text('Por qué se anula, si la persona lo dijo.'),
    tipo: oneOf(['entrada', 'salida'], 'Si estaba al revés.'),
    monto: text('El monto correcto, como texto: "1250.00".'),
    fecha: text('La fecha correcta, AAAA-MM-DD.'),
    concepto: text('El concepto correcto.'),
    nota: text('La nota que queda con él.'),
    categoria: text('La categoría correcta: nombre o referencia (cat_…).'),
    persona: text('La persona correcta: nombre o referencia (per_…).'),
    crear_persona: flag('true si esa persona es nueva y hay que crearla en el mismo paso.'),
    cuenta: text('La cuenta correcta: se traslada allí (queda anulado en la de antes y anotado en la nueva).'),
    campos: CUSTOM_FIELDS,
  },
  ['movimiento'],
);
const INPUT = object({ cambios: listOf(CHANGE, `Qué cambiar, hasta ${String(MAX_ITEMS)} movimientos de una vez.`), repetir: REPEAT }, ['cambios']);
type Change = InputOf<typeof CHANGE>;

/** El movimiento, leído por la lista del libro: uno de otro libro no aparece. */
async function movement(desk: Desk, at: Said, ref: string): Promise<TransactionRow> {
  const id = fromRef(desk, 'movimiento', at, ref);
  const { items } = await desk.cuadra.queries.listTransactions(desk.ws, { filter: { ids: [id], status: 'all' }, limit: 1 });
  if (items[0] === undefined) throw new DomainError('not_found', { id });
  return items[0];
}

const EDITS = ['tipo', 'monto', 'fecha', 'concepto', 'nota', 'categoria', 'persona', 'cuenta', 'campos'] as const;

async function one(desk: Desk, fields: Field[], plan: Step[], people: People, c: Change, at: (field: string) => Said): Promise<void> {
  const m = await movement(desk, at('movimiento'), c.movimiento);
  const edits = EDITS.filter((key) => c[key] !== undefined);
  const reason = clean(c.motivo);
  if (c.anular === true || c.recuperar === true) {
    if (edits.length > 0 || (c.anular === true && c.recuperar === true)) throw badInput(at('anular'), own('Anular o recuperar va sin más cambios. Si además hay que corregir algo, mándalo aparte.'));
    if (c.anular === true) plan.push(['transactions.void', m.id, ...(reason === '' ? [] : [reason])]);
    else plan.push(['transactions.restore', m.id]);
    return;
  }
  if (reason !== '' && m.status === 'voided' && edits.length === 0) {
    plan.push(['transactions.setVoidReason', m.id, reason]);
    return;
  }
  if (edits.length === 0) throw badInput(at('movimiento'), own('Di qué cambiar de este movimiento, o anular: true.'));

  const patch: TxPatch = {};
  const values: Record<Id, FieldValue> = { ...customValues(desk, fields, at('campos'), c.campos ?? []) };
  if (c.tipo !== undefined) patch.kind = c.tipo === 'entrada' ? 'income' : 'expense';
  if (c.monto !== undefined) patch.amountMinor = readAmount(desk, at('monto'), c.monto);
  if (c.fecha !== undefined) patch.date = readDate(desk, at('fecha'), c.fecha);
  if (c.concepto !== undefined) patch.description = clean(c.concepto);
  if (c.nota !== undefined) patch.notes = clean(c.nota);
  if (c.categoria !== undefined) {
    const field = roleField(fields, 'category');
    const direction = c.tipo !== undefined ? (c.tipo === 'entrada' ? 'in' : 'out') : m.kind === 'transfer' ? null : m.direction;
    const found = pick(desk, 'categoria', at('categoria'), categoriesFor(field, direction), c.categoria);
    values[field!.id] = { type: 'list', optionId: found.id };
  }
  if (c.persona !== undefined) {
    const person = people.find(at('persona'), c.persona, c.crear_persona);
    values[person.field] = { type: 'list', optionId: person.id as unknown as Id };
  }
  if (Object.keys(values).length > 0) patch.values = values;
  if (Object.keys(patch).length > 0) plan.push(['transactions.update', m.id, patch]);

  if (c.cuenta !== undefined) {
    const account = await pickAccount(desk, at('cuenta'), c.cuenta);
    if (account.id !== m.accountId) plan.push(['transactions.moveToAccount', m.id, account.id]);
    else if (edits.length === 1) throw badInput(at('cuenta'), phrase`Ya está en ${quote(account.name)}.`);
  }
}

export const corregir = defineWrite({
  name: 'corregir_movimientos',
  title: 'Corregir',
  description:
    'Corrige, anula o recupera movimientos que ya estaban anotados: el monto, la fecha, el concepto, la categoría, la persona o la cuenta. Cada uno por su referencia (mov_…): búscalo antes con buscar_movimientos y no adivines cuál es. Anular no borra. Casi siempre queda en propuesta para que la persona lo acepte: la respuesta dice si quedó hecho o no.',
  input: INPUT,
  risk: 'write',
  async plan(desk, input): Promise<Planned> {
    const items = input.cambios;
    if (items.length === 0) throw badInput(own('cambios'), own('Di al menos uno.'));
    if (items.length > MAX_ITEMS) throw badInput(own('cambios'), own('Demasiados de una vez: repártelos en varias llamadas.'));
    const fields = await desk.fields();
    const plan: Step[] = [];
    const unsure: Said[] = [];
    const notes: Said[] = [];
    const people = new People(desk, fields, plan, notes, unsure);
    for (const [i, c] of items.entries()) await one(desk, fields, plan, people, c, atItem('cambios', items.length > 1, i));
    return { plan, unsure, notes };
  },
});
