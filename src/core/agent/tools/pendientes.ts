import { monthRange } from '../../dates';
import { MAX_ANSWER_LENGTH, MAX_QUESTION_LENGTH } from '../../review/parse';
import type { AttentionItem, AttentionKind, IsoDate, SignalRule } from '../../types';
import type { CloseStepKey } from '../../services/month-close';
import { attentionSide, waitingCount } from '../../services/attention';
import type { StatementView } from '../../services/reconciliation';
import { questionState } from '../../services/questions';
import { readMonth } from '../filter';
import { count, day, dayOr, moment, own, period, phrase, quote, quoteOr, rows, wordOf, type OutObject, type Said } from '../out';
import { object, oneOf, text } from '../schema';
import { badInput, defineTool, type Desk } from '../tool';
import { entityRef } from './movements';
import { FILING_NAMES } from './words';

const WHAT: Record<AttentionKind, string> = {
  schedule_due: 'un pago o cobro fijo que espera que la persona lo anote',
  schedule_held: 'un fijo que no se pudo anotar solo',
  debt_due: 'una deuda vencida o por vencer',
  card_due: 'el pago de una tarjeta',
  invoice_overdue: 'una factura vencida sin cobrar',
  account_negative: 'una cuenta con saldo negativo',
  integrity_failed: 'la verificación del libro encontró un problema',
  goal_over_balance: 'hay más dinero apartado en metas que saldo en la cuenta',
  batch_unbalanced: 'un grupo de movimientos que no suma lo que decía su total',
  duplicate: 'un movimiento que parece anotado dos veces',
  statement_open: 'una conciliación con el banco a medias',
  backup_overdue: 'hace tiempo que no se guarda un respaldo',
  account_unreconciled: 'una cuenta sin comprobar con el estado del banco',
  cash_uncounted: 'una caja sin contar',
  receipt_missing: 'gastos sin comprobante',
  movement_unclassified: 'movimientos sin categoría',
  signal: 'algo raro que conviene mirar',
  book_missing: 'no hay nada anotado ese mes',
  question_open: 'preguntas del contador sin contestar',
  proposal_waiting: 'cambios que propuso un asistente y esperan que la persona los acepte',
  filing_due: 'algo que declarar a impuestos',
  forecast_short: 'el dinero no alcanzará ese día',
  period_open: 'un mes terminado y sin cerrar',
};
const URGENCY: Record<AttentionItem['urgency'], string> = { now: 'ahora', soon: 'pronto', closing: 'al cerrar el mes' };
const SIGNALS: Record<SignalRule, string> = {
  backdated: 'se anotó mucho después de su fecha',
  lowered: 'se rebajó el monto después de anotarlo',
  late_void: 'se anuló días después',
  changed_after_count: 'se cambió algo anterior a un conteo de caja ya hecho',
  unusual_amount: 'el monto se sale mucho de lo habitual',
  duplicate: 'parece anotado dos veces',
  count_difference: 'un conteo de caja que no cuadró',
};
const STEPS: Record<CloseStepKey, string> = {
  papers: 'que haya movimientos anotados',
  banks: 'comprobar los bancos con su estado de cuenta',
  cash: 'contar la caja',
  categories: 'poner categoría a todo',
  receipts: 'poner los comprobantes que faltan',
  questions: 'contestar al contador',
  schedules: 'anotar los fijos que esperan',
  signals: 'mirar lo raro',
  taxes: 'declarar a impuestos',
};

function itemRow(desk: Desk, i: AttentionItem, statements: ReadonlyMap<string, StatementView>): OutObject {
  const f = i.facts;
  const side = attentionSide(i);
  const statement = i.ref?.type === 'statement' ? statements.get(i.ref.id) : undefined;
  const name = [f['name'], f['description'], f['label']].find((v): v is string => typeof v === 'string' && v !== '');
  const rule = i.kind === 'signal' && typeof f['rule'] === 'string' ? (f['rule'] as SignalRule) : null;
  // De una declaración sin el día confirmado se dice el mes, como en la pantalla.
  const vague = i.kind === 'filing_due' && f['confirmed'] === 0 && i.date !== null;
  return {
    que: rule !== null && i.count === 1 ? wordOf(SIGNALS, rule) : wordOf(WHAT, i.kind),
    nombre: quoteOr(name),
    ...(i.kind === 'filing_due' ? { declaracion: phrase`${wordOf(FILING_NAMES, String(f['obligation']) as keyof typeof FILING_NAMES)} de ${period(String(f['period']))}` } : {}),
    ...(i.kind === 'period_open' ? { mes: period(String(f['month'])) } : {}),
    ...(side === null ? {} : { sentido: side === 'in' ? own('es dinero por cobrar') : own('es dinero por pagar') }),
    ...(statement === undefined ? {} : {
      saldo_segun_el_banco: desk.money(statement.closingMinor),
      ya_conciliado: desk.money(statement.reconciledMinor),
      diferencia_por_cuadrar: desk.money(statement.differenceMinor),
      lineas_del_banco_sin_resolver: count(statement.pendingLines),
      estado_de_cuenta_hasta: day(statement.statement.throughDate),
    }),
    ...(i.count === 1 ? {} : { cuantos: count(i.count) }),
    monto: desk.moneyOr(i.amountMinor),
    ...(vague ? { vence_en: period(i.date!.slice(0, 7)), dia_sin_confirmar: true } : { fecha: dayOr(i.date) }),
    ...(!vague && i.date !== null && i.date < desk.today && i.urgency !== 'closing' ? { ya_paso: true } : {}),
    urgencia: wordOf(URGENCY, i.urgency),
    ref: entityRef(desk, i.ref),
    ...(i.snoozedUntil === undefined ? {} : { pospuesto_hasta: day(i.snoozedUntil) }),
  };
}

/** El fin del mes que se pide o, si ese mes no se puede mirar, por qué. */
async function asked(desk: Desk, mes: string): Promise<{ to: IsoDate } | { why: Said }> {
  const { to } = monthRange(readMonth(own('mes'), mes), await desk.rules());
  if (to > desk.today) return { why: phrase`Ese mes aún no termina: se podrá cerrar el ${day(to)}. Sin decir mes se mira el que toca cerrar.` };
  const closed = await desk.cuadra.closings.current(desk.ws);
  if (closed !== null && to <= closed.throughDate) return { why: phrase`Ese mes ya está cerrado: el libro está cerrado hasta el ${day(closed.throughDate)}.` };
  return { to };
}

async function closing(desk: Desk, mes: string | undefined): Promise<OutObject> {
  const { cuadra, ws } = desk;
  const picked = mes === undefined ? null : await asked(desk, mes);
  if (picked !== null && 'why' in picked) return { cierre: picked.why };
  const suggested = picked === null ? (await cuadra.closings.suggest(ws)).throughDate : picked.to;
  if (suggested === null) return { cierre: own('No hay ningún mes por cerrar.') };
  const review = await cuadra.monthClose.review(ws, suggested);
  return {
    cerraria_hasta: day(review.throughDate),
    pasos_sin_terminar: count(review.pending),
    pasos: rows(
      review.steps.map((s) => ({
        paso: wordOf(STEPS, s.key),
        hecho: s.done,
        ...(s.done ? {} : { faltan: count(s.count), monto: desk.moneyOr(s.amountMinor) }),
      })),
    ),
    nota: own('Cerrar el mes lo hace la persona en la app. Se puede cerrar aunque falten pasos.'),
  };
}

async function questions(desk: Desk): Promise<OutObject> {
  const list = await desk.cuadra.questions.list(desk.ws, { state: 'all' });
  const STATES = { open: 'sin contestar', answered: 'contestada', closed: 'cerrada' } as const;
  const waiting = list.filter((q) => questionState(q) !== 'closed');
  const accounts = new Map((await desk.accounts()).map((a) => [a.id, a.name]));
  return {
    sin_contestar: count(list.filter((q) => questionState(q) === 'open').length),
    cerradas: count(list.length - waiting.length),
    preguntas: rows(
      waiting.map((q) => ({
        ref: desk.ref('pregunta', q.id),
        pregunta: quote(q.text, MAX_QUESTION_LENGTH),
        hecha_el: moment(q.askedAt),
        estado: wordOf(STATES, questionState(q)),
        respuesta: quoteOr(q.answer, MAX_ANSWER_LENGTH),
        sobre: q.movements.slice(0, 5).map((m) => ({ ref: desk.ref('movimiento', m.id), fecha: day(m.date), monto: desk.money(m.amountMinor), concepto: quote(m.description), cuenta: quote(accounts.get(m.accountId) ?? '') })),
        ...(q.movements.length > 5 ? { y_mas_movimientos: count(q.movements.length - 5) } : {}),
      })),
    ),
  };
}

/** Los conteos de caja que se enseñan: los últimos, hayan cuadrado o no. */
const COUNTS = 12;

async function signals(desk: Desk): Promise<OutObject> {
  const [list, counts] = await Promise.all([desk.cuadra.signals.list(desk.ws), desk.cuadra.cash.list(desk.ws, { limit: COUNTS + 1 })]);
  const accounts = new Map((await desk.accounts()).map((a) => [a.id, a.name]));
  return {
    raro_sin_revisar: rows(
      list.map((s) => ({
        que: wordOf(SIGNALS, s.rule),
        importancia: s.weight === 'high' ? own('alta') : own('normal'),
        fecha: day(s.date),
        concepto: quoteOr(typeof s.facts['description'] === 'string' ? s.facts['description'] : null),
        monto: typeof s.facts['amountMinor'] === 'number' ? desk.money(s.facts['amountMinor']) : typeof s.facts['differenceMinor'] === 'number' ? desk.money(s.facts['differenceMinor']) : undefined,
        cuenta: s.accountId === null ? undefined : quote(accounts.get(s.accountId) ?? ''),
        movimiento: desk.refOr('movimiento', s.transactionId),
      })),
    ),
    // Un faltante pequeño no es «raro», pero «¿cuadró la caja?» se pregunta igual.
    ultimos_conteos_de_caja:
      counts.length === 0
        ? own('No hay ningún conteo de caja anotado.')
        : counts.slice(0, COUNTS).map((c) => ({
            fecha: day(c.date),
            caja: quote(accounts.get(c.accountId) ?? ''),
            segun_el_libro: desk.money(c.expectedMinor),
            contado: desk.money(c.countedMinor),
            diferencia: desk.money(c.differenceMinor),
            nota: quoteOr(c.note === '' ? null : c.note),
            movimiento_anotado: desk.refOr('movimiento', c.adjustmentTransactionId),
          })),
    ...(counts.length > COUNTS ? { hay_conteos_mas_viejos: phrase`Van solo los ${count(COUNTS)} últimos. De los anteriores, ver_historial con que_se_hizo "terminado" dice cuándo se hicieron.` } : {}),
    nota: own('Son avisos, no acusaciones: puede haber una explicación normal. En un conteo, diferencia positiva es que sobra y negativa que falta.'),
  };
}

const TOPICS = ['todo', 'cierre_del_mes', 'preguntas_del_contador', 'cosas_raras'] as const;
export const pendientes = defineTool({
  name: 'ver_pendientes',
  title: 'Pendientes y avisos',
  description:
    'Lo que alguien tiene que atender o revisar en este libro: cobros y pagos vencidos, fijos sin anotar, cuentas en negativo, posibles duplicados, preguntas del contador, declaraciones que vencen y qué falta para cerrar el mes. Es la misma lista de pendientes que ve la persona. Úsala para «qué tengo pendiente», «hay algo raro», «cuadró la caja», «qué me falta para cerrar mayo». Para la agenda completa de pagos y cobros futuros usa mirar_adelante; para todo lo que debe una persona, consultar_personas.',
  input: object({
    tema: oneOf(TOPICS, 'Por defecto, todo. cierre_del_mes: los pasos que faltan. preguntas_del_contador: lo que preguntó quien lleva la contabilidad, y lo contestado. cosas_raras: movimientos que conviene mirar y los últimos conteos de caja con su diferencia.'),
    mes: text('Con cierre_del_mes: el mes, AAAA-MM. Por defecto, el que toca cerrar.'),
  }),
  risk: 'read',
  async run(desk, input) {
    if (input.mes !== undefined && input.tema !== 'cierre_del_mes') throw badInput(own('mes'), own('mes solo va con el tema cierre_del_mes.'));
    if (input.tema === 'cierre_del_mes') return { value: await closing(desk, input.mes) };
    if (input.tema === 'preguntas_del_contador') return { value: await questions(desk) };
    if (input.tema === 'cosas_raras') return { value: await signals(desk) };
    const mine = desk.extra.connection;
    // De lo propuesto, una conexión solo oye hablar de lo suyo.
    const items = (await desk.cuadra.attention.list(desk.ws, { snoozed: true })).filter((i) => i.kind !== 'proposal_waiting' || mine === undefined || i.facts['connectionId'] === mine);
    const live = items.filter((i) => i.snoozedUntil === undefined);
    // Cuánto falta por cuadrar no viene en el aviso: se lee de la conciliación a medias.
    const open = await Promise.all(items.flatMap((i) => (i.kind === 'statement_open' && typeof i.facts['accountId'] === 'string' ? [desk.cuadra.reconciliation.current(i.facts['accountId'])] : [])));
    const statements = new Map(open.flatMap((s) => (s === null ? [] : [[s.statement.id, s] as const])));
    return {
      value: {
        por_atender_ahora: count(waitingCount(live)),
        pendientes: rows(live.map((i) => itemRow(desk, i, statements))),
        ...(live.length === items.length ? {} : { pospuestos: rows(items.filter((i) => i.snoozedUntil !== undefined).map((i) => itemRow(desk, i, statements))) }),
        ...(desk.archived ? { nota: own('Un libro archivado no tiene pendientes.') } : {}),
      },
    };
  },
});
