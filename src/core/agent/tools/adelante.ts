import { addDays } from '../../dates';
import { isSpendable, leavesSpendable } from '../../payday';
import type { AgendaItem, ScheduleKind, ScheduleRule } from '../../types';
import type { ScheduleView, ScheduleAgendaItem } from '../../services/schedules';
import type { SubscriptionStatus } from '../../services/subscriptions';
import type { BudgetSide, BudgetState } from '../../services/budgets';
import type { GoalState } from '../../services/goals';
import { clamp, readMonth } from '../filter';
import { pick } from '../names';
import { count, day, dayOr, joined, own, period, phrase, quote, quoteOr, rows, wordOf, type OutObject, type Said } from '../out';
import { integer, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineTool, type Desk } from '../tool';

const TOPICS = ['proximos', 'fijos', 'saldo_previsto', 'hasta_el_cobro', 'presupuesto', 'metas', 'suscripciones'] as const;
const KIND: Record<ScheduleKind, string> = { income: 'entra', expense: 'sale', transfer: 'pasa entre cuentas propias' };
const SOURCE: Record<AgendaItem['source'], string> = {
  schedule: 'fijo que se repite',
  debt: 'deuda',
  invoice: 'factura por cobrar',
  transaction: 'ya anotado con fecha futura',
  card: 'pago de la tarjeta',
  bonus: 'doble sueldo que se espera',
};
const STATE: Record<AgendaItem['state'], string> = { overdue: 'atrasado', today: 'hoy', upcoming: 'por venir' };

async function accountNames(desk: Desk): Promise<(id: string | null) => Said | undefined> {
  const names = new Map((await desk.accounts()).map((a) => [a.id, a.name]));
  return (id) => (id === null ? undefined : quote(names.get(id) ?? ''));
}
function agendaRow(desk: Desk, it: ScheduleAgendaItem, nameOf: (id: string | null) => Said | undefined): OutObject {
  return {
    fecha: day(it.date),
    que: quote(it.description),
    tipo: wordOf(KIND, it.kind),
    monto: desk.money(it.amountMinor),
    ...(it.amountIsEstimate ? { monto_aproximado: true } : {}),
    estado: wordOf(STATE, it.state),
    origen: wordOf(SOURCE, it.source),
    cuenta: nameOf(it.accountId),
    hacia: nameOf(it.toAccountId),
    ref:
      it.invoice !== undefined ? desk.ref('factura', it.invoice.id)
      : it.debtId !== null && it.source === 'debt' ? desk.ref('deuda', it.debtId)
      : it.scheduleId !== null ? desk.ref('fijo', it.scheduleId)
      : it.transactionId !== null ? desk.ref('movimiento', it.transactionId)
      : undefined,
  };
}

const UNIT: Record<ScheduleRule['freq'], readonly [one: string, many: string]> = { day: ['día', 'días'], week: ['semana', 'semanas'], month: ['mes', 'meses'], year: ['año', 'años'] };
const WEEKDAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
function everyText(rule: ScheduleRule): Said {
  const unit = wordOf({ one: UNIT[rule.freq][0], many: UNIT[rule.freq][1] }, rule.every === 1 ? 'one' : 'many');
  const base = rule.every === 1 ? phrase`cada ${unit}` : phrase`cada ${count(rule.every)} ${unit}`;
  if (rule.days === null || rule.days.length === 0) return base;
  if (rule.freq === 'week') return phrase`${base}, ${joined(rule.days.map((d) => wordOf(WEEKDAYS as unknown as Record<string, string>, String(d - 1))), ' y ')}`;
  return phrase`${base}, el día ${joined(rule.days.map((d) => (d === 31 ? own('último') : phrase`${count(d)}`)), ' y ')}`;
}
const STATUS: Record<ScheduleView['status'], string> = { active: 'en marcha', paused: 'en pausa', ended: 'terminado', finished: 'completado' };

/** Los tramos que mira la proyección. */
const horizonOf = (days: number): 30 | 60 | 90 => (days <= 30 ? 30 : days <= 60 ? 60 : 90);

/** La agenda no lleva impuestos: quien pregunta qué le toca pagar tiene que saberlo. */
const noTaxes = (desk: Desk): OutObject =>
  desk.modules.has('taxes') ? { sin_impuestos: own('Aquí no van el ITBIS, las retenciones ni la TSS, salvo que estén anotados como fijos. Cuándo vencen está en consultar_impuestos.') } : {};

/**
 * Lo que sale es lo que deja el efectivo y el banco, con la misma regla que «Hasta que cobres»: una sola cuenta de «lo que
 * hay que pagar». Los gastos que van a la tarjeta o salen de ahorros se dan aparte, para no contarlos dos veces.
 */
async function upcoming(desk: Desk, days: number): Promise<OutObject> {
  // La lista de Por venir sale de la proyección y no de la agenda: así no cuenta lo que está en pausa.
  const [view, nameOf, accounts] = await Promise.all([desk.cuadra.forecast.get(desk.ws, { days: horizonOf(days) }), accountNames(desk), desk.accounts()]);
  const to = addDays(desk.today, days);
  const items = view.items.filter((i) => i.date <= to);
  const pool = new Set(accounts.filter((a) => a.archivedAt === null && a.heldFor === undefined && isSpendable(a)).map((a) => a.id));
  const total = (list: readonly ScheduleAgendaItem[]) => desk.money(list.reduce((n, i) => n + i.amountMinor, 0));
  const aside = items.filter((i) => i.kind === 'expense' && !leavesSpendable(i, pool));
  return {
    desde: day(desk.today),
    hasta: day(to),
    entrara: total(items.filter((i) => i.kind === 'income')),
    saldra: total(items.filter((i) => leavesSpendable(i, pool))),
    ...(aside.length === 0 ? {} : { ademas_se_carga_a_tarjeta_o_sale_de_ahorros: total(aside) }),
    ...(items.some((i) => i.amountIsEstimate) ? { algun_monto_es_aproximado: true } : {}),
    lista: rows(items.map((i) => ({ ...agendaRow(desk, i, nameOf), ...(i.kind === 'transfer' && leavesSpendable(i, pool) ? { cuenta_en_saldra: true } : {}) }))),
    ...noTaxes(desk),
    nota: own('Lo atrasado va primero y está incluido en las sumas. saldra es lo que deja el efectivo y las cuentas de banco, como en «Hasta que cobres»: entra el pago de la tarjeta y lo que pasa a ahorros o a un san, y no lo que se carga a la tarjeta.'),
  };
}

async function repeating(desk: Desk, cual: string | undefined): Promise<OutObject> {
  const { cuadra, ws } = desk;
  const [list, monthly, nameOf] = await Promise.all([cuadra.schedules.list(ws, { includeEnded: true }), cuadra.forecast.monthly(ws), accountNames(desk)]);
  const row = (s: ScheduleView): OutObject => ({
    ref: desk.ref('fijo', s.id),
    que: quote(s.description),
    tipo: wordOf(KIND, s.kind),
    monto: desk.money(s.amountMinor),
    ...(s.amountIsEstimate ? { monto_aproximado: true } : {}),
    cada_cuanto: everyText(s.rule),
    cuenta: nameOf(s.accountId),
    hacia: nameOf(s.toAccountId),
    estado: wordOf(STATUS, s.status),
    proxima_fecha: dayOr(s.next?.date),
    ...(s.overdueCount === 0 ? {} : { fechas_atrasadas: count(s.overdueCount) }),
    al_mes: desk.money(s.monthlyMinor),
    ...(s.mode === 'auto' ? { se_anota_solo: true } : {}),
  });
  if (cual !== undefined) {
    const picked = pick(desk, 'fijo', own('cual'), list.map((s) => ({ id: s.id, name: s.description })), cual);
    const s = await cuadra.schedules.get(picked.id);
    return {
      fijo: { ...row(s), nota: quoteOr(s.notes), empezo: day(s.rule.startDate), termina: dayOr(s.rule.endDate) },
      veces_anteriores: rows(
        s.occurrences.map((o) => ({
          fecha: day(o.date),
          que_paso: o.status === 'skipped' ? own('se saltó') : o.voided ? own('se anotó y luego se anuló') : own('se anotó'),
          monto: desk.moneyOr(o.amountMinor),
          movimiento: desk.refOr('movimiento', o.transactionId),
        })),
      ),
    };
  }
  return {
    al_mes: { entra: desk.money(monthly.inMinor), sale: desk.money(monthly.outMinor), queda: desk.money(monthly.netMinor), ...(monthly.approximate ? { aproximado: true } : {}) },
    fijos: rows(list.filter((s) => s.status === 'active' || s.status === 'paused').map(row)),
    terminados: count(list.filter((s) => s.status === 'ended' || s.status === 'finished').length),
  };
}

async function forecast(desk: Desk, days: number): Promise<OutObject> {
  const [f, nameOf] = await Promise.all([desk.cuadra.forecast.get(desk.ws, { days: horizonOf(days) }), accountNames(desk)]);
  return {
    desde: day(f.from),
    hasta: day(f.to),
    saldo_hoy: desk.money(f.startMinor),
    saldo_al_final: desk.money(f.endMinor),
    dia_mas_bajo: { fecha: day(f.lowest.date), saldo: desk.money(f.lowest.balanceMinor) },
    alcanza: f.firstNegative === null,
    ...(f.firstNegative === null ? {} : { primer_dia_en_negativo: day(f.firstNegative) }),
    ...(f.reservedMinor === 0 ? {} : { apartado_en_metas: desk.money(f.reservedMinor) }),
    ...(f.firstBelowReserved === null ? {} : { primer_dia_en_que_toca_lo_apartado: day(f.firstBelowReserved), habria_que_sacar_de_lo_apartado: desk.money(f.reservedShortfallMinor) }),
    ...(f.approximate ? { aproximado: true } : {}),
    lo_que_se_cuenta: rows(f.items.map((i) => agendaRow(desk, i, nameOf))),
    ...noTaxes(desk),
    nota: own('Sale de lo ya anotado, los fijos, las deudas con fecha y las tarjetas. No adivina gastos nuevos.'),
  };
}

async function payday(desk: Desk): Promise<OutObject> {
  const [p, nameOf] = await Promise.all([desk.cuadra.payday.get(desk.ws), accountNames(desk)]);
  // No es el total de contexto_del_libro, y hay que decirlo: si no, parecen dos saldos distintos.
  const pool = own('disponible_hoy es lo que se puede usar del efectivo y las cuentas de banco: no cuenta ahorros, tarjetas, dinero de un san ni lo apartado en metas.');
  if (p.next === null) {
    return { proximo_cobro: own('No hay ningún ingreso fijo anotado, así que no se sabe cuándo es el próximo cobro.'), disponible_hoy: desk.money(p.availableMinor), ingresos_atrasados: rows(p.waiting.map((i) => agendaRow(desk, i, nameOf))), nota: pool };
  }
  return {
    proximo_cobro: agendaRow(desk, p.next, nameOf),
    dias_que_faltan: p.days === null ? undefined : count(p.days),
    disponible_hoy: desk.money(p.availableMinor),
    sale_antes_del_cobro: desk.money(p.outMinor),
    queda_para_gastar: desk.moneyOr(p.leftMinor),
    por_dia: desk.moneyOr(p.perDayMinor),
    ...(p.approximate ? { aproximado: true } : {}),
    pagos_antes_del_cobro: rows(p.outs.map((i) => agendaRow(desk, i, nameOf))),
    ...(p.waiting.length === 0 ? {} : { ingresos_atrasados_sin_contar: rows(p.waiting.map((i) => agendaRow(desk, i, nameOf))) }),
    nota: pool,
  };
}

const BUDGET: Record<BudgetState, string> = {
  over: 'pasado',
  committed_over: 'se pasará con lo que ya está comprometido',
  at_risk: 'a este ritmo se pasará',
  on_track: 'va bien',
  reached: 'meta alcanzada',
  behind: 'va por debajo de la meta',
};
async function budget(desk: Desk, mes: string | undefined): Promise<OutObject> {
  desk.needs('budget');
  const b = await desk.cuadra.budgets.month(desk.ws, mes === undefined ? undefined : readMonth(own('mes'), mes));
  const side = (s: BudgetSide, spent: Said): OutObject => ({
    tope: desk.money(s.amountMinor),
    [spent]: desk.money(s.usedMinor),
    comprometido: desk.money(s.committedMinor),
    queda: desk.money(s.remainingMinor),
    por_categoria: rows(
      s.rows.map((r) => ({
        ref: desk.ref('categoria', r.optionId),
        categoria: quote(r.label),
        tope: desk.money(r.amountMinor),
        [spent]: desk.money(r.usedMinor),
        ...(r.committedMinor === 0 ? {} : { comprometido: desk.money(r.committedMinor) }),
        queda: desk.money(r.remainingMinor),
        estado: wordOf(BUDGET, r.state),
        por_dia: desk.moneyOr(r.perDayMinor),
      })),
    ),
    fuera_del_presupuesto: desk.money(s.unbudgetedMinor),
  });
  return {
    mes: period(b.month),
    dias_que_quedan: count(b.daysLeft),
    ...(b.out.rows.length === 0 && b.in.rows.length === 0 ? { nota: own('Este mes no tiene ningún tope puesto.') } : {}),
    gastos: side(b.out, own('gastado')),
    ...(b.in.rows.length === 0 ? {} : { ingresos: side(b.in, own('entrado')) }),
  };
}

const GOAL: Record<GoalState, string> = { open: 'en marcha', completed: 'conseguida', overdue: 'pasó su fecha', closed: 'cerrada' };
async function goals(desk: Desk, cual: string | undefined): Promise<OutObject> {
  desk.needs('goals');
  const [o, nameOf] = await Promise.all([desk.cuadra.goals.overview(desk.ws), accountNames(desk)]);
  const row = (g: (typeof o.open)[number]): OutObject => ({
    ref: desk.ref('meta', g.id),
    nombre: quote(g.name),
    cuenta: nameOf(g.accountId),
    apartado: desk.money(g.savedMinor),
    objetivo: desk.moneyOr(g.targetMinor),
    falta: desk.moneyOr(g.remainingMinor),
    porcentaje: g.percent === null ? undefined : count(g.percent),
    para: dayOr(g.targetDate),
    al_mes_para_llegar: desk.moneyOr(g.monthlyMinor),
    falta_este_mes: desk.moneyOr(g.dueThisMonthMinor),
    estado: wordOf(GOAL, g.state),
  });
  if (cual !== undefined) {
    const picked = pick(desk, 'meta', own('cual'), [...o.open, ...o.closed], cual);
    const g = await desk.cuadra.goals.get(picked.id);
    return { meta: row(g), movimientos_de_la_meta: rows(g.moves.map((m) => ({ fecha: day(m.date), monto: desk.money(m.amountMinor), nota: quoteOr(m.note) }))) };
  }
  return { apartado_en_total: desk.money(o.savedMinor), disponible_sin_apartar: desk.money(o.availableMinor), metas: rows(o.open.map(row)), cerradas: count(o.closed.length) };
}

const SUBSCRIPTION: Record<SubscriptionStatus, string> = { active: 'en marcha', trial: 'a prueba', paused: 'en pausa', cancelled: 'cancelada', finished: 'terminada' };
async function subscriptions(desk: Desk): Promise<OutObject> {
  desk.needs('subscriptions');
  const [o, nameOf] = await Promise.all([desk.cuadra.subscriptions.overview(desk.ws), accountNames(desk)]);
  const row = (s: (typeof o.active)[number]): OutObject => ({
    ref: desk.ref('fijo', s.scheduleId),
    que: quote(s.description),
    monto: desk.money(s.amountMinor),
    cada_cuanto: everyText(s.rule),
    al_mes: desk.money(s.monthlyMinor),
    al_año: desk.money(s.yearlyMinor),
    cuenta: nameOf(s.accountId),
    estado: wordOf(SUBSCRIPTION, s.status),
    proximo_cobro: dayOr(s.next?.date),
    ...(s.priceChange === null ? {} : { cambio_de_precio: phrase`de ${desk.money(s.priceChange.fromMinor)} a ${desk.money(s.priceChange.toMinor)}` }),
    prueba_hasta: dayOr(s.trial?.endsOn),
    cancelada_el: dayOr(s.cancelledOn),
    ...(s.chargedAfter.length === 0 ? {} : { cobros_despues_de_cancelar: count(s.chargedAfter.length) }),
  });
  return {
    al_mes: desk.money(o.monthlyMinor),
    al_año: desk.money(o.yearlyMinor),
    ...(o.approximate ? { aproximado: true } : {}),
    ...(o.savedYearlyMinor === 0 ? {} : { ahorro_al_año_por_canceladas: desk.money(o.savedYearlyMinor) }),
    suscripciones: rows(o.active.map(row)),
    canceladas: rows(o.cancelled.map(row)),
  };
}

const INPUT = object(
  {
    tema: oneOf(
      TOPICS,
      'proximos: lo que entra y sale en los próximos días, con lo atrasado. fijos: pagos y cobros que se repiten, y cuánto suman al mes. saldo_previsto: cuánto habrá y si el dinero alcanza. hasta_el_cobro: cuánto se puede gastar hasta el próximo ingreso fijo. presupuesto: topes por categoría y lo que queda. metas: ahorros apartados. suscripciones: servicios que se cobran solos.',
    ),
    dias: integer('Con proximos, cuántos días mirar: de 1 a 90, por defecto 30. Con saldo_previsto, 30, 60 o 90.'),
    mes: text('Con presupuesto: el mes, AAAA-MM. Por defecto, el actual.'),
    cual: text('Con fijos o metas: el nombre o la referencia de uno solo, para ver su historia.'),
  },
  ['tema'],
);
const ONLY: Record<'dias' | 'mes' | 'cual', readonly (typeof TOPICS)[number][]> = { dias: ['proximos', 'saldo_previsto'], mes: ['presupuesto'], cual: ['fijos', 'metas'] };

async function topic(desk: Desk, input: InputOf<typeof INPUT>): Promise<OutObject> {
  for (const key of ['dias', 'mes', 'cual'] as const) {
    if (input[key] !== undefined && !ONLY[key].includes(input.tema)) throw badInput(wordOf({ dias: 'dias', mes: 'mes', cual: 'cual' }, key), own('Ese dato no va con este tema: quítalo.'));
  }
  switch (input.tema) {
    case 'proximos':
      return upcoming(desk, clamp(input.dias, 30, 1, 90));
    case 'fijos':
      return repeating(desk, input.cual);
    case 'saldo_previsto':
      return forecast(desk, input.dias ?? 30);
    case 'hasta_el_cobro':
      return payday(desk);
    case 'presupuesto':
      return budget(desk, input.mes);
    case 'metas':
      return goals(desk, input.cual);
    case 'suscripciones':
      return subscriptions(desk);
  }
}

export const adelante = defineTool({
  name: 'mirar_adelante',
  title: 'Mirar adelante',
  description:
    'Lo que está por venir y lo planeado: próximos pagos y cobros, fijos que se repiten, si el dinero alcanzará, cuánto se puede gastar hasta el próximo cobro, presupuesto, metas de ahorro y suscripciones. Úsala para «qué me toca pagar esta semana», «¿llego a fin de mes?», «cuánto me queda de comida». Lo que ya entró o salió está en resumir_dinero; lo que hay que atender o revisar ahora, en ver_pendientes.',
  input: INPUT,
  risk: 'read',
  run: async (desk, input) => ({ value: await topic(desk, input) }),
});
