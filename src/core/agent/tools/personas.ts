import type { AgingBucket, InvoiceState } from '../../invoice-math';
import type { DebtSide, InvoiceKind } from '../../types';
import type { DebtStatus } from '../../services/debt-store';
import type { InvoiceSummary } from '../../services/invoices';
import type { ContactSummary } from '../../services/contacts';
import type { SanView } from '../../services/sans';
import { PERIOD_PROPERTIES, rangeOf, readPeriod } from '../filter';
import { fromRef, optionsOf, pick, roleField } from '../names';
import { count, day, dayOr, own, phrase, quote, quoteOr, rows, wordOf, type OutObject, type Said } from '../out';
import { RefBook } from '../refs';
import { object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineTool, ToolFault, type Desk, type Piece } from '../tool';
import { movementRows } from './movements';

const SIDES = { me_deben: 'owed', debo: 'owe' } as const satisfies Record<string, DebtSide>;
const INVOICE_STATES: Record<InvoiceState, string> = {
  draft: 'borrador, sin emitir',
  open: 'por cobrar',
  overdue: 'vencida',
  partial: 'cobrada en parte',
  paid: 'cobrada',
  voided: 'anulada',
  uncollectible: 'se dio por perdida',
  accepted: 'cotización aceptada',
  expired: 'cotización vencida',
};
const DOCUMENTS: Record<InvoiceKind, string> = { invoice: 'factura', quote: 'cotización', credit_note: 'nota de crédito' };
const BUCKETS: Record<AgingBucket, string> = { current: 'sin_vencer', d30: 'de_1_a_30_dias', d60: 'de_31_a_60_dias', d90: 'de_61_a_90_dias', older: 'mas_de_90_dias' };

const balance = (desk: Desk, c: Pick<ContactSummary, 'owedMinor' | 'oweMinor' | 'owedOverdueMinor' | 'oweOverdueMinor' | 'owedCreditMinor' | 'oweCreditMinor'>): OutObject => ({
  le_debe_a_la_persona: desk.money(c.owedMinor),
  ...(c.owedOverdueMinor === 0 ? {} : { de_eso_vencido: desk.money(c.owedOverdueMinor) }),
  la_persona_le_debe: desk.money(c.oweMinor),
  ...(c.oweOverdueMinor === 0 ? {} : { de_lo_que_debe_vencido: desk.money(c.oweOverdueMinor) }),
  ...(c.owedCreditMinor === 0 ? {} : { pago_de_mas: desk.money(c.owedCreditMinor) }),
  ...(c.oweCreditMinor === 0 ? {} : { se_le_pago_de_mas: desk.money(c.oweCreditMinor) }),
});
const totals = (desk: Desk, t: { owedMinor: number; oweMinor: number }): OutObject => ({ me_deben: desk.money(t.owedMinor), debo: desk.money(t.oweMinor) });

const contactRow = (desk: Desk, c: ContactSummary): OutObject => ({
  ref: desk.ref('persona', c.id),
  nombre: quote(c.name),
  me_debe: desk.money(c.owedMinor),
  ...(c.owedOverdueMinor === 0 ? {} : { me_debe_vencido: desk.money(c.owedOverdueMinor) }),
  le_debo: desk.money(c.oweMinor),
  ...(c.oweOverdueMinor === 0 ? {} : { le_debo_vencido: desk.money(c.oweOverdueMinor) }),
  vence: dayOr(c.nextDueDate),
  ultima_actividad: dayOr(c.lastDate),
  ...(c.active ? {} : { desactivada: true }),
});
const debtRow = (desk: Desk, d: DebtStatus): OutObject => ({
  ref: desk.ref('deuda', d.id),
  nombre: quote(d.name),
  sentido: d.side === 'owed' ? own('me deben') : own('debo'),
  falta: desk.money(d.settledAt === null ? Math.max(d.balanceMinor, 0) : 0),
  ...(d.settledAt === null && d.balanceMinor < 0 ? { pagado_de_mas: desk.money(-d.balanceMinor) } : {}),
  ...(d.overdueMinor === 0 ? {} : { vencido: desk.money(d.overdueMinor) }),
  vence: dayOr(d.nextDueDate),
  en_total_fue: desk.money(d.chargedMinor),
  pagado: desk.money(d.paidMinor),
  ...(d.settledAt === null ? {} : { cerrada: d.settledAs === 'forgiven' ? own('perdonada') : own('pagada') }),
});
const invoiceRow = (desk: Desk, i: InvoiceSummary): OutObject => ({
  ref: desk.ref('factura', i.id),
  documento: wordOf(DOCUMENTS, i.kind),
  numero: i.number === null ? undefined : count(i.number),
  cliente: i.contact === null ? undefined : quote(i.contact.name),
  fecha: day(i.issueDate),
  vence: dayOr(i.dueDate),
  estado: wordOf(INVOICE_STATES, i.state),
  total: desk.money(i.totalMinor),
  ...(i.kind === 'invoice' ? { falta_por_cobrar: desk.money(i.pendingMinor) } : {}),
  ...(i.daysLate === 0 ? {} : { dias_de_atraso: count(i.daysLate) }),
  comprobante: quoteOr(i.fiscalNumber),
});

async function person(desk: Desk, said: string): Promise<{ id: string; name: string }> {
  const field = roleField(await desk.fields(), 'contact');
  if (field === undefined) throw new ToolFault('no_existe', own('Este libro no lleva personas.'), { field: own('persona') });
  return pick(desk, 'persona', own('persona'), optionsOf(field), said);
}

type Result = { value: OutObject; show?: readonly Piece[] };

async function sheet(desk: Desk, id: string): Promise<Result> {
  const c = await desk.cuadra.contacts.get(id);
  return {
    value: {
      persona: {
        ref: desk.ref('persona', c.id),
        nombre: quote(c.name),
        razon_social: quoteOr(c.legalName),
        documento: quoteOr(c.taxId?.value),
        telefono: quoteOr(c.phone),
        correo: quoteOr(c.email),
        direccion: quoteOr(c.address),
        notas: quoteOr(c.notes),
        dias_de_credito: c.creditDays === null ? undefined : count(c.creditDays),
        limite_de_credito: desk.moneyOr(c.creditLimitMinor),
        ...(c.active ? {} : { desactivada: true }),
      },
      ...balance(desk, c),
      vence: dayOr(c.nextDueDate),
      este_año: { entro_de_ella: desk.money(c.yearInMinor), salio_hacia_ella: desk.money(c.yearOutMinor) },
      ultima_actividad: dayOr(c.lastDate),
      movimientos_en_total: count(c.movementCount),
      deudas: rows(c.debts.filter((d) => d.settledAt === null).map((d) => debtRow(desk, d))),
      ...(c.invoices.count === 0 ? {} : { facturas: rows(c.invoices.items.map((i) => invoiceRow(desk, i)), c.invoices.count) }),
      ultimos_movimientos: rows(await movementRows(desk, c.movements.latest), c.movementCount),
    },
    show: [{ kind: 'entity', ref: { type: 'contact', id: c.id } }],
  };
}

async function statement(desk: Desk, id: string, input: Input): Promise<Result> {
  const period = readPeriod(desk, input);
  const range = period === null ? null : await rangeOf(desk, period);
  const s = await desk.cuadra.contacts.statement(id, { ...(input.lado === undefined ? {} : { side: SIDES[input.lado] }), ...(range === null ? {} : { from: range.from, ...(range.to === null ? {} : { to: range.to }) }) });
  const owed = s.side === 'owed';
  return {
    value: {
      persona: quote(s.contact.name),
      cuenta_de: owed ? own('lo que me debe') : own('lo que le debo'),
      desde: dayOr(s.from) ?? own('desde el principio, o desde que estuvo en cero'),
      hasta: day(s.to),
      saldo_anterior: desk.money(s.openingMinor),
      cargos: desk.money(s.chargesMinor),
      abonos: desk.money(s.paymentsMinor),
      saldo_final: desk.money(s.closingMinor),
      lineas: rows(
        s.lines.map((l) => ({
          fecha: day(l.date),
          que: l.paymentMinor === 0 ? own('sube la cuenta') : own('abono'),
          numero_de_documento: l.number === null ? undefined : count(l.number),
          nota: quoteOr(l.note),
          monto: desk.money(l.paymentMinor === 0 ? l.chargeMinor : l.paymentMinor),
          queda: desk.money(l.balanceMinor),
          movimiento: desk.refOr('movimiento', l.transactionId),
          factura: desk.refOr('factura', l.invoiceId),
        })),
      ),
    },
    show: [{ kind: 'entity', ref: { type: 'contact', id: s.contact.id } }],
  };
}

async function debts(desk: Desk, input: Input): Promise<Result> {
  const { cuadra, ws } = desk;
  if (input.cual !== undefined) {
    const d = await cuadra.debts.get(await reference(desk, 'deuda', input.cual, async () => (await cuadra.debts.list(ws, { includeSettled: true })).map((x) => ({ id: x.id, name: x.name }))));
    return {
      value: {
        deuda: { ...debtRow(desk, d), nota: quoteOr(d.notes) },
        lineas: rows(
          d.entries.map((e) => ({
            fecha: day(e.date),
            que: e.kind === 'charge' ? own('sube la deuda') : own('abono'),
            monto: desk.money(e.amountMinor),
            nota: quoteOr(e.note),
            queda: desk.money(e.balanceAfterMinor),
            ...(e.interestMinor === 0 ? {} : { ademas_intereses: desk.money(e.interestMinor) }),
            ...(e.voided ? { anulada: true } : {}),
            movimiento: desk.refOr('movimiento', e.transactionId),
          })),
        ),
      },
      show: [{ kind: 'entity', ref: { type: 'debt', id: d.id } }],
    };
  }
  const who = input.persona === undefined ? null : (await person(desk, input.persona)).id;
  const [list, all] = await Promise.all([
    cuadra.debts.list(ws, input.lado === undefined ? {} : { side: SIDES[input.lado] }),
    cuadra.debts.totals(ws, who === null ? {} : { contactId: who }),
  ]);
  return { value: { ...totals(desk, all), deudas: rows(list.filter((d) => who === null || d.contactId === who).map((d) => debtRow(desk, d))) } };
}

async function invoices(desk: Desk, input: Input): Promise<Result> {
  desk.needs('invoices');
  const { cuadra, ws } = desk;
  if (input.cual !== undefined) {
    const said = input.cual.trim();
    let id: string;
    if (RefBook.looksLikeRef(said)) id = fromRef(desk, 'factura', own('cual'), said);
    else {
      const found = (await cuadra.invoices.list(ws, { text: said.replace(/^#|^n\.?º?\s*/i, ''), limit: 50 })).items;
      const exact = found.filter((i) => String(i.number) === said.replace(/\D/g, '') || i.fiscalNumber === said.toUpperCase());
      if (exact.length !== 1) {
        const options = exact.map((i) => phrase`${wordOf(DOCUMENTS, i.kind)} ${count(i.number ?? 0)} (${desk.ref('factura', i.id)})`);
        throw exact.length === 0
          ? new ToolFault('no_existe', phrase`No hay ninguna factura ${quote(said, 40)}. Búscala en la lista de facturas.`, { field: own('cual') })
          : new ToolFault('ambiguo', own('Hay más de un documento con ese número. Usa la referencia de uno.'), { field: own('cual'), options });
      }
      id = exact[0]!.id;
    }
    const i = await cuadra.invoices.get(id);
    return {
      value: {
        factura: {
          ref: desk.ref('factura', i.id),
          documento: wordOf(DOCUMENTS, i.kind),
          numero: i.number === null ? undefined : count(i.number),
          cliente: i.contact === null ? undefined : quote(i.contact.name),
          fecha: day(i.issueDate),
          vence: dayOr(i.dueDate),
          estado: wordOf(INVOICE_STATES, i.state),
          comprobante: quoteOr(i.fiscalNumber),
          subtotal: desk.money(i.subtotalMinor),
          descuento: i.discountMinor === 0 ? undefined : desk.money(i.discountMinor),
          impuestos: desk.money(i.taxMinor),
          total: desk.money(i.totalMinor),
          cobrado: desk.money(i.paidMinor),
          falta_por_cobrar: desk.money(i.pendingMinor),
          ...(i.daysLate === 0 ? {} : { dias_de_atraso: count(i.daysLate) }),
          nota: quoteOr(i.notes),
        },
        lineas: rows(i.lines.map((l) => ({ que: quote(l.description), cantidad: phrase`${count(l.quantityMilli / 1000)}`, precio: desk.money(l.unitPriceMinor), total: desk.money(l.totalMinor) }))),
        cobros: rows(i.payments.map((p) => ({ fecha: day(p.date), monto: desk.money(p.amountMinor), movimiento: desk.refOr('movimiento', p.transactionId), ...(p.creditNote === null ? {} : { con_nota_de_credito: true }) }))),
      },
      show: [{ kind: 'entity', ref: { type: 'invoice', id: i.id } }],
    };
  }
  const who = input.persona === undefined ? null : (await person(desk, input.persona)).id;
  const period = readPeriod(desk, input);
  const range = period === null ? null : await rangeOf(desk, period);
  const page = await cuadra.invoices.list(ws, {
    ...(who === null ? {} : { contactId: who }),
    ...(range?.from == null ? {} : { from: range.from }),
    ...(range?.to == null ? {} : { to: range.to }),
    limit: 50,
  });
  return {
    value: {
      facturado: desk.money(page.totals.billedMinor),
      impuestos: desk.money(page.totals.taxMinor),
      falta_por_cobrar: desk.money(page.totals.pendingMinor),
      vencido: desk.money(page.totals.overdueMinor),
      facturas: rows(page.items.map((i) => invoiceRow(desk, i)), page.count),
    },
  };
}

async function late(desk: Desk, input: Input): Promise<Result> {
  const side = SIDES[input.lado ?? 'me_deben'];
  const a = await desk.cuadra.invoices.aging(desk.ws, { side });
  const buckets = (r: Record<AgingBucket, number>): Record<string, Said> => Object.fromEntries((Object.keys(BUCKETS) as AgingBucket[]).map((b) => [BUCKETS[b], desk.money(r[b])]));
  return {
    value: {
      de: side === 'owed' ? own('lo que me deben') : own('lo que debo'),
      al: day(a.date),
      total: desk.money(a.totals.totalMinor),
      ...buckets(a.totals),
      por_persona: rows(a.rows.map((r) => ({ ref: r.contactId === null ? desk.ref('deuda', r.debtId) : desk.ref('persona', r.contactId), nombre: quote(r.name), total: desk.money(r.totalMinor), ...buckets(r), vence_desde: dayOr(r.oldestDueDate) }))),
      nota: own('Va por cuántos días hace que venció. sin_vencer también tiene lo que no lleva fecha.'),
    },
  };
}

async function sans(desk: Desk, cual: string | undefined): Promise<Result> {
  desk.needs('san');
  const { cuadra, ws } = desk;
  const row = (s: SanView): OutObject => ({
    ref: desk.ref('san', s.id),
    nombre: quote(s.name),
    cuota: desk.money(s.terms.quotaMinor),
    numeros: count(s.terms.numbers),
    ...(s.state === null ? { lo_organiza_sin_numero: true } : {
      ronda: count(s.state.round),
      puesto: desk.money(s.state.putMinor),
      cobrado: desk.money(s.state.receivedMinor),
      falta_por_poner: desk.money(s.state.toPutMinor),
      falta_por_cobrar: desk.money(s.state.toReceiveMinor),
      ...(s.state.nextMine === null ? {} : { cobra_el: day(s.state.nextMine.date) }),
      ...(s.state.lateMinor === 0 ? {} : { cuotas_atrasadas: desk.money(s.state.lateMinor) }),
    }),
    ...(s.contribution?.next == null ? {} : { proxima_cuota: phrase`${desk.money(s.contribution.amountMinor)} el ${day(s.contribution.next.date)}` }),
    ...(s.closedAt === null ? {} : { cerrado: true }),
  });
  if (cual !== undefined) {
    const list = await cuadra.sans.list(ws, { includeClosed: true });
    const s = await cuadra.sans.get(pick(desk, 'san', own('cual'), list, cual).id);
    return {
      value: {
        san: { ...row(s), notas: quoteOr(s.notes) },
        turnos: rows(s.turns.map((t) => ({ numero: count(t.number), fecha: day(t.date), ...(t.mine ? { es_mio: true } : {}), de: quoteOr(t.name) }))),
        ...(s.board === null ? {} : { atrasados: rows(s.board.late.map((l) => ({ numero: count(l.number), de: quoteOr(s.turns.find((t) => t.number === l.number)?.name), rondas_sin_pagar: l.rounds.map(count) }))) }),
      },
    };
  }
  const [list, t] = await Promise.all([cuadra.sans.list(ws), cuadra.sans.totals(ws)]);
  return {
    value: {
      que_es: own('Un san es un ahorro en grupo: cada quien pone una cuota por ronda y en cada ronda cobra uno todo lo reunido.'),
      me_deben: desk.money(t.owedMinor),
      debo: desk.money(t.owingMinor),
      sanes: rows(list.map(row)),
    },
  };
}

async function reference(desk: Desk, kind: 'deuda', said: string, names: () => Promise<Array<{ id: string; name: string }>>): Promise<string> {
  return RefBook.looksLikeRef(said) ? fromRef(desk, kind, own('cual'), said) : pick(desk, kind, own('cual'), await names(), said).id;
}

const TOPICS = ['personas', 'estado_de_cuenta', 'deudas', 'facturas', 'atrasos', 'sanes'] as const;
const INPUT = object({
  tema: oneOf(
    TOPICS,
    'Por defecto, personas: la lista con lo que debe cada quien o, con persona, su ficha entera. estado_de_cuenta: cargos y abonos de una persona, línea a línea. deudas: préstamos y fiados, también los que no tienen persona. facturas: las que hizo este negocio. atrasos: lo que falta por cobrar o pagar según los días que lleva vencido. sanes: ahorros en grupo.',
  ),
  persona: text('Nombre o referencia (per_1) de una persona o empresa.'),
  buscar: text('Con el tema personas: parte del nombre, del teléfono, del RNC o de la cédula.'),
  lado: oneOf(['me_deben', 'debo'], 'me_deben: solo quien le debe a la persona dueña del libro. debo: solo a quien le debe ella.'),
  cual: text('Con deudas, facturas o sanes: una sola, por su referencia, su nombre o su número, para ver el detalle.'),
  ...PERIOD_PROPERTIES,
});
type Input = InputOf<typeof INPUT>;

export const personas = defineTool({
  name: 'consultar_personas',
  title: 'Consultar personas',
  description:
    'Clientes, suplidores, amigos y empresas: quién debe dinero, a quién se le debe, desde cuándo, su ficha, sus facturas y su estado de cuenta. Úsala para «cuánto me debe María», «quién no me ha pagado», «a quién le debo», «está cobrada la factura 12». Para cuánto se le ha vendido o pagado en un periodo usa resumir_dinero con personas.',
  input: INPUT,
  risk: 'read',
  async run(desk, input) {
    const { tema = 'personas' } = input;
    const only = (key: Said, given: unknown, topics: readonly (typeof TOPICS)[number][]): void => {
      if (given !== undefined && !topics.includes(tema)) throw badInput(key, own('Ese dato no va con este tema: quítalo o cambia de tema.'));
    };
    only(own('buscar'), input.buscar, ['personas']);
    only(own('cual'), input.cual, ['deudas', 'facturas', 'sanes']);
    only(own('persona'), input.persona, ['personas', 'estado_de_cuenta', 'deudas', 'facturas']);
    only(own('periodo'), input.periodo ?? input.desde ?? input.hasta, ['estado_de_cuenta', 'facturas']);
    only(own('lado'), input.lado, ['personas', 'estado_de_cuenta', 'deudas', 'atrasos']);
    switch (tema) {
      case 'estado_de_cuenta':
        if (input.persona === undefined) throw badInput(own('persona'), own('Di de quién es el estado de cuenta.'));
        return statement(desk, (await person(desk, input.persona)).id, input);
      case 'deudas':
        return debts(desk, input);
      case 'facturas':
        return invoices(desk, input);
      case 'atrasos':
        return late(desk, input);
      case 'sanes':
        return sans(desk, input.cual);
      case 'personas': {
        if (input.persona !== undefined) return sheet(desk, (await person(desk, input.persona)).id);
        const list = await desk.cuadra.contacts.list(desk.ws, { ...(input.buscar === undefined ? {} : { text: input.buscar }), ...(input.lado === undefined ? {} : { side: SIDES[input.lado] }) });
        const nameless = list.unnamed.owedMinor !== 0 || list.unnamed.oweMinor !== 0;
        return {
          value: {
            en_todo_el_libro: totals(desk, list.totals),
            ...(nameless ? { de_eso_sin_persona_ver_tema_deudas: totals(desk, list.unnamed) } : {}),
            personas: rows(list.items.map((c) => contactRow(desk, c))),
            orden: own('primero lo vencido, después quien más debe'),
          },
        };
      }
    }
  },
});
