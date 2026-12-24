import { addDays } from '../../dates';
import type { CheckCode, CompareWith, Figure, FigureLine, FigureSection } from '../../books/types';
import type { IsoDate, LedgerClass } from '../../types';
import { clamp, PERIOD_PROPERTIES, rangeOf, readPeriod, sayRange } from '../filter';
import { pick } from '../names';
import { count, day, own, quote, quoteOr, rows, wordOf, type OutObject, type Said } from '../out';
import { integer, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineTool, ToolFault, type Desk } from '../tool';
import { pageThatFits } from './page';

const TOPICS = ['resultado', 'balance', 'flujo_de_efectivo', 'balanza', 'mayor', 'catalogo', 'revision'] as const;
const CLASSES: Record<LedgerClass, string> = { asset: 'activo', liability: 'pasivo', equity: 'patrimonio', income: 'ingreso', cost: 'costo', expense: 'gasto' };
/** Lo que el programa calcula y no es una cuenta. */
const COMPUTED: Record<string, string> = {
  accumulated: 'resultados de años anteriores',
  year_result: 'resultado de este ejercicio',
};
const CHECKS: Record<CheckCode, string> = {
  unclassified_movements: 'movimientos sin categoría',
  unclassified_charges: 'fiados sin decir de qué fueron',
  category_unlinked: 'categorías sin cuenta contable',
  tax_without_category: 'movimientos con impuesto y sin categoría',
  debt_settled_with_balance: 'deudas dadas por saldadas con dinero pendiente',
  debt_overpaid: 'deudas pagadas de más',
  invoice_without_charge: 'facturas emitidas que no están en las deudas',
  control_adjusted: 'asientos que tocan lo que se debe o le deben',
  card_in_favor: 'tarjetas con saldo a favor',
  contrary_balance: 'cuentas con el saldo al revés',
  class_mismatch: 'cuentas de dinero en el lugar equivocado',
};
/** La pantalla pide lo mismo cuando el periodo no tiene principio o no tiene fin. */
const EVER: IsoDate = '1900-01-01';
const NO_END: IsoDate = '9999-12-31';

const TOOL = 'consultar_contabilidad';
const INPUT = object({
  tema: oneOf(
    TOPICS,
    'resultado: ganancia o pérdida. balance: lo que tiene, lo que debe y el patrimonio en una fecha. flujo_de_efectivo: de dónde vino y a dónde fue el dinero. balanza: debe y haber de cada cuenta. mayor: las líneas de una cuenta contable. catalogo: las cuentas contables. revision: qué falta para que los libros estén bien. Por defecto, resultado.',
  ),
  ...PERIOD_PROPERTIES,
  comparar: oneOf(['periodo_anterior', 'año_pasado'], 'Solo con resultado, balance o flujo_de_efectivo.'),
  cuenta: text('Solo con mayor: código (1.1.1.01), nombre o referencia (con_1) de la cuenta contable.'),
  limite: integer('Solo con mayor: cuántas líneas, de 1 a 50. Por defecto, 30.'),
  continuar: text('Solo con mayor: la referencia de siguiente_pagina (mas_1) para ver las líneas que siguen. Va sin nada más, salvo limite.'),
});
type Input = InputOf<typeof INPUT>;
interface Range {
  from: IsoDate | null;
  to: IsoDate | null;
}

const figure = (desk: Desk, f: Figure): OutObject | Said => (f.compareMinor === null ? desk.money(f.minor) : { ahora: desk.money(f.minor), antes: desk.money(f.compareMinor) });
function lineName(desk: Desk, l: FigureLine): OutObject {
  if (l.account === null) return { cuenta: Object.hasOwn(COMPUTED, l.key) ? wordOf(COMPUTED, l.key) : own('otras líneas calculadas') };
  return { ref: desk.ref('cuenta_contable', l.account.accountId), codigo: quote(l.account.code), cuenta: quote(l.account.name) };
}
const section = (desk: Desk, s: FigureSection<string>): OutObject => ({ total: figure(desk, s.total), cuentas: rows(s.lines.map((l) => ({ ...lineName(desk, l), monto: figure(desk, l) }))) });
const compareWith = (said: Input['comparar'], range: Range): { compare?: CompareWith } => {
  if (said === undefined) return {};
  if (range.from === null) throw badInput(own('comparar'), own('Para comparar hace falta un periodo con principio.'));
  return { compare: said === 'año_pasado' ? 'last_year' : 'previous' };
};

async function income(desk: Desk, range: Range, comparar: Input['comparar']): Promise<OutObject> {
  const s = await desk.cuadra.books.incomeStatement(desk.ws, { from: range.from, to: range.to ?? NO_END, ...compareWith(comparar, range) });
  return {
    periodo: sayRange(s),
    ...(s.compare === null ? {} : { comparado_con: sayRange(s.compare) }),
    ganancia_o_perdida: figure(desk, s.net),
    ingresos: section(desk, s.income),
    costo_de_lo_vendido: section(desk, s.cost),
    ganancia_bruta: figure(desk, s.gross),
    otros_ingresos: section(desk, s.otherIncome),
    gastos: section(desk, s.expense),
    ...(s.scheduledMinor === 0 ? {} : { con_fecha_futura_y_sin_contar: desk.money(s.scheduledMinor) }),
    nota: own('Cuenta las ventas y los gastos cuando se hicieron, aunque no se hayan cobrado o pagado. Por eso no es igual que el dinero que entró y salió.'),
  };
}
async function balance(desk: Desk, range: Range, comparar: Input['comparar']): Promise<OutObject> {
  if (comparar === 'periodo_anterior' && range.from === null) throw badInput(own('comparar'), own('Para comparar hace falta un periodo con principio.'));
  const compareTo = comparar === 'año_pasado' ? ('last_year' as const) : comparar === 'periodo_anterior' ? addDays(range.from!, -1) : undefined;
  const b = await desk.cuadra.books.balanceSheet(desk.ws, { from: range.from, asOf: range.to ?? desk.today, ...(compareTo === undefined ? {} : { compareTo }) });
  const side = (s: typeof b.assets | typeof b.liabilities): OutObject => ({ total: figure(desk, s.total), a_corto_plazo: section(desk, s.current), a_largo_plazo: section(desk, s.nonCurrent) });
  return {
    al_dia: day(b.to),
    ...(b.compareTo === null ? {} : { comparado_con_el: day(b.compareTo) }),
    lo_que_tiene: side(b.assets),
    lo_que_debe: side(b.liabilities),
    patrimonio: section(desk, b.equity),
    cuadra: b.balanced,
  };
}
async function flow(desk: Desk, range: Range, comparar: Input['comparar']): Promise<OutObject> {
  const f = await desk.cuadra.books.cashFlow(desk.ws, { from: range.from ?? EVER, to: range.to ?? NO_END, ...compareWith(comparar, range) });
  return {
    periodo: sayRange({ from: range.from === null ? null : f.from, to: f.to }),
    ...(f.compare === null ? {} : { comparado_con: sayRange(f.compare) }),
    dinero_al_empezar: figure(desk, f.opening),
    del_negocio: section(desk, f.operating),
    de_inversiones: section(desk, f.investing),
    de_prestamos_y_dueños: section(desk, f.financing),
    ...(f.openingBalances.minor === 0 ? {} : { saldos_iniciales_puestos: figure(desk, f.openingBalances) }),
    cambio: figure(desk, f.net),
    dinero_al_terminar: figure(desk, f.closing),
    ...(f.scheduledMinor === 0 ? {} : { con_fecha_futura_y_sin_contar: desk.money(f.scheduledMinor) }),
  };
}
async function trial(desk: Desk, range: Range): Promise<OutObject> {
  const b = await desk.cuadra.books.trialBalance(desk.ws, { from: range.from, to: range.to ?? desk.today });
  const sums = (r: typeof b.totals): OutObject => ({
    antes_debe: desk.money(r.openingDebitMinor),
    antes_haber: desk.money(r.openingCreditMinor),
    debe: desk.money(r.debitMinor),
    haber: desk.money(r.creditMinor),
    al_final_debe: desk.money(r.closingDebitMinor),
    al_final_haber: desk.money(r.closingCreditMinor),
  });
  return {
    periodo: sayRange(b),
    totales: sums(b.totals),
    cuadra: b.balanced,
    cuentas: rows(b.rows.map((r) => ({ ref: desk.ref('cuenta_contable', r.accountId), codigo: quote(r.code), cuenta: quote(r.name), clase: wordOf(CLASSES, r.class), ...sums(r) }))),
  };
}

interface LedgerAsk {
  readonly accountId: string;
  readonly from: IsoDate | null;
  readonly to: IsoDate;
}
async function ledger(desk: Desk, range: Range, input: Input): Promise<OutObject> {
  const { cuadra, ws } = desk;
  let ask: LedgerAsk;
  let cursor: string | undefined;
  if (input.continuar === undefined) {
    if (input.cuenta === undefined) throw badInput(own('cuenta'), own('Di de qué cuenta contable. Las ves con tema "catalogo".'));
    const { accounts } = await cuadra.books.catalog(ws);
    const byCode = accounts.find((a) => a.code === input.cuenta!.replace(/[⟦⟧]/gu, '').trim());
    ask = { accountId: (byCode ?? pick(desk, 'cuenta_contable', own('cuenta'), accounts, input.cuenta)).id, from: range.from, to: range.to ?? desk.today };
  } else {
    const page = desk.refs.resume(ws, TOOL, input.continuar);
    if (page === null) throw new ToolFault('no_existe', own('Esa página no es de este mayor. Pídelo otra vez.'), { field: own('continuar') });
    ask = page.input as unknown as LedgerAsk;
    cursor = page.cursor;
  }
  // Cuántas líneas hay en total no lo dice ninguna consulta: se dice si quedan más.
  const { book, rows: lines } = await pageThatFits(clamp(input.limite, 30, 1, 50), async (limit) => {
    const found = await cuadra.books.ledger(ws, { accountIds: [ask.accountId], from: ask.from, to: ask.to, limit, ...(cursor === undefined ? {} : { cursor }) });
    return {
      book: found,
      rows: found.lines.map((l) => ({
        fecha: day(l.date),
        concepto: quoteOr(l.memo),
        debe: desk.money(l.debitMinor),
        haber: desk.money(l.creditMinor),
        saldo: desk.money(l.balanceMinor),
        ref: l.source.type === 'movement' ? desk.ref('movimiento', l.source.id) : l.source.type === 'debt' ? desk.ref('deuda', l.source.id) : l.source.type === 'invoice' ? desk.ref('factura', l.source.id) : undefined,
      })),
    };
  });
  const account = book.accounts[0];
  return {
    cuenta: { ref: desk.ref('cuenta_contable', ask.accountId), codigo: quoteOr(account?.code), nombre: quoteOr(account?.name) },
    periodo: sayRange(book),
    saldo_al_empezar: desk.money(book.openingMinor),
    debe: desk.money(book.debitMinor),
    haber: desk.money(book.creditMinor),
    saldo_al_terminar: desk.money(book.closingMinor),
    lineas: lines,
    mostradas: count(lines.length),
    quedan_mas: book.nextCursor !== null,
    ...(book.nextCursor === null ? {} : { siguiente_pagina: desk.refs.page(ws, { tool: TOOL, input: { ...ask }, cursor: book.nextCursor }) }),
  };
}
async function catalog(desk: Desk): Promise<OutObject> {
  const { accounts } = await desk.cuadra.books.catalog(desk.ws);
  const live = accounts.filter((a) => a.archivedAt === null);
  return { cuentas: rows(live.map((a) => ({ ref: desk.ref('cuenta_contable', a.id), codigo: quote(a.code), nombre: quote(a.name), clase: wordOf(CLASSES, a.class) }))) };
}
async function check(desk: Desk, range: Range): Promise<OutObject> {
  const c = await desk.cuadra.books.check(desk.ws, { from: range.from, asOf: range.to ?? desk.today });
  return {
    al_dia: day(c.asOf),
    listos: c.ready,
    por_mirar: rows(
      c.issues.map((i) => ({
        que: wordOf(CHECKS, i.code),
        importancia: i.level === 'fix' ? own('hay que arreglarlo: los estados salen mal') : own('conviene mirarlo: puede estar bien'),
        cuantos: count(i.count),
        dinero: desk.money(i.minor),
        por_ejemplo: i.items.slice(0, 3).map((x) => quote(x.label)),
      })),
    ),
  };
}

export const contabilidad = defineTool({
  name: TOOL,
  title: 'Consultar contabilidad',
  description:
    'Los libros contables que Cuadra arma con lo anotado: ganancia o pérdida, balance general, flujo de efectivo, balanza, el mayor de una cuenta contable y qué falta por arreglar en ellos. Úsala para «cuánto gané este año», «cuánto vale el negocio» o lo que pida un contador. Sin periodo, el año fiscal en curso. Para saber cuánto dinero entró, salió o hay en cada cuenta usa resumir_dinero o contexto_del_libro.',
  input: INPUT,
  risk: 'read',
  modules: ['books'],
  async run(desk, input) {
    const { tema = input.continuar === undefined ? 'resultado' : 'mayor', comparar } = input;
    if (input.continuar !== undefined && (tema !== 'mayor' || input.cuenta !== undefined)) throw badInput(own('continuar'), own('Para seguir un mayor, manda solo continuar.'));
    if (tema === 'catalogo') return { value: await catalog(desk) };
    const asked = readPeriod(desk, input);
    const range: Range = asked === null ? (await desk.cuadra.books.fiscalYear(desk.ws)).current : await rangeOf(desk, asked);
    switch (tema) {
      case 'resultado': return { value: await income(desk, range, comparar) };
      case 'balance': return { value: await balance(desk, range, comparar) };
      case 'flujo_de_efectivo': return { value: await flow(desk, range, comparar) };
      case 'balanza': return { value: await trial(desk, range) };
      case 'mayor': return { value: await ledger(desk, range, input) };
      case 'revision': return { value: await check(desk, range) };
    }
  },
});
