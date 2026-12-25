// Sanes: crearlos, poner la cuota, cobrar la mano, anotar quién pagó en el que se organiza, y cerrarlos. El trato (cuota,
// números y fechas) no se cambia. Quitar una cuota o una mano ya anotada es de la persona.
import { sanPot, sanShare, sanTurns, invalidSanField, type SanTerms } from '../../san';
import type { CreateSanInput, SanView } from '../../services/sans';
import type { Id } from '../../types';
import { readDay } from '../filter';
import { optionsOf, pick, roleField } from '../names';
import { argument, count, day, joined, own, phrase, quote, type Said } from '../out';
import type { Step } from '../plan';
import { flag, integer, listOf, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineWrite, ToolFault, type Desk, type Planned } from '../tool';
import { askAccount, atItem, clean, looksLike, openAccounts, pickAccount, pickFit, readAmount, readDate, REPEAT } from './writing';

const MAX_OPERATIONS = 50;
const FREQ = { dia: 'day', semana: 'week', mes: 'month' } as const;

const WHAT = ['crear', 'cambiar', 'participantes', 'marcar_pago', 'poner', 'cobrar', 'cerrar', 'reabrir'] as const;

const MEMBER = object({ numero: integer('Número del san.'), nombre: text('Quién lo tiene. Vacío lo quita.') }, ['numero', 'nombre']);
const OPERATION = object(
  {
    que: oneOf(WHAT, 'poner: pagué mi cuota. cobrar: me tocó la mano. marcar_pago: en el que yo organizo, quién puso. participantes: quién tiene cada número.'),
    san: text('Cuál: nombre o referencia (san_…). En crear no va.'),
    nombre: text('Nombre del san.'),
    cuota: text('Lo que pone cada número en cada ronda, como texto: "2000.00".'),
    numeros: integer('Cuántos números hay, que son las rondas.'),
    mis_numeros: listOf(integer('Número mío.'), 'Los míos, que dicen en qué ronda cobro.'),
    organizo: flag('true si la persona es quien lo lleva y cobra a los demás.'),
    cada: oneOf(['dia', 'semana', 'mes'], 'Cada cuánto hay ronda.'),
    cada_cuantos: integer('Cada 2 semanas: 2. Sin decirlo, 1.'),
    dias: listOf(integer('Número de día.'), 'Quincenal: mes con [15, 30]. De la semana: 1 lunes … 7 domingo.'),
    desde: text('AAAA-MM-DD de la primera ronda.'),
    rondas_pasadas: integer('Rondas que ya pasaron y se pusieron antes de llevarlo aquí.'),
    cuenta: text('De dónde sale la cuota o a dónde entra la mano: nombre o referencia.'),
    quien_lleva: text('Quién lo lleva, si no es la persona: nombre o referencia (per_…).'),
    participantes: listOf(MEMBER, 'Nombres por número.'),
    ronda: integer('En marcar_pago: qué ronda.'),
    numero: integer('En marcar_pago: qué número puso.'),
    pagado: flag('En marcar_pago: false quita la marca.'),
    monto: text('En poner y cobrar, lo que dijo la persona: si no es lo del san, se avisa.'),
    dar_por_perdido: flag('En cerrar: true solo si la persona dice que lo que falta no se va a cobrar o no se va a pagar.'),
    fecha: text('AAAA-MM-DD en que se puso, se cobró o pagó. Sin ella, hoy.'),
    nota: text('Nota del san.'),
  },
  ['que'],
);
const INPUT = object({ operaciones: listOf(OPERATION, `Hasta ${String(MAX_OPERATIONS)} de una vez.`), repetir: REPEAT }, ['operaciones']);
type Operation = InputOf<typeof OPERATION>;
type What = Operation['que'];
type Arg = Exclude<keyof Operation, 'que'>;
type At = (field: string) => Said;

/** Lo que cada operación usa. Un dato de más no se ignora en silencio: se dice. */
const TAKES: Record<What, readonly Arg[]> = {
  crear: ['nombre', 'cuota', 'numeros', 'mis_numeros', 'organizo', 'cada', 'cada_cuantos', 'dias', 'desde', 'rondas_pasadas', 'cuenta', 'quien_lleva', 'participantes', 'nota'],
  cambiar: ['san', 'nombre', 'cuenta', 'quien_lleva', 'nota'],
  participantes: ['san', 'participantes'],
  marcar_pago: ['san', 'ronda', 'numero', 'pagado', 'fecha'],
  poner: ['san', 'cuenta', 'fecha', 'monto'],
  cobrar: ['san', 'cuenta', 'fecha', 'monto'],
  cerrar: ['san', 'dar_por_perdido'],
  reabrir: ['san'],
};
/** Qué dato no cuadra, con el nombre que tiene aquí. */
const TERM_ARGS = { numbers: 'numeros', quotaMinor: 'cuota', mine: 'mis_numeros', priorRounds: 'rondas_pasadas', startDate: 'desde' } as const;

type San = SanView;
interface Book {
  plan: Step[];
  notes: Said[];
  unsure: Said[];
  sans(): Promise<San[]>;
}

async function sanOf(desk: Desk, book: Book, o: Operation, at: At): Promise<San> {
  if (o.san === undefined || clean(o.san) === '') throw badInput(at('san'), own('Di cuál san.'));
  return pickFit(desk, 'san', at('san'), await book.sans(), o.san, (s) => (s.closedAt !== null) === (o.que === 'reabrir'));
}

async function holderOf(desk: Desk, said: string, at: Said): Promise<Id> {
  return pick(desk, 'persona', at, optionsOf(roleField(await desk.fields(), 'contact')), said).id;
}

/** La cuenta de la que sale la cuota: la que se dijo, la única que hay o una pregunta. */
async function sourceOf(desk: Desk, said: string | undefined, at: Said, name: string): Promise<Id> {
  if (said !== undefined) return (await pickAccount(desk, at, said)).id;
  const open = (await openAccounts(desk)).filter((a) => a.type !== 'card');
  return open.length === 1 ? open[0]!.id : askAccount(desk, at, phrase`¿De qué cuenta sale la cuota de ${quote(name)}?`);
}

async function create(desk: Desk, book: Book, o: Operation, at: At): Promise<void> {
  const name = clean(o.nombre);
  if (name === '') throw badInput(at('nombre'), own('Falta el nombre del san.'));
  if (o.cuota === undefined) throw badInput(at('cuota'), phrase`¿De cuánto es la cuota de ${quote(name)}?`);
  if (o.numeros === undefined) throw badInput(at('numeros'), phrase`¿Cuántos números tiene ${quote(name)}?`);
  if (o.cada === undefined) throw badInput(at('cada'), phrase`¿Cada cuánto hay ronda en ${quote(name)}?`);
  if (o.desde === undefined) throw badInput(at('desde'), phrase`¿Cuándo es la primera ronda de ${quote(name)}?`);
  const mine = [...(o.mis_numeros ?? [])].sort((a, b) => a - b);
  const organizer = o.organizo === true;
  if (mine.length === 0 && !organizer) throw badInput(at('mis_numeros'), phrase`¿Qué número o números tiene la persona en ${quote(name)}? Si solo lo organiza, pon organizo: true.`);
  const terms: SanTerms = {
    quotaMinor: readAmount(desk, at('cuota'), o.cuota),
    numbers: o.numeros,
    mine,
    freq: FREQ[o.cada],
    every: o.cada_cuantos ?? 1,
    days: o.dias === undefined || o.dias.length === 0 ? null : [...o.dias],
    startDate: readDay(at('desde'), o.desde),
    priorRounds: o.rondas_pasadas ?? 0,
  };
  const wrong = invalidSanField(terms, { organizer });
  if (wrong !== null) throw badInput(at(TERM_ARGS[wrong]), own('Ese dato del san no vale: de 2 a 100 números, sin repetir los míos, y las rondas pasadas no pueden ser más que las que hay.'));
  const turns = sanTurns(terms);
  const gone = turns.filter((t) => t.date < desk.today).length;
  if (o.rondas_pasadas === undefined && gone > 0 && mine.length > 0) {
    throw badInput(at('rondas_pasadas'), phrase`${quote(name)} empezó el ${day(terms.startDate)} y ya pasaron ${count(gone)} rondas. Pregunta cuántas están puestas y dilo en rondas_pasadas (0 si ninguna).`);
  }
  const accountId = mine.length === 0 ? undefined : await sourceOf(desk, o.cuenta, at('cuenta'), name);
  if (mine.length === 0 && o.cuenta !== undefined) throw badInput(at('cuenta'), own('Sin número propio el san no mueve dinero: no lleva cuenta.'));
  const input: CreateSanInput = {
    workspaceId: desk.ws,
    name,
    quotaMinor: terms.quotaMinor,
    numbers: terms.numbers,
    mine,
    freq: terms.freq,
    every: terms.every,
    days: terms.days,
    startDate: terms.startDate,
    priorRounds: terms.priorRounds,
    organizer,
    ...(accountId === undefined ? {} : { accountId }),
    ...(o.quien_lleva === undefined ? {} : { holderId: await holderOf(desk, o.quien_lleva, at('quien_lleva')) }),
    ...(o.nota === undefined ? {} : { notes: clean(o.nota) }),
    ...(o.participantes === undefined ? {} : { members: o.participantes.map((m) => ({ number: m.numero, name: clean(m.nombre) })) }),
  };
  const near = looksLike(name, (await book.sans()).filter((s) => s.closedAt === null));
  if (near.length > 0) book.unsure.push(phrase`Ya hay un san ${joined(near.slice(0, 3).map((n) => phrase`${quote(n.name)} (${desk.ref('san', n.id)})`))}: mira que no sea el mismo.`);
  const mineDates = turns.filter((t) => t.mine);
  if (mine.length > 0) {
    book.notes.push(phrase`${quote(name)}: lleva su cuenta aparte, y lo puesto no cuenta como gasto ni la mano como ingreso.`);
    book.notes.push(phrase`${quote(name)}: cuota ${desk.money(sanShare(terms))}, mano ${desk.money(sanPot(terms))} el ${joined(mineDates.slice(0, 5).map((t) => day(t.date)))}.`);
  }
  if (terms.priorRounds > 0 && mine.length > 0) {
    const taken = mine.filter((n) => n <= terms.priorRounds);
    book.notes.push(
      taken.length === 0
        ? phrase`${quote(name)}: las ${count(terms.priorRounds)} rondas pasadas se dan por puestas.`
        : phrase`${quote(name)}: las ${count(terms.priorRounds)} rondas pasadas se dan por puestas, y la mano de ${joined(taken.map((n) => phrase`${count(n)}`))} por cobrada.`,
    );
  }
  book.plan.push(['sans.create', input]);
}

/** Poner la cuota o cobrar la mano: el san dice cuánto es; lo que dijo la persona solo se compara. */
async function move(desk: Desk, book: Book, san: San, o: Operation, at: At): Promise<void> {
  const put = o.que === 'poner';
  if (san.state === null) throw new ToolFault('no_se_puede', phrase`En ${quote(san.name)} no tienes número: solo lo organizas. Lo que ponen los demás va en marcar_pago.`, { field: at('san') });
  const left = put ? san.state.toPutMinor : san.state.toReceiveMinor;
  if (left === 0) throw new ToolFault('no_se_puede', phrase`En ${quote(san.name)} ya no queda nada por ${put ? own('poner') : own('cobrar')}.`, { field: at('san') });
  const amount = Math.min(left, put ? sanShare(san.terms) : sanPot(san.terms));
  if (o.monto !== undefined && readAmount(desk, at('monto'), o.monto) !== amount) {
    throw badInput(at('monto'), phrase`En ${quote(san.name)} ${put ? own('la cuota') : own('la mano')} es de ${desk.money(amount)}, no de ${desk.money(readAmount(desk, at('monto'), o.monto))}. Pregunta a la persona: el trato de un san no se cambia.`);
  }
  if (put) {
    const next = san.contribution?.next;
    if (next != null) book.notes.push(next.date > desk.today ? phrase`${quote(san.name)}: es la cuota del ${day(next.date)}, que aún no llega.` : phrase`${quote(san.name)}: es la cuota del ${day(next.date)}.`);
  } else {
    const turn = san.state.nextMine;
    if (turn !== null && turn.date > desk.today) book.unsure.push(phrase`${quote(san.name)}: tu mano es el ${day(turn.date)} y aún no llega. Mira que de verdad ya se cobró.`);
  }
  book.plan.push([
    put ? 'sans.put' : 'sans.receive',
    san.id,
    {
      ...(o.cuenta === undefined ? {} : { accountId: (await pickAccount(desk, at('cuenta'), o.cuenta)).id }),
      ...(o.fecha === undefined ? {} : { date: readDate(desk, at('fecha'), o.fecha) }),
    },
  ]);
}

function members(book: Book, san: San, o: Operation, at: At): void {
  if (o.participantes === undefined || o.participantes.length === 0) throw badInput(at('participantes'), own('Di el número y quién lo tiene.'));
  for (const m of o.participantes) {
    if (m.numero < 1 || m.numero > san.terms.numbers) throw badInput(at('participantes'), phrase`${quote(san.name)} tiene del 1 al ${count(san.terms.numbers)}.`);
    book.plan.push(['sans.setMember', san.id, { number: m.numero, name: clean(m.nombre) }]);
  }
}

function markPayment(desk: Desk, book: Book, san: San, o: Operation, at: At): void {
  if (!san.organizer) throw new ToolFault('no_se_puede', phrase`${quote(san.name)} no lo organizas tú: no se anota quién puso.`, { field: at('san') });
  const within = (field: 'ronda' | 'numero'): number => {
    const value = o[field];
    if (value === undefined || value < 1 || value > san.terms.numbers) throw badInput(at(field), phrase`Di ${argument(field)}: del 1 al ${count(san.terms.numbers)}.`);
    return value;
  };
  const round = within('ronda');
  const number = within('numero');
  if (san.terms.mine.includes(number)) throw new ToolFault('no_se_puede', phrase`El número ${count(number)} es tuyo: lo tuyo se anota con poner, que mueve el dinero.`, { field: at('numero') });
  const paid = o.pagado !== false;
  book.plan.push(['sans.setPaid', san.id, { round, number, paid, ...(paid && o.fecha !== undefined ? { on: readDate(desk, at('fecha'), o.fecha) } : {}) }]);
}

async function one(desk: Desk, book: Book, o: Operation, at: At): Promise<void> {
  const extra = (Object.keys(o) as (keyof Operation)[]).find((key) => key !== 'que' && o[key] !== undefined && !TAKES[o.que].includes(key));
  if (extra !== undefined) throw badInput(at(extra), phrase`En ${argument(o.que)} no va ${argument(extra)}.`);
  if (o.que === 'crear') return create(desk, book, o, at);
  const san = await sanOf(desk, book, o, at);
  switch (o.que) {
    case 'poner':
    case 'cobrar':
      return move(desk, book, san, o, at);
    case 'participantes':
      return members(book, san, o, at);
    case 'marcar_pago':
      return markPayment(desk, book, san, o, at);
    case 'reabrir':
      book.plan.push(['sans.reopen', san.id]);
      return;
    case 'cerrar': {
      const position = san.state === null ? 0 : san.state.owedMinor - san.state.owingMinor;
      if (position !== 0 && o.dar_por_perdido !== true) {
        throw new ToolFault('no_se_puede', phrase`En ${quote(san.name)} ${position > 0 ? own('te deben') : own('debes')} ${desk.money(Math.abs(position))}: sigue abierto. Si de verdad no se va a ${position > 0 ? own('cobrar') : own('pagar')}, pregúntalo y pon dar_por_perdido: true.`, { field: at('dar_por_perdido') });
      }
      book.plan.push(['sans.close', san.id, position === 0 ? {} : { writeOff: true }]);
      return;
    }
    case 'cambiar': {
      const name = clean(o.nombre);
      const patch = {
        ...(name === '' ? {} : { name }),
        ...(o.cuenta === undefined ? {} : { accountId: (await pickAccount(desk, at('cuenta'), o.cuenta)).id }),
        ...(o.quien_lleva === undefined ? {} : { holderId: await holderOf(desk, o.quien_lleva, at('quien_lleva')) }),
        ...(o.nota === undefined ? {} : { notes: clean(o.nota) }),
      };
      if (Object.keys(patch).length === 0) throw badInput(at('nombre'), own('Di qué cambiar. La cuota, los números y las fechas no se cambian: se cierra este y se empieza otro.'));
      book.plan.push(['sans.update', san.id, patch]);
    }
  }
}

export const sanes = defineWrite({
  name: 'sanes',
  title: 'Sanes',
  modules: ['san'],
  description:
    'Los sanes (ahorro en grupo): crearlos, poner la cuota, cobrar la mano, anotar quién puso en el que uno organiza, y cerrarlos. La cuota, los números y las fechas no se cambian. Cómo va cada uno lo dice consultar_personas con tema sanes.',
  input: INPUT,
  risk: 'write',
  async plan(desk, input): Promise<Planned> {
    const items = input.operaciones;
    if (items.length === 0) throw badInput(own('operaciones'), own('Di al menos una.'));
    if (items.length > MAX_OPERATIONS) throw badInput(own('operaciones'), own('Demasiadas de una vez: repártelas en varias llamadas.'));
    const plan: Step[] = [];
    const notes: Said[] = [];
    const unsure: Said[] = [];
    let kept: Promise<San[]> | undefined;
    const book: Book = { plan, notes, unsure, sans: () => (kept ??= desk.cuadra.sans.list(desk.ws, { includeClosed: true })) };
    for (const [i, o] of items.entries()) await one(desk, book, o, atItem('operaciones', items.length > 1, i));
    return { plan, notes, unsure };
  },
});
