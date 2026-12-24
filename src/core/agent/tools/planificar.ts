// Lo que se planea y no mueve dinero: el tope de una categoría, las metas y lo apartado en ellas, y el corte de una
// tarjeta. Pasar dinero a otra cuenta es una transferencia y va en `anotar_movimientos`.
import type { GoalView } from '../../services/goals';
import { readMonth } from '../filter';
import { pick, roleField } from '../names';
import { argument, own, period, phrase, quote, type Said } from '../out';
import type { Step } from '../plan';
import { flag, integer, listOf, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineWrite, type Desk, type Planned } from '../tool';
import { askAccount, atItem, categoriesFor, clean, openAccounts, pickAccount, pickFit, readAmount, readDate, REPEAT } from './writing';

const MAX_OPERATIONS = 50;

const WHAT = ['tope', 'quitar_tope', 'crear_meta', 'cambiar_meta', 'apartar', 'sacar', 'cerrar_meta', 'reabrir_meta', 'corte_tarjeta', 'quitar_corte'] as const;

const OPERATION = object(
  {
    que: oneOf(WHAT, 'tope: cuánto como mucho al mes en una categoría (en una de entrada, cuánto se quiere lograr). apartar y sacar: dinero de una meta, sin moverlo de su cuenta. corte_tarjeta: sus días de corte y de pago.'),
    categoria: text('En tope y quitar_tope.'),
    lado: oneOf(['gasto', 'ingreso'], 'Solo si la categoría vale para los dos.'),
    mes: text('AAAA-MM desde el que rige el tope. Sin él, este.'),
    solo_ese_mes: flag('true si el tope es solo para ese mes.'),
    meta: text('Cuál meta: nombre o referencia (met_…).'),
    nombre: text('El nombre de una meta nueva, o el nuevo de una que ya está.'),
    monto: text('Como texto: "1250.00". En crear_meta, lo que se aparta de entrada.'),
    objetivo: text('A cuánto quiere llegar la meta.'),
    para: text('AAAA-MM-DD para cuando quiere llegar.'),
    cuenta: text('Donde está el dinero de la meta, o la tarjeta: nombre o referencia.'),
    fecha: text('AAAA-MM-DD en que se apartó o se sacó. Sin ella, hoy.'),
    nota: text('Nota de lo apartado o sacado.'),
    dia_corte: integer('Día del mes en que corta la tarjeta.'),
    dia_limite: integer('Día del mes límite para pagarla.'),
  },
  ['que'],
);
const INPUT = object({ operaciones: listOf(OPERATION, `Hasta ${String(MAX_OPERATIONS)} de una vez.`), repetir: REPEAT }, ['operaciones']);
type Operation = InputOf<typeof OPERATION>;
type What = Operation['que'];
type Arg = Exclude<keyof Operation, 'que'>;

/** Lo que cada operación usa. Un dato de más no se ignora en silencio: se dice. */
const TAKES: Record<What, readonly Arg[]> = {
  tope: ['categoria', 'lado', 'monto', 'mes', 'solo_ese_mes'],
  quitar_tope: ['categoria', 'lado', 'mes', 'solo_ese_mes'],
  crear_meta: ['nombre', 'cuenta', 'objetivo', 'para', 'monto'],
  cambiar_meta: ['meta', 'nombre', 'cuenta', 'objetivo', 'para'],
  apartar: ['meta', 'monto', 'fecha', 'nota'],
  sacar: ['meta', 'monto', 'fecha', 'nota'],
  cerrar_meta: ['meta'],
  reabrir_meta: ['meta'],
  corte_tarjeta: ['cuenta', 'dia_corte', 'dia_limite'],
  quitar_corte: ['cuenta'],
};

type Goal = GoalView;
interface Book {
  plan: Step[];
  notes: Said[];
  goals(): Promise<Goal[]>;
}

async function goalOf(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Promise<Goal> {
  if (o.meta === undefined || clean(o.meta) === '') throw badInput(at('meta'), own('Di cuál meta.'));
  const closed = o.que === 'reabrir_meta';
  return pickFit(desk, 'meta', at('meta'), await book.goals(), o.meta, (g) => (g.closedAt !== null) === closed);
}

async function cap(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Promise<void> {
  desk.needs('budget');
  if (o.categoria === undefined || clean(o.categoria) === '') throw badInput(at('categoria'), own('Di en cuál categoría.'));
  const field = roleField(await desk.fields(), 'category');
  const direction = o.lado === undefined ? null : o.lado === 'ingreso' ? 'in' : 'out';
  const found = pick(desk, 'categoria', at('categoria'), categoriesFor(field, direction), o.categoria);
  let amountMinor = 0;
  if (o.que === 'tope') {
    if (o.monto === undefined) throw badInput(at('monto'), phrase`¿De cuánto es el tope de ${quote(found.name)}?`);
    amountMinor = readAmount(desk, at('monto'), o.monto);
  }
  const fromMonth = o.mes === undefined ? undefined : readMonth(at('mes'), o.mes);
  const once = o.solo_ese_mes === true;
  if (o.que === 'tope' && !once) book.notes.push(fromMonth === undefined ? phrase`${quote(found.name)}: rige desde este mes hasta que se cambie.` : phrase`${quote(found.name)}: rige desde ${period(fromMonth)} hasta que se cambie.`);
  book.plan.push([
    'budgets.setMany',
    desk.ws,
    { ...(fromMonth === undefined ? {} : { fromMonth }), ...(once ? { once: true } : {}), items: [{ optionId: found.id, ...(direction === null ? {} : { direction }), amountMinor }] },
  ]);
}

/** Lo que dice de una meta: su nombre, su cuenta, a cuánto y para cuándo. */
async function goalData(desk: Desk, o: Operation, at: (field: string) => Said) {
  const name = clean(o.nombre);
  return {
    ...(name === '' ? {} : { name }),
    ...(o.cuenta === undefined ? {} : { accountId: (await pickAccount(desk, at('cuenta'), o.cuenta)).id }),
    ...(o.objetivo === undefined ? {} : { targetMinor: readAmount(desk, at('objetivo'), o.objetivo) }),
    ...(o.para === undefined ? {} : { targetDate: readDate(desk, at('para'), o.para) }),
  };
}

async function newGoal(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Promise<void> {
  const { name, accountId, ...target } = await goalData(desk, o, at);
  if (name === undefined) throw badInput(at('nombre'), own('Falta el nombre de la meta.'));
  let holder = accountId;
  if (holder === undefined) {
    const open = (await openAccounts(desk)).filter((a) => a.type !== 'card');
    holder = open.length === 1 ? open[0]!.id : await askAccount(desk, at('cuenta'), phrase`¿En qué cuenta está el dinero de ${quote(name)}?`);
  }
  book.plan.push(['goals.create', { workspaceId: desk.ws, accountId: holder, name, ...target, ...(o.monto === undefined ? {} : { initialMinor: readAmount(desk, at('monto'), o.monto) }) }]);
}

async function card(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Promise<void> {
  if (o.cuenta === undefined) throw badInput(at('cuenta'), own('Di cuál tarjeta.'));
  const cards = (await desk.cuadra.cards.list(desk.ws)).map((c) => ({ id: c.accountId, name: c.name }));
  const found = pick(desk, 'cuenta', at('cuenta'), cards, o.cuenta);
  if (o.que === 'quitar_corte') {
    book.plan.push(['cards.setTerms', found.id, null]);
    return;
  }
  const dayOf = (field: 'dia_corte' | 'dia_limite'): number => {
    const value = o[field];
    if (value === undefined || value < 1 || value > 31) throw badInput(at(field), phrase`Di ${argument(field)} de ${quote(found.name)}: un número del 1 al 31.`);
    return value;
  };
  book.plan.push(['cards.setTerms', found.id, { closingDay: dayOf('dia_corte'), dueDay: dayOf('dia_limite') }]);
}

async function one(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Promise<void> {
  const extra = (Object.keys(o) as (keyof Operation)[]).find((key) => key !== 'que' && o[key] !== undefined && !TAKES[o.que].includes(key));
  if (extra !== undefined) throw badInput(at(extra), phrase`En ${argument(o.que)} no va ${argument(extra)}.`);
  if (o.que === 'tope' || o.que === 'quitar_tope') return cap(desk, book, o, at);
  if (o.que === 'corte_tarjeta' || o.que === 'quitar_corte') return card(desk, book, o, at);
  desk.needs('goals');
  if (o.que === 'crear_meta') return newGoal(desk, book, o, at);
  const goal = await goalOf(desk, book, o, at);
  switch (o.que) {
    case 'cambiar_meta': {
      const patch = await goalData(desk, o, at);
      if (Object.keys(patch).length === 0) throw badInput(at('objetivo'), own('Di qué cambiar.'));
      book.plan.push(['goals.update', goal.id, patch]);
      return;
    }
    case 'apartar':
    case 'sacar': {
      if (o.monto === undefined) throw badInput(at('monto'), phrase`¿Cuánto se ${o.que === 'apartar' ? own('aparta en') : own('saca de')} ${quote(goal.name)}?`);
      const move = {
        amountMinor: readAmount(desk, at('monto'), o.monto),
        ...(o.fecha === undefined ? {} : { date: readDate(desk, at('fecha'), o.fecha) }),
        ...(o.nota === undefined ? {} : { note: clean(o.nota) }),
      };
      book.plan.push([o.que === 'apartar' ? 'goals.put' : 'goals.take', goal.id, move]);
      return;
    }
    case 'cerrar_meta':
      book.plan.push(['goals.close', goal.id]);
      return;
    case 'reabrir_meta':
      book.plan.push(['goals.reopen', goal.id]);
  }
}

export const planificar = defineWrite({
  name: 'planificar',
  title: 'Planificar',
  description:
    'Poner o quitar el presupuesto de una categoría, crear metas y apartar o sacar dinero en ellas, cerrarlas, y anotar los días de corte y de pago de una tarjeta. Nada de esto mueve dinero: pasarlo a otra cuenta es una transferencia en anotar_movimientos. Cómo van lo dice mirar_adelante.',
  input: INPUT,
  risk: 'write',
  async plan(desk, input): Promise<Planned> {
    const items = input.operaciones;
    if (items.length === 0) throw badInput(own('operaciones'), own('Di al menos una.'));
    if (items.length > MAX_OPERATIONS) throw badInput(own('operaciones'), own('Demasiadas de una vez: repártelas en varias llamadas.'));
    const plan: Step[] = [];
    const notes: Said[] = [];
    let kept: Promise<Goal[]> | undefined;
    const book: Book = {
      plan,
      notes,
      goals: () => (kept ??= desk.cuadra.goals.overview(desk.ws).then((o) => [...o.open, ...o.closed])),
    };
    for (const [i, o] of items.entries()) await one(desk, book, o, atItem('operaciones', items.length > 1, i));
    return { plan, notes };
  },
});
