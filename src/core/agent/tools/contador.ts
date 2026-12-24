// Las preguntas sobre movimientos, entre quien lleva el negocio y su contador. Se busca por lo que dice la pregunta o
// por lo que pregunta; con dos que sirven no se elige. Lo cerrado no se toca sin reabrirlo.
import { MAX_ANSWER_LENGTH, MAX_QUESTION_LENGTH } from '../../review/parse';
import { questionState, type Question, type QuestionAnswer } from '../../services/questions';
import { normalizeSearch } from '../../text';
import type { TransactionRow } from '../../types';
import { pick, roleField } from '../names';
import { argument, count, joined, own, phrase, quote, type Said } from '../out';
import type { Step } from '../plan';
import { listOf, longText, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineWrite, ToolFault, type Desk, type Planned } from '../tool';
import { atItem, categoriesFor, clean, movement, pickFit, REPEAT } from './writing';

const MAX_OPERATIONS = 20;
const WHAT = ['preguntar', 'contestar', 'cerrar', 'reabrir'] as const;

const OPERATION = object(
  {
    que: oneOf(WHAT, 'cerrar: quien preguntó ya vio la respuesta. reabrir: volver sobre una cerrada.'),
    pregunta: longText('Cuál: su referencia (pre_…), lo que dice o el concepto preguntado. Sin ella, la única que sirva.', MAX_QUESTION_LENGTH),
    movimientos: listOf(text('Referencia del movimiento (mov_…).'), 'En preguntar: por cuáles.'),
    texto: longText('La pregunta nueva, o la respuesta tal como la dio la persona.', MAX_ANSWER_LENGTH),
    categoria: text('En contestar: si la respuesta dice de qué categoría fue, se le pone.'),
  },
  ['que'],
);
const INPUT = object({ operaciones: listOf(OPERATION, `Hasta ${String(MAX_OPERATIONS)} de una vez.`), repetir: REPEAT }, ['operaciones']);
type Operation = InputOf<typeof OPERATION>;
type What = Operation['que'];

const TAKES: Record<What, readonly (keyof Operation)[]> = {
  preguntar: ['movimientos', 'texto'],
  contestar: ['pregunta', 'texto', 'categoria'],
  cerrar: ['pregunta'],
  reabrir: ['pregunta'],
};
/** A cuál le toca cada operación, y cuál se toma si no se dice. */
const FITS: Record<Exclude<What, 'preguntar'>, { fits: (q: Question) => boolean; usual: (q: Question) => boolean; only: Said }> = {
  contestar: { fits: (q) => q.closedAt === null, usual: (q) => questionState(q) === 'open', only: own('la única abierta') },
  cerrar: { fits: (q) => q.closedAt === null, usual: (q) => questionState(q) === 'answered', only: own('la única contestada') },
  reabrir: { fits: (q) => q.closedAt !== null, usual: (q) => q.closedAt !== null, only: own('la única cerrada') },
};

interface Book {
  plan: Step[];
  notes: Said[];
  unsure: Said[];
  questions(): Promise<Question[]>;
}

async function questionOf(desk: Desk, book: Book, o: Operation & { que: Exclude<What, 'preguntar'> }, at: (field: string) => Said): Promise<Question> {
  const field = at('pregunta');
  const all = await book.questions();
  const { fits, usual, only } = FITS[o.que];
  let found: Question;
  if (clean(o.pregunta) === '') {
    const candidates = all.filter(usual);
    if (candidates.length !== 1) {
      const options = candidates.slice(0, 10).map((q) => phrase`${quote(q.text, 80)} (${desk.ref('pregunta', q.id)})`);
      throw new ToolFault('datos_invalidos', options.length === 0 ? own('Di cuál pregunta: salen en ver_pendientes, tema preguntas_del_contador.') : phrase`¿Cuál pregunta? Pregúntaselo a la persona: ${joined(options)}.`, { field, options });
    }
    found = candidates[0]!;
    book.notes.push(phrase`Es ${only}: ${quote(found.text)}.`);
  } else {
    const named = (name: (q: Question) => string) => all.map((q) => ({ id: q.id, name: name(q), q }));
    try {
      found = pickFit(desk, 'pregunta', field, named((q) => q.text), o.pregunta!, (x) => fits(x.q)).q;
    } catch (error) {
      if (!(error instanceof ToolFault) || error.code !== 'no_existe') throw error;
      // «La del hielo»: la pregunta no lo dice, pero lo que pregunta sí.
      const byConcept = named((q) => q.movements.map((m) => m.description).join(' ')).filter((x) => fits(x.q));
      try {
        found = pick(desk, 'pregunta', field, byConcept, o.pregunta!).q;
      } catch (second) {
        throw second instanceof ToolFault && second.code === 'no_existe' ? error : second;
      }
    }
  }
  if (!fits(found)) {
    throw new ToolFault('no_se_puede', o.que === 'reabrir' ? phrase`${quote(found.text)} no está cerrada.` : phrase`${quote(found.text)} ya está cerrada. Para volver sobre ella, primero reabrir.`, { field });
  }
  return found;
}

async function ask(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Promise<void> {
  const words = clean(o.texto);
  if (words === '') throw badInput(at('texto'), own('Falta la pregunta: di qué se quiere saber en texto.'));
  if (words.length > MAX_QUESTION_LENGTH) throw badInput(at('texto'), phrase`es demasiado largo: en una pregunta caben ${count(MAX_QUESTION_LENGTH)} letras`);
  if (o.movimientos === undefined || o.movimientos.length === 0) throw badInput(at('movimientos'), own('Di por cuáles movimientos se pregunta: sus referencias, de buscar_movimientos.'));
  const rows: TransactionRow[] = [];
  for (const said of o.movimientos) rows.push(await movement(desk, at('movimientos'), said));
  const ids = [...new Set(rows.map((m) => m.id))];
  const same = (await book.questions()).find((q) => q.closedAt === null && normalizeSearch(q.text) === normalizeSearch(words) && q.movements.some((m) => ids.includes(m.id)));
  if (same !== undefined) book.unsure.push(phrase`Ojo: ya hay una pregunta igual sin cerrar sobre eso (${desk.ref('pregunta', same.id)}).`);
  book.plan.push(['questions.ask', { workspaceId: desk.ws, transactionIds: ids, text: words }]);
}

/** La categoría de la respuesta, y de cuántos de los preguntados se quedará sin poner. */
async function categorized(desk: Desk, book: Book, q: Question, said: string, at: (field: string) => Said): Promise<{ fieldId: string; optionId: string }> {
  const field = roleField(await desk.fields(), 'category');
  const sides = new Set(q.movements.map((m) => m.direction));
  const side = sides.size === 1 ? q.movements[0]!.direction : null;
  const option = pick(desk, 'categoria', at('categoria'), categoriesFor(field, side), said);
  const applies = field!.options.find((x) => x.id === option.id)!.appliesTo;
  const closed = (await desk.cuadra.closings.current(desk.ws))?.throughDate ?? '';
  const left = q.movements.filter((m) => m.date <= closed || (applies !== 'both' && applies !== m.direction)).length;
  if (left > 0) {
    book.notes.push(phrase`La categoría no se le pone a ${count(left)} de los preguntados (mes cerrado, o es del otro lado): queda la respuesta.`);
  }
  return { fieldId: field!.id, optionId: option.id };
}

async function answer(desk: Desk, book: Book, o: Operation, q: Question, at: (field: string) => Said): Promise<void> {
  const words = clean(o.texto);
  const category = clean(o.categoria);
  if (words === '' && category === '') throw badInput(at('texto'), phrase`¿Qué se contesta a ${quote(q.text)}? Di texto, o categoria si es de qué fue.`);
  if (q.answer !== null) book.notes.push(phrase`Antes decía ${quote(q.answer, MAX_ANSWER_LENGTH)}.`);
  const reply: QuestionAnswer = category === '' ? { text: words } : { ...(await categorized(desk, book, q, category, at)), ...(words === '' ? {} : { text: words }) };
  book.plan.push(['questions.answer', q.id, reply]);
}

async function one(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Promise<void> {
  const extra = (Object.keys(o) as (keyof Operation)[]).find((key) => key !== 'que' && o[key] !== undefined && !TAKES[o.que].includes(key));
  if (extra !== undefined) throw badInput(at(extra), phrase`En ${argument(o.que)} no va ${argument(extra)}.`);
  if (o.que === 'preguntar') return ask(desk, book, o, at);
  const q = await questionOf(desk, book, { ...o, que: o.que }, at);
  if (o.que === 'contestar') return answer(desk, book, o, q, at);
  if (o.que === 'reabrir') {
    book.plan.push(['questions.reopen', q.id]);
    return;
  }
  if (q.answer === null) book.unsure.push(phrase`${quote(q.text)} se cierra sin que nadie la haya contestado.`);
  book.plan.push(['questions.close', [q.id]]);
}

export const responder_al_contador = defineWrite({
  name: 'responder_al_contador',
  title: 'Preguntas del contador',
  description:
    'Las preguntas sobre movimientos entre quien lleva el negocio y su contador: preguntar, contestar (y ponerles la categoría si la respuesta la dice), cerrar y reabrir. Las que hay salen en ver_pendientes, tema preguntas_del_contador. La respuesta es la de la persona: no la inventes. Contestar siempre queda en propuesta.',
  input: INPUT,
  risk: 'write',
  async plan(desk, input): Promise<Planned> {
    const items = input.operaciones;
    if (items.length === 0) throw badInput(own('operaciones'), own('Di al menos una.'));
    if (items.length > MAX_OPERATIONS) throw badInput(own('operaciones'), own('Demasiadas de una vez: repártelas en varias llamadas.'));
    let kept: Promise<Question[]> | undefined;
    const book: Book = { plan: [], notes: [], unsure: [], questions: () => (kept ??= desk.cuadra.questions.list(desk.ws, { state: 'all' })) };
    for (const [i, o] of items.entries()) await one(desk, book, o, atItem('operaciones', items.length > 1, i));
    return { plan: book.plan, notes: book.notes, unsure: book.unsure };
  },
});
