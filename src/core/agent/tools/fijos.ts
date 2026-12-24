// Lo que se repite: crear un fijo o una suscripción, cambiarlo, registrar o saltar una fecha, pararlo, enlazar un pago que
// ya estaba anotado y lo propio de una suscripción. Qué fecha es sale de la regla y de lo ya resuelto; con más de una que
// podría ser, se pregunta.
import { addDays, diffDays } from '../../dates';
import { invalidRuleField, nextOccurrence, occurrencesBetween, occurrencesOf, type RuleOccurrence } from '../../schedule-rule';
import type { ScheduleDetail, ScheduleView, SchedulePatch } from '../../services/schedules';
import { openOccurrences, type OccurrenceRow } from '../../services/schedule-store';
import { normalizeSearch } from '../../text';
import type { Field, FieldValues, Id, IsoDate, ScheduleKind, ScheduleRule } from '../../types';
import { readDay } from '../filter';
import { fromRef, pick, roleField } from '../names';
import { argument, count, day, joined, own, phrase, quote, unquote, type Said } from '../out';
import type { Step } from '../plan';
import { RefBook } from '../refs';
import { flag, integer, listOf, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineWrite, ToolFault, type Desk, type Planned } from '../tool';
import { askAccount, atItem, categoriesFor, clean, CUSTOM_FIELDS, customValues, looksLike, openAccounts, People, pickAccount, readAmount, readDate, REPEAT } from './writing';

const MAX_OPERATIONS = 50;
/** «Registra el alquiler» sin nada atrasado es la fecha que viene solo si está así de cerca. */
const EARLY_DAYS = 7;
const SOME = 6;
const KINDS = { entrada: 'income', salida: 'expense', transferencia: 'transfer' } as const satisfies Record<string, ScheduleKind>;
const FREQ = { dia: 'day', semana: 'week', mes: 'month', año: 'year' } as const satisfies Record<string, ScheduleRule['freq']>;
const WEEKEND = { antes: 'before', despues: 'after' } as const satisfies Record<string, ScheduleRule['weekend']>;

const WHAT = [
  'crear', 'cambiar', 'registrar', 'saltar', 'volver_a_pedir', 'enlazar', 'pausar', 'reanudar', 'terminar', 'volver_a_poner',
  'cancelar_suscripcion', 'marcar_suscripcion', 'quitar_marca', 'prueba',
] as const;

const OPERATION = object(
  {
    que: oneOf(
      WHAT,
      'registrar: se pagó o cobró una fecha. saltar: esa fecha no va; volver_a_pedir lo deshace. enlazar: la fecha ya está anotada en un movimiento. marcar_suscripcion: un gasto fijo se ve como suscripción. prueba: cuándo acaba la gratis.',
    ),
    fijo: text('Cuál: nombre o referencia (fij_…). En crear no va.'),
    concepto: text('Nombre del fijo. En registrar, el del movimiento si es otro.'),
    tipo: oneOf(['entrada', 'salida', 'transferencia'], 'Entra, sale o pasa.'),
    monto: text('Como texto: "1250.00". En registrar, solo si fue otro o el del fijo es aproximado.'),
    aproximado: flag('true si el monto cambia cada vez.'),
    cuenta: text('Nombre o referencia.'),
    cuenta_destino: text('En transferencias.'),
    categoria: text('Categoría del libro.'),
    persona: text('A quién se paga o quién paga.'),
    crear_persona: flag('true si esa persona es nueva.'),
    campos: CUSTOM_FIELDS,
    deuda: text('Si cada pago abona una deuda: deu_… o nombre.'),
    cada: oneOf(['dia', 'semana', 'mes', 'año'], 'Cada cuánto se repite.'),
    cada_cuantos: integer('Cada 2 semanas: 2. Sin decirlo, 1.'),
    dias: listOf(integer('Número de día.'), 'Del mes (31: el último) o de la semana (1 lunes … 7 domingo).'),
    desde: text('AAAA-MM-DD de la primera vez.'),
    hasta: text('AAAA-MM-DD en que termina.'),
    veces: integer('Cuántas en total (cuotas).'),
    fin_de_semana: oneOf(['antes', 'despues'], 'Si cae sábado o domingo, cuándo va.'),
    se_anota_solo: flag('true solo si la persona pide que Cuadra lo anote sin preguntar.'),
    suscripcion: flag('En crear: es una suscripción.'),
    vence: text('AAAA-MM-DD de la fecha del fijo, si hay que decir cuál.'),
    fecha: text('Cuándo se pagó (registrar) o se canceló.'),
    movimiento: text('En enlazar: mov_….'),
    fin_de_prueba: text('AAAA-MM-DD, o "ninguna".'),
    nota: text('Nota que se guarda.'),
  },
  ['que'],
);
const INPUT = object({ operaciones: listOf(OPERATION, `Hasta ${String(MAX_OPERATIONS)} de una vez.`), repetir: REPEAT }, ['operaciones']);
type Operation = InputOf<typeof OPERATION>;
type What = Operation['que'];
type Arg = Exclude<keyof Operation, 'que'>;

const MONEY: readonly Arg[] = ['monto', 'cuenta', 'cuenta_destino', 'categoria', 'persona', 'crear_persona', 'campos', 'concepto', 'nota'];
const RULE: readonly Arg[] = ['aproximado', 'deuda', 'cada', 'cada_cuantos', 'dias', 'desde', 'hasta', 'veces', 'fin_de_semana', 'se_anota_solo'];
/** Lo que cada operación usa. Un dato de más no se ignora en silencio: se dice. */
const TAKES: Record<What, readonly Arg[]> = {
  crear: [...MONEY, ...RULE, 'tipo', 'suscripcion', 'fin_de_prueba'],
  cambiar: [...MONEY, ...RULE, 'fijo', 'tipo'],
  registrar: [...MONEY, 'fijo', 'vence', 'fecha'],
  saltar: ['fijo', 'vence'],
  volver_a_pedir: ['fijo', 'vence'],
  enlazar: ['fijo', 'vence', 'movimiento'],
  pausar: ['fijo'],
  reanudar: ['fijo'],
  terminar: ['fijo'],
  volver_a_poner: ['fijo'],
  cancelar_suscripcion: ['fijo', 'fecha'],
  marcar_suscripcion: ['fijo'],
  quitar_marca: ['fijo'],
  prueba: ['fijo', 'fin_de_prueba'],
};
const RULE_ARGS: Record<keyof ScheduleRule, string> = { freq: 'cada', every: 'cada_cuantos', days: 'dias', weekend: 'fin_de_semana', startDate: 'desde', endDate: 'hasta', maxTimes: 'veces' };

type Fijo = ScheduleView & { name: string };
interface Book {
  fields: Field[];
  fijos: Fijo[];
  plan: Step[];
  people: People;
  notes: Said[];
  unsure: Said[];
  /** Fechas que ya toma otra operación de esta misma llamada. */
  taken: Set<string>;
}

/** El nombre tal cual manda; entre dos iguales, el que puede hacer eso: «registra el alquiler» no es el que se terminó. */
function fijoOf(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Fijo {
  const said = o.fijo;
  if (said === undefined || clean(said) === '') throw badInput(at('fijo'), own('Di cuál fijo.'));
  const fits = (s: Fijo) => (o.que === 'volver_a_poner' ? s.status === 'ended' : o.que === 'reanudar' ? s.status === 'paused' : s.status !== 'ended');
  const wanted = normalizeSearch(unquote(said));
  const same = book.fijos.filter((s) => normalizeSearch(s.name) === wanted);
  const among = same.length > 0 ? same : book.fijos;
  const usable = among.filter(fits);
  if (!RefBook.looksLikeRef(unquote(said)) && usable.length > 0) {
    try {
      return pick(desk, 'fijo', at('fijo'), usable, said);
    } catch (error) {
      if (!(error instanceof ToolFault) || error.code !== 'no_existe') throw error;
    }
  }
  return pick(desk, 'fijo', at('fijo'), among, said);
}

interface Dates {
  detail: ScheduleDetail;
  /** Sin resolver hasta hoy. */
  open: RuleOccurrence[];
  /** La primera sin resolver que aún no llega. */
  next: RuleOccurrence | null;
}
async function datesOf(desk: Desk, book: Book, id: Id): Promise<Dates> {
  const detail = await desk.cuadra.schedules.get(id);
  const rows = new Map<IsoDate, OccurrenceRow>(detail.occurrences.map((o) => [o.dueDate, { status: o.status, transactionId: o.transactionId }]));
  const free = (o: RuleOccurrence) => !book.taken.has(`${id}/${o.dueDate}`);
  let next = detail.status === 'active' || detail.status === 'finished' ? nextOccurrence(detail.rule, addDays(desk.today, 1)) : null;
  while (next !== null && (rows.has(next.dueDate) || !free(next))) next = nextOccurrence(detail.rule, addDays(next.dueDate, 1), 'dueDate');
  return { detail, open: openOccurrences(detail, rows, desk.today).filter(free), next };
}

const onDate = (rule: ScheduleRule, date: IsoDate): RuleOccurrence | null =>
  occurrencesBetween(rule, date, date)[0] ?? occurrencesBetween(rule, addDays(date, -2), addDays(date, 2)).find((o) => o.dueDate === date) ?? null;
const listed = (dates: readonly RuleOccurrence[]): Said => joined(dates.slice(-SOME).map((d) => day(d.date)));

/** La fecha que se dijo, la única atrasada o la que viene. Si hay varias que podrían ser, se pregunta. */
function chooseDate(desk: Desk, o: Operation, { detail, open, next }: Dates, at: (field: string) => Said): RuleOccurrence {
  const name = quote(detail.description);
  if (o.vence !== undefined) {
    const found = onDate(detail.rule, readDay(at('vence'), o.vence));
    if (found !== null) return found;
    const hint = open.length > 0 ? phrase` Pendientes: ${listed(open)}.` : next !== null ? phrase` La siguiente es el ${day(next.date)}.` : own('');
    throw new ToolFault('no_existe', phrase`${name} no cae ese día.${hint}`, { field: at('vence') });
  }
  if (open.length === 1) return open[0]!;
  if (open.length > 1) {
    throw new ToolFault('ambiguo', phrase`${name} tiene ${count(open.length)} fechas pendientes: ${listed(open)}. Pregunta cuál y dila en vence (una operación por cada una).`, { field: at('vence') });
  }
  if (next === null) throw new ToolFault('no_se_puede', phrase`${name} no tiene ninguna fecha pendiente.`, { field: at('fijo') });
  if (o.que === 'registrar' && diffDays(desk.today, next.date) > EARLY_DAYS) {
    const last = detail.occurrences.find((x) => x.date <= desk.today);
    const before = last === undefined ? own('') : phrase` (la del ${day(last.date)} ya ${last.status === 'skipped' ? own('se saltó') : own('está anotada')})`;
    throw new ToolFault('ambiguo', phrase`${name} no tiene nada atrasado${before}. La siguiente es el ${day(next.date)}: si es esa, dila en vence.`, { field: at('vence') });
  }
  return next;
}

/** Categoría, persona y campos propios, como se guardan. */
function valuesOf(desk: Desk, book: Book, o: Operation, kind: ScheduleKind, at: (field: string) => Said): FieldValues {
  const values: FieldValues = customValues(desk, book.fields, at('campos'), o.campos ?? []);
  if (o.categoria !== undefined && clean(o.categoria) !== '') {
    const field = roleField(book.fields, 'category');
    if (kind === 'transfer') throw badInput(at('categoria'), own('Una transferencia no lleva categoría.'));
    const found = pick(desk, 'categoria', at('categoria'), categoriesFor(field, kind === 'income' ? 'in' : 'out'), o.categoria);
    values[field!.id] = { type: 'list', optionId: found.id };
  }
  if (o.persona !== undefined && clean(o.persona) !== '') {
    const person = book.people.find(at('persona'), o.persona, o.crear_persona);
    values[person.field] = { type: 'list', optionId: person.id as unknown as Id };
  }
  return values;
}

async function accountOf(desk: Desk, said: string | undefined, at: Said, question: Said): Promise<Id> {
  if (said !== undefined) return (await pickAccount(desk, at, said)).id;
  const open = await openAccounts(desk);
  return open.length === 1 ? open[0]!.id : askAccount(desk, at, question);
}

const debtOf = async (desk: Desk, said: string, at: Said): Promise<Id> => pick(desk, 'deuda', at, await desk.cuadra.debts.list(desk.ws), said).id;

/** Los trozos de la regla que se dijeron. */
function rulePatch(o: Operation, at: (field: string) => Said): Partial<ScheduleRule> {
  return {
    ...(o.cada === undefined ? {} : { freq: FREQ[o.cada] }),
    ...(o.cada_cuantos === undefined ? {} : { every: o.cada_cuantos }),
    ...(o.dias === undefined || o.dias.length === 0 ? {} : { days: [...o.dias] }),
    ...(o.fin_de_semana === undefined ? {} : { weekend: WEEKEND[o.fin_de_semana] }),
    ...(o.desde === undefined ? {} : { startDate: readDay(at('desde'), o.desde) }),
    ...(o.hasta === undefined ? {} : { endDate: readDay(at('hasta'), o.hasta) }),
    ...(o.veces === undefined ? {} : { maxTimes: o.veces }),
  };
}

async function create(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Promise<void> {
  const name = clean(o.concepto);
  if (name === '') throw badInput(at('concepto'), own('Falta el nombre del fijo.'));
  const subscription = o.suscripcion === true;
  if (subscription) desk.needs('subscriptions');
  if (subscription && o.tipo !== undefined && o.tipo !== 'salida') throw badInput(at('tipo'), own('Una suscripción es de salida.'));
  if (!subscription && o.fin_de_prueba !== undefined) throw badInput(at('fin_de_prueba'), own('Solo una suscripción tiene prueba: pon suscripcion: true.'));
  const kind: ScheduleKind | null = subscription ? 'expense' : o.tipo === undefined ? null : KINDS[o.tipo];
  if (kind === null) throw badInput(at('tipo'), phrase`¿${quote(name)} entra, sale o pasa entre cuentas propias? Pregúntaselo a la persona y pon tipo.`);
  if (o.monto === undefined) throw badInput(at('monto'), phrase`¿De cuánto es ${quote(name)}? Si cambia cada vez, pon uno de referencia y aproximado: true.`);
  const amountMinor = readAmount(desk, at('monto'), o.monto);
  if (o.cada === undefined) throw badInput(at('cada'), phrase`¿Cada cuánto se repite ${quote(name)}?`);
  const said = rulePatch(o, at);
  const every = said.every ?? 1;
  // Con los días de la semana o del mes dichos, la primera es la próxima que toque; si no, no se sabe.
  const startDate = said.startDate ?? (every === 1 && said.days !== undefined && (said.freq === 'week' || said.freq === 'month') ? desk.today : undefined);
  if (startDate === undefined) throw badInput(at('desde'), phrase`¿Cuándo es la primera vez de ${quote(name)}? Pregúntalo y pon desde.`);
  const rule: ScheduleRule = { freq: said.freq!, every, days: said.days ?? null, weekend: said.weekend ?? 'keep', startDate, endDate: said.endDate ?? null, maxTimes: said.maxTimes ?? null };
  const wrong = invalidRuleField(rule);
  if (wrong !== null) throw badInput(at(RULE_ARGS[wrong]), own('Así no se repite nunca, o el número no vale.'));
  const accountId = await accountOf(desk, o.cuenta, at('cuenta'), phrase`¿De qué cuenta ${kind === 'income' ? own('es el cobro de') : own('se paga')} ${quote(name)}?`);
  let toAccountId: Id | undefined;
  if (kind === 'transfer') toAccountId = o.cuenta_destino === undefined ? await askAccount(desk, at('cuenta_destino'), own('¿A qué cuenta llega?')) : (await pickAccount(desk, at('cuenta_destino'), o.cuenta_destino)).id;
  else if (o.cuenta_destino !== undefined) throw badInput(at('cuenta_destino'), own('cuenta_destino es solo de transferencias.'));
  const debtId = o.deuda === undefined ? undefined : await debtOf(desk, o.deuda, at('deuda'));
  const values = valuesOf(desk, book, o, kind, at);
  const common = {
    workspaceId: desk.ws,
    accountId,
    amountMinor,
    ...(o.aproximado === true ? { amountIsEstimate: true } : {}),
    description: name,
    ...(o.nota === undefined ? {} : { notes: clean(o.nota) }),
    values,
    rule,
    mode: o.se_anota_solo === true ? ('auto' as const) : ('confirm' as const),
  };

  const near = looksLike(name, book.fijos.filter((s) => s.status !== 'ended' && s.status !== 'finished'));
  if (near.length > 0) book.unsure.push(phrase`Ya hay un fijo ${joined(near.slice(0, 3).map((n) => phrase`${quote(n.name)} (${desk.ref('fijo', n.id)})`))}: mira que ${quote(name)} no sea el mismo.`);
  if (o.se_anota_solo === true && o.aproximado === true) book.notes.push(phrase`${quote(name)}: con el monto aproximado no se anota solo, pide confirmar.`);
  let past = 0;
  let first: IsoDate | null = null;
  for (const occurrence of occurrencesOf(rule)) {
    first ??= occurrence.date;
    if (occurrence.date >= desk.today || past > 1000) break;
    past += 1;
  }
  if (first !== null) book.notes.push(phrase`${quote(name)}: la primera vez es el ${day(first)}.`);
  if (past > 0) book.notes.push(phrase`${quote(name)}: quedan ${count(past)} fechas pasadas pendientes de registrar o saltar.`);

  if (subscription) {
    const trial = o.fin_de_prueba === undefined || clean(o.fin_de_prueba) === 'ninguna' ? {} : { trialEndsOn: readDay(at('fin_de_prueba'), o.fin_de_prueba) };
    book.plan.push(['subscriptions.create', { ...common, ...trial }]);
    return;
  }
  book.plan.push(['schedules.create', { ...common, kind, ...(toAccountId === undefined ? {} : { toAccountId }), ...(debtId === undefined ? {} : { debtId }) }]);
}

async function change(desk: Desk, book: Book, fijo: Fijo, o: Operation, at: (field: string) => Said): Promise<void> {
  const kind = o.tipo === undefined ? fijo.kind : KINDS[o.tipo];
  const values = valuesOf(desk, book, o, kind, at);
  const rule = rulePatch(o, at);
  const name = clean(o.concepto);
  const patch: SchedulePatch = {
    ...(o.tipo === undefined ? {} : { kind }),
    ...(name === '' ? {} : { description: name }),
    ...(o.monto === undefined ? {} : { amountMinor: readAmount(desk, at('monto'), o.monto) }),
    ...(o.aproximado === undefined ? {} : { amountIsEstimate: o.aproximado }),
    ...(o.cuenta === undefined ? {} : { accountId: (await pickAccount(desk, at('cuenta'), o.cuenta)).id }),
    ...(o.cuenta_destino === undefined ? {} : { toAccountId: (await pickAccount(desk, at('cuenta_destino'), o.cuenta_destino)).id }),
    ...(o.deuda === undefined ? {} : { debtId: await debtOf(desk, o.deuda, at('deuda')) }),
    ...(o.nota === undefined ? {} : { notes: clean(o.nota) }),
    ...(o.se_anota_solo === undefined ? {} : { mode: o.se_anota_solo ? ('auto' as const) : ('confirm' as const) }),
    ...(Object.keys(values).length === 0 ? {} : { values }),
    ...(Object.keys(rule).length === 0 ? {} : { rule }),
  };
  if (Object.keys(patch).length === 0) throw badInput(at('monto'), own('Di qué cambiar.'));
  book.plan.push(['schedules.update', fijo.id, patch]);
}

async function register(desk: Desk, book: Book, fijo: Fijo, o: Operation, at: (field: string) => Said): Promise<void> {
  const dates = await datesOf(desk, book, fijo.id);
  const due = chooseDate(desk, o, dates, at);
  const { detail } = dates;
  const name = quote(detail.description);
  book.taken.add(`${fijo.id}/${due.dueDate}`);
  if (o.monto === undefined && detail.amountIsEstimate) {
    throw badInput(at('monto'), phrase`El monto de ${name} cambia cada vez (suele ser ${desk.money(detail.amountMinor)}). Pregunta cuánto fue.`);
  }
  if (o.cuenta_destino !== undefined && detail.kind !== 'transfer') throw badInput(at('cuenta_destino'), own('cuenta_destino es solo de transferencias.'));
  const values = valuesOf(desk, book, o, detail.kind, at);
  const description = clean(o.concepto);
  // Sin decir cuándo: la fecha del fijo, menos una que aún no llega, que se pagó hoy.
  const date = o.fecha !== undefined ? readDate(desk, at('fecha'), o.fecha) : due.date > desk.today ? desk.today : undefined;
  if (o.fecha === undefined && due.date !== desk.today) {
    book.notes.push(
      due.date > desk.today
        ? phrase`${name}: es la fecha del ${day(due.date)}, anotada con fecha de hoy.`
        : phrase`${name}: anotado con la fecha del fijo, ${day(due.date)}. Si se movió otro día, dilo en fecha.`,
    );
  }
  const noted = (await desk.cuadra.schedules.noted(desk.ws)).find((n) => n.scheduleId === fijo.id && n.dueDate === due.dueDate);
  if (noted !== undefined) {
    const t = noted.transaction;
    book.unsure.push(phrase`${name}: ya hay un movimiento del ${day(t.date)} por ${desk.money(t.amountMinor)} (${desk.ref('movimiento', t.id)}) que parece ser este pago. Si es ese, usa enlazar en vez de registrar.`);
  }
  book.plan.push([
    'schedules.post',
    fijo.id,
    due.dueDate,
    {
      ...(o.monto === undefined ? {} : { amountMinor: readAmount(desk, at('monto'), o.monto) }),
      ...(date === undefined ? {} : { date }),
      ...(o.cuenta === undefined ? {} : { accountId: (await pickAccount(desk, at('cuenta'), o.cuenta)).id }),
      ...(o.cuenta_destino === undefined ? {} : { toAccountId: (await pickAccount(desk, at('cuenta_destino'), o.cuenta_destino)).id }),
      ...(description === '' ? {} : { description }),
      ...(o.nota === undefined ? {} : { notes: clean(o.nota) }),
      ...(Object.keys(values).length === 0 ? {} : { values }),
    },
  ]);
}

async function skip(desk: Desk, book: Book, fijo: Fijo, o: Operation, at: (field: string) => Said): Promise<void> {
  const dates = await datesOf(desk, book, fijo.id);
  if (o.que === 'saltar') {
    const due = chooseDate(desk, o, dates, at);
    book.taken.add(`${fijo.id}/${due.dueDate}`);
    if (o.vence === undefined && due.date > desk.today) book.notes.push(phrase`${quote(fijo.name)}: se salta la del ${day(due.date)}, que aún no llega.`);
    book.plan.push(['schedules.skip', fijo.id, due.dueDate]);
    return;
  }
  const skipped = dates.detail.occurrences.filter((x) => x.status === 'skipped');
  const wanted = o.vence === undefined ? null : readDay(at('vence'), o.vence);
  const found = skipped.filter((x) => wanted === null || x.dueDate === wanted || x.date === wanted);
  if (found.length === 0) throw new ToolFault('no_existe', phrase`${quote(fijo.name)} no tiene ${wanted === null ? own('ninguna fecha saltada') : own('saltada esa fecha')}.`, { field: at('vence') });
  if (found.length > 1) throw new ToolFault('ambiguo', phrase`${quote(fijo.name)} tiene varias saltadas: ${joined(found.slice(0, SOME).map((x) => day(x.date)))}. Di cuál en vence.`, { field: at('vence') });
  book.plan.push(['schedules.unskip', fijo.id, found[0]!.dueDate]);
}

async function link(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Promise<void> {
  if (o.movimiento === undefined) throw badInput(at('movimiento'), own('Di cuál movimiento ya anotado es (mov_…).'));
  const transactionId = fromRef(desk, 'movimiento', at('movimiento'), o.movimiento);
  const fijo = o.fijo === undefined ? null : fijoOf(desk, book, o, at);
  const wanted = o.vence === undefined ? null : readDay(at('vence'), o.vence);
  const found = (await desk.cuadra.schedules.linkCandidates(transactionId)).filter(
    ({ item }) => (fijo === null || item.scheduleId === fijo.id) && (wanted === null || item.dueDate === wanted || item.date === wanted) && !book.taken.has(`${item.scheduleId}/${item.dueDate}`),
  );
  if (found.length === 0) {
    throw new ToolFault('no_se_puede', own('Ese movimiento no cumple ninguna fecha pendiente así: tiene que ser de la misma cuenta y tipo, a 5 días o menos y por el mismo monto.'), { field: at('movimiento') });
  }
  if (found.length > 1 && !found[0]!.clear) {
    throw new ToolFault('ambiguo', phrase`Puede ser ${joined(found.slice(0, SOME).map(({ item }) => phrase`${quote(item.description)} del ${day(item.date)}`))}. Pregunta cuál y dilo en fijo y vence.`, { field: at('vence') });
  }
  const { item } = found[0]!;
  book.taken.add(`${item.scheduleId}/${item.dueDate}`);
  book.plan.push(['schedules.link', item.scheduleId, item.dueDate, transactionId]);
}

/** La suscripción que hay detrás de un fijo, si la hay. */
async function markedAs(desk: Desk, id: Id) {
  const { active, cancelled } = await desk.cuadra.subscriptions.overview(desk.ws);
  return [...active, ...cancelled].find((s) => s.scheduleId === id);
}

async function subscribed(desk: Desk, book: Book, fijo: Fijo, o: Operation, at: (field: string) => Said): Promise<void> {
  desk.needs('subscriptions');
  const marked = await markedAs(desk, fijo.id);
  if (o.que === 'marcar_suscripcion') {
    if (fijo.kind !== 'expense') throw badInput(at('fijo'), phrase`${quote(fijo.name)} no es de salida: no puede ser una suscripción.`);
    book.plan.push(['subscriptions.mark', fijo.id]);
    return;
  }
  if (marked === undefined) throw new ToolFault('no_se_puede', phrase`${quote(fijo.name)} no está como suscripción: márcalo antes con marcar_suscripcion, o usa terminar.`, { field: at('fijo') });
  if (o.que === 'quitar_marca') book.plan.push(['subscriptions.unmark', fijo.id]);
  else if (o.que === 'prueba') {
    if (o.fin_de_prueba === undefined) throw badInput(at('fin_de_prueba'), own('Di cuándo acaba la prueba, o "ninguna".'));
    book.plan.push(['subscriptions.setTrial', fijo.id, clean(o.fin_de_prueba) === 'ninguna' ? null : readDay(at('fin_de_prueba'), o.fin_de_prueba)]);
  } else {
    book.plan.push(['subscriptions.cancel', fijo.id, o.fecha === undefined ? {} : { on: readDay(at('fecha'), o.fecha) }]);
    book.notes.push(phrase`${quote(fijo.name)}: Cuadra no cancela nada con nadie; la baja en el servicio la da la persona.`);
  }
}

const PLAIN = { pausar: 'schedules.pause', reanudar: 'schedules.resume', terminar: 'schedules.end' } as const;

async function one(desk: Desk, book: Book, o: Operation, at: (field: string) => Said): Promise<void> {
  const extra = (Object.keys(o) as (keyof Operation)[]).find((key) => key !== 'que' && o[key] !== undefined && !TAKES[o.que].includes(key));
  if (extra !== undefined) throw badInput(at(extra), phrase`En ${argument(o.que)} no va ${argument(extra)}.`);
  if (o.que === 'crear') return create(desk, book, o, at);
  if (o.que === 'enlazar') return link(desk, book, o, at);
  const fijo = fijoOf(desk, book, o, at);
  switch (o.que) {
    case 'cambiar':
      return change(desk, book, fijo, o, at);
    case 'registrar':
      return register(desk, book, fijo, o, at);
    case 'saltar':
    case 'volver_a_pedir':
      return skip(desk, book, fijo, o, at);
    case 'pausar':
    case 'reanudar':
    case 'terminar':
      book.plan.push([PLAIN[o.que], fijo.id]);
      return;
    case 'volver_a_poner':
      // Una suscripción cancelada vuelve por su camino: el otro la dejaría en marcha y marcada como cancelada.
      book.plan.push([(await markedAs(desk, fijo.id)) === undefined ? 'schedules.reopen' : 'subscriptions.resume', fijo.id]);
      return;
    default:
      return subscribed(desk, book, fijo, o, at);
  }
}

export const fijos = defineWrite({
  name: 'fijos_y_suscripciones',
  title: 'Fijos y suscripciones',
  description:
    'Lo que se repite (alquiler, luz, sueldo, cuotas, suscripciones): crear, cambiar, registrar que se pagó o cobró, saltar, pausar, terminar o enlazar con un movimiento ya anotado. Qué hay y qué vence lo dice mirar_adelante. Un pago que no es de un fijo va en anotar_movimientos.',
  input: INPUT,
  risk: 'write',
  async plan(desk, input): Promise<Planned> {
    const items = input.operaciones;
    if (items.length === 0) throw badInput(own('operaciones'), own('Di al menos una.'));
    if (items.length > MAX_OPERATIONS) throw badInput(own('operaciones'), own('Demasiadas de una vez: repártelas en varias llamadas.'));
    const fields = await desk.fields();
    const fijos = (await desk.cuadra.schedules.list(desk.ws, { includeEnded: true })).map((s) => ({ ...s, name: s.description }));
    const plan: Step[] = [];
    const notes: Said[] = [];
    const unsure: Said[] = [];
    const book: Book = { fields, fijos, plan, notes, unsure, taken: new Set(), people: new People(desk, fields, plan, notes, unsure) };
    for (const [i, o] of items.entries()) await one(desk, book, o, atItem('operaciones', items.length > 1, i));
    return { plan, notes, unsure };
  },
});
