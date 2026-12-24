// Lo que se debe y lo que deben: fiar, prestar, abonar, perdonar, saldar, poner vencimiento y quitar una línea mal puesta.
import type { DebtDetail, DebtStatus } from '../../services/debts';
import type { DebtSide, Field, Id } from '../../types';
import { fromRef, pick, roleField } from '../names';
import { joined, own, phrase, quote, type Said } from '../out';
import type { Step } from '../plan';
import { flag, listOf, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineWrite, ToolFault, type Desk, type Planned } from '../tool';
import { askAccount, atItem, categoriesFor, clean, openAccounts, People, pickAccount, readAmount, readDate, REPEAT, type PersonPick } from './writing';

const MAX_ITEMS = 50;
const SIDES = { me_deben: 'owed', debo: 'owe' } as const satisfies Record<string, DebtSide>;

const OPERATION = object(
  {
    que: oneOf(
      ['fiado', 'prestamo', 'abono', 'perdonar', 'saldar', 'vencimiento', 'quitar_linea'],
      'fiado: queda debiendo una venta o compra, sin mover dinero. prestamo: se presta o se recibe prestado, y el dinero se mueve. abono: se paga parte o todo de lo que se debe. perdonar: se deja de cobrar lo que falta. saldar: cerrar una que ya no debe nada. vencimiento: para cuándo es. quitar_linea: una línea puesta por error.',
    ),
    lado: oneOf(['me_deben', 'debo'], 'me_deben: nos deben a nosotros. debo: debemos nosotros. Hace falta en fiado y prestamo.'),
    persona: text('Con quién: nombre o referencia (per_…).'),
    deuda: text('Si hace falta decir cuál: su referencia (deu_…) o su nombre.'),
    monto: text('Como texto: "1250.00".'),
    cuenta: text('La cuenta de dinero que se mueve (abono y prestamo): nombre o referencia.'),
    fecha: text('AAAA-MM-DD. Sin ella, hoy.'),
    concepto: text('De qué es, si la persona lo dijo.'),
    categoria: text('En un fiado, de qué fue: una categoría del libro.'),
    vence: text('AAAA-MM-DD en que hay que pagarlo.'),
    crear_persona: flag('true si esa persona es nueva y hay que crearla en el mismo paso.'),
    movimiento: text('En quitar_linea, el movimiento de esa línea (mov_…), si tuvo dinero.'),
    anular_dinero: flag('En quitar_linea: true para anular también el movimiento de dinero, si no llegó a moverse.'),
  },
  ['que'],
);
const INPUT = object({ operaciones: listOf(OPERATION, `Hasta ${String(MAX_ITEMS)} de una vez.`), repetir: REPEAT }, ['operaciones']);
type Operation = InputOf<typeof OPERATION>;

interface Book {
  fields: Field[];
  plan: Step[];
  people: People;
  notes: Said[];
  unsure: Said[];
}

const line = (desk: Desk, d: DebtStatus): Said => phrase`${quote(d.name)} (${desk.ref('deuda', d.id)}, ${d.side === 'owed' ? own('nos debe') : own('debemos')} ${desk.money(d.balanceMinor)})`;

/** La deuda de la que se habla: la que se dice, o la única abierta de esa persona (de ese lado). */
async function debtOf(desk: Desk, o: Operation, person: PersonPick | null, at: (field: string) => Said): Promise<DebtStatus> {
  const open = await desk.cuadra.debts.list(desk.ws);
  if (o.deuda !== undefined) return pick(desk, 'deuda', at('deuda'), open, o.deuda);
  if (person === null) throw badInput(at('persona'), own('Di con quién es, o cuál deuda.'));
  const side = o.lado === undefined ? null : SIDES[o.lado];
  const mine = open.filter((d) => person.known !== null && d.contactId === person.known && (side === null || d.side === side));
  if (mine.length === 1) return mine[0]!;
  if (mine.length === 0) throw new ToolFault('no_existe', phrase`${quote(person.name)} no tiene ninguna deuda abierta${side === null ? own('') : side === 'owed' ? own(' de lo que nos debe') : own(' de lo que le debemos')}.`, { field: at('persona') });
  const options = mine.slice(0, 5).map((d) => line(desk, d));
  throw new ToolFault('ambiguo', phrase`${quote(person.name)} tiene más de una: ${joined(options)}. Pregunta cuál y dila en deuda, o pon lado.`, { field: at('deuda'), options });
}

/** De qué cuenta sale o a cuál entra: la que se diga, la del último pago de esa deuda, o la única. */
async function accountFor(desk: Desk, o: Operation, debt: DebtDetail | null, at: (field: string) => Said, notes: Said[]): Promise<Id> {
  if (o.cuenta !== undefined) return (await pickAccount(desk, at('cuenta'), o.cuenta)).id;
  const open = await openAccounts(desk);
  const paid = [...(debt?.entries ?? [])].reverse().find((e) => e.kind === 'payment' && !e.voided && e.transactionId !== null);
  if (paid !== undefined) {
    const { items } = await desk.cuadra.queries.listTransactions(desk.ws, { filter: { ids: [paid.transactionId!] }, limit: 1 });
    const usual = open.find((a) => a.id === items[0]?.accountId);
    if (usual !== undefined) {
      notes.push(phrase`Con ${quote(usual.name)}, como el abono anterior.`);
      return usual.id;
    }
  }
  if (open.length === 1) return open[0]!.id;
  return askAccount(desk, at('cuenta'), own('¿Con qué cuenta se paga o se cobra?'));
}

async function one(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Promise<void> {
  const { fields, plan, people, notes, unsure } = book;
  const description = clean(o.concepto);
  const note = description === '' ? {} : { note: description };
  const dueDate = o.vence === undefined ? undefined : readDate(desk, at('vence'), o.vence);
  const creating = o.que === 'fiado' || o.que === 'prestamo';
  const person = o.persona === undefined || clean(o.persona) === '' ? null : people.find(at('persona'), o.persona, creating ? o.crear_persona : false);
  const amount = (): number => {
    if (o.monto === undefined) throw badInput(at('monto'), own('Falta el monto.'));
    return readAmount(desk, at('monto'), o.monto);
  };

  if (creating) {
    const amountMinor = amount();
    const date = readDate(desk, at('fecha'), o.fecha);
    const category = o.categoria === undefined ? null : pick(desk, 'categoria', at('categoria'), categoriesFor(roleField(fields, 'category'), o.lado === 'me_deben' ? 'in' : 'out'), o.categoria);
    const money = async () => ({ accountId: await accountFor(desk, o, null, at, notes), amountMinor, date, ...(description === '' ? {} : { description }) });
    // Sobre una deuda que ya está (un préstamo sin persona, por ejemplo).
    if (o.deuda !== undefined) {
      const debt = await debtOf(desk, o, person, at);
      plan.push(['debts.addCharge', debt.id, o.que === 'prestamo' ? await money() : { amountMinor, date, ...note, ...(category === null ? {} : { categoryOptionId: category.id }) }]);
      if (dueDate !== undefined) plan.push(['debts.update', debt.id, { dueDate }]);
      return;
    }
    if (o.lado === undefined) throw badInput(at('lado'), own('Di lado: me_deben si nos quedan debiendo, debo si debemos nosotros.'));
    if (person === null) throw badInput(at('persona'), own('Di con quién es.'));
    const side = SIDES[o.lado];
    const movement = o.que === 'prestamo' ? await money() : { amountMinor, date, ...note, ...(category === null ? {} : { categoryOptionId: category.id }) };
    const contactId = person.id;
    const open = person.known === null ? undefined : (await desk.cuadra.debts.list(desk.ws)).find((d) => d.contactId === person.known && d.side === side);
    plan.push(['debts.chargeContact', { workspaceId: desk.ws, side, contactId, ...(dueDate === undefined || open !== undefined ? {} : { dueDate }), ...movement }]);
    // Con la libreta ya abierta, el vencimiento se cambia aparte.
    if (dueDate !== undefined && open !== undefined) plan.push(['debts.update', open.id, { dueDate }]);
    if (person.known === null) notes.push(phrase`${quote(person.name)} empieza ahora su cuenta.`);
    return;
  }

  const debt = await debtOf(desk, o, person, at);
  switch (o.que) {
    case 'abono': {
      const amountMinor = amount();
      const detail = await desk.cuadra.debts.get(debt.id);
      const accountId = await accountFor(desk, o, detail, at, notes);
      plan.push(['debts.addPayment', debt.id, { accountId, amountMinor, date: readDate(desk, at('fecha'), o.fecha), ...(description === '' ? {} : { description }) }]);
      return;
    }
    case 'perdonar':
    case 'saldar':
      if (o.monto !== undefined) throw badInput(at('monto'), own('Aquí no va monto. Si entró dinero, anota primero el abono.'));
      plan.push(['debts.settle', debt.id, o.que === 'perdonar' ? 'forgiven' : 'paid']);
      return;
    case 'vencimiento':
      if (dueDate === undefined) throw badInput(at('vence'), own('Falta vence.'));
      plan.push(['debts.update', debt.id, { dueDate }]);
      return;
    case 'quitar_linea': {
      const detail = await desk.cuadra.debts.get(debt.id);
      const txId = o.movimiento === undefined ? null : fromRef(desk, 'movimiento', at('movimiento'), o.movimiento);
      const minor = o.monto === undefined ? null : readAmount(desk, at('monto'), o.monto);
      const date = o.fecha === undefined ? null : readDate(desk, at('fecha'), o.fecha);
      if (txId === null && minor === null) throw badInput(at('monto'), own('Di cuál línea: su movimiento, o su monto y su fecha.'));
      const found = detail.entries.filter((e) => !e.voided && (txId === null || e.transactionId === txId) && (minor === null || e.amountMinor === minor) && (date === null || e.date === date));
      if (found.length === 0) throw new ToolFault('no_existe', own('No hay ninguna línea así en esa deuda.'), { field: at('monto') });
      if (found.length > 1) throw new ToolFault('ambiguo', own('Hay más de una línea así. Di también la fecha o su movimiento.'), { field: at('fecha') });
      const entry = found[0]!;
      plan.push(['debts.voidEntry', entry.id]);
      if (entry.transactionId !== null) {
        if (o.anular_dinero === true) plan.push(['transactions.void', entry.transactionId]);
        else unsure.push(own('El dinero de esa línea sigue anotado en el libro.'));
      }
      return;
    }
  }
}

export const deudas = defineWrite({
  name: 'deudas_y_cobros',
  title: 'Deudas y cobros',
  description:
    'Lo fiado y prestado: anotar que alguien queda debiendo (o que debemos), los abonos, perdonar o cerrar una deuda, ponerle vencimiento y quitar una línea puesta por error. Para saber quién debe cuánto usa consultar_personas. Un gasto o una venta de contado van en anotar_movimientos. La respuesta dice si quedó hecho o en propuesta.',
  input: INPUT,
  risk: 'write',
  async plan(desk, input): Promise<Planned> {
    const items = input.operaciones;
    if (items.length === 0) throw badInput(own('operaciones'), own('Di al menos una.'));
    if (items.length > MAX_ITEMS) throw badInput(own('operaciones'), own('Demasiadas de una vez: repártelas en varias llamadas.'));
    const fields = await desk.fields();
    const plan: Step[] = [];
    const notes: Said[] = [];
    const unsure: Said[] = [];
    const book: Book = { fields, plan, notes, unsure, people: new People(desk, fields, plan, notes, unsure) };
    for (const [i, o] of items.entries()) await one(desk, book, o, atItem('operaciones', items.length > 1, i));
    return { plan, notes, unsure };
  },
});

