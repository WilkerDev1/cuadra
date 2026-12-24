// Cada cifra es la de la pantalla. A la izquierda, la consulta con la que se pinta (la misma `queryDefs` que lee el
// componente) y el dato que enseña; a la derecha, lo que contesta la herramienta. Con los cuatro libros de ejemplo, con uno
// generado con otra semilla y con uno de medir, sin deudas ni facturas y con miles de movimientos.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedBook } from '../../../scripts/bench/dataset';
import { queryDefs } from '../../app/data/queryDefs';
import type { QueryDef } from '../../app/data/useCuadraQuery';
import { booksDefs } from '../../features/books/data';
import { taxDefs } from '../../features/taxes/data';
import { accountOf, fixesOf } from '../../features/taxes/model';
import { toQuery, NO_FILTERS } from '../../features/audit/model';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { addDays, sameDaysBefore, CALENDAR, monthRange } from '../dates';
import { waitingCount } from '../services/attention';
import type { GroupBy, Id, Minor } from '../types';
import { QUESTIONS_TODAY, valueAt } from './questions.testkit';
import { strictSession, type Json } from './session.testkit';
import type { AgentSession } from './session';

const TODAY = QUESTIONS_TODAY;
const ALL_MODULES = ['invoices', 'taxes', 'books', 'budget', 'goals', 'subscriptions', 'small_spend', 'san'] as const;
const BOOKS = ['colmado', 'despacho', 'personal', 'iglesia', 'otra semilla', 'miles'] as const;
type Name = (typeof BOOKS)[number];

/** Como lo escribe la herramienta. Aparte de `out.money` a propósito: si ese se equivoca, esto no. */
const cash = (minor: Minor): string => {
  const n = Math.abs(minor);
  return `${minor < 0 ? '-' : ''}${Math.trunc(n / 100)}.${String(n % 100).padStart(2, '0')} DOP`;
};
const bare = (text: unknown): unknown => (typeof text === 'string' ? text.replace(/[⟦⟧]/gu, '') : text);

interface Book {
  t: TestCuadra;
  ws: Id;
  /** Lo que lee la pantalla. */
  seen: <T>(def: QueryDef<T>) => Promise<T>;
  ask: (tool: string, input: unknown) => Promise<Json>;
  session: AgentSession;
}
const books = {} as Record<Name, Book>;
let demos: TestCuadra;
let bench: TestCuadra;

beforeAll(async () => {
  const open = async (t: TestCuadra, ws: Id): Promise<Book> => {
    // Con todo encendido se comparan todas las pantallas en todos los libros, también las que salen vacías.
    await t.cuadra.settings.setWs(ws, 'modules', Object.fromEntries(ALL_MODULES.map((m) => [m, true])));
    const session = strictSession(t, () => [ws]);
    return {
      t, ws, session,
      seen: (def) => def.fn(t.cuadra),
      async ask(tool, input) {
        const reply = await session.call(tool, input);
        expect(reply.ok, reply.text).toBe(true);
        return JSON.parse(reply.text) as Json;
      },
    };
  };
  demos = await createTestCuadra({ today: TODAY });
  for (const profile of ['colmado', 'despacho', 'personal', 'iglesia'] as const) books[profile] = await open(demos, (await demos.cuadra.demo.seed(profile)).value.workspace.id);
  books['otra semilla'] = await open(demos, (await demos.cuadra.demo.seed('despacho', { seed: 4242 })).value.workspace.id);
  bench = await createTestCuadra({ today: TODAY });
  books.miles = await open(bench, (await seedBook(bench.cuadra, bench.driver, bench.ids, { count: 3_000, today: TODAY })).ws);
}, 60_000);
afterAll(async () => {
  await Promise.all([demos.driver.close(), bench.driver.close()]);
});

/** Lo que dice la herramienta en esas rutas, contra lo que enseña la pantalla. */
const same = (reply: Json, screen: Record<string, unknown>): void => {
  expect(Object.fromEntries(Object.keys(screen).map((path) => [path, valueAt(reply, path)]))).toEqual(screen);
};
type Row = Record<string, unknown>;
const table = (reply: Json, path: string): Row[] => ((path === '' ? reply : (valueAt(reply, path) as Json))?.['filas'] ?? []) as Row[];
/** Las filas de una lista, solo con esas columnas. */
const pickRows = (reply: Json, path: string, keys: readonly string[]): unknown[][] => table(reply, path).map((r) => keys.map((k) => bare(r[k])));

describe.each(BOOKS)('%s', (name) => {
  const b = () => books[name];

  it('Inicio: saldo, disponible y lo del mes', async () => {
    const { ws, seen, ask } = b();
    const home = await seen(queryDefs.dashboard(ws, { period: { preset: 'this_month' } }));
    same(await ask('contexto_del_libro', {}), { total: cash(home.balance.totalMinor), disponible_sin_tarjetas_ni_metas: cash(home.balance.availableMinor), hoy: home.today });
    same(await ask('resumir_dinero', { comparar: 'periodo_anterior' }), {
      entro: cash(home.period.totals.inMinor),
      salio: cash(home.period.totals.outMinor),
      'periodo_anterior.entro': cash(home.previousPeriod!.totals.inMinor),
      'periodo_anterior.salio': cash(home.previousPeriod!.totals.outMinor),
    });
  });

  it('Inicio: en qué se fue, por categoría', async () => {
    const { ws, seen, ask } = b();
    const home = await seen(queryDefs.dashboard(ws, { period: { preset: 'this_year' } }));
    const spent = home.breakdown.groups.filter((g) => g.current.outMinor > 0);
    const reply = await ask('resumir_dinero', { periodo: 'este_año', agrupar_por: 'categoria', tipos: ['salida'] });
    const said = pickRows(reply, 'reparto', ['nombre', 'salio']);
    expect(said.map(String).sort()).toEqual(spent.map((g) => String([g.key === null ? 'sin categoría' : g.label, cash(g.current.outMinor)])).sort());
  });

  it('Cuentas: el saldo de cada una, lo conciliado y la tarjeta', async () => {
    const { ws, seen, ask, t } = b();
    const [accounts, overview] = [await seen(queryDefs.accounts(ws)), await seen(queryDefs.accountsOverview(ws))];
    const reply = await ask('contexto_del_libro', {});
    const shown = accounts.filter((a) => a.heldFor === undefined);
    expect(pickRows(reply, 'cuentas', ['nombre', 'saldo', 'conciliada_con_el_banco_hasta'])).toEqual(
      shown.map((a) => [a.name, cash(a.balanceMinor), overview.accounts.find((s) => s.accountId === a.id)?.reconciled?.throughDate]),
    );
    same(reply, { total: cash(overview.totalMinor), disponible_sin_tarjetas_ni_metas: cash(overview.availableMinor) });
    for (const a of shown.filter((x) => x.type === 'card')) {
      const card = await seen(queryDefs.card(ws, a.id));
      same(reply, { [`cuentas.filas[nombre=${a.name}].debe`]: cash(card.owedMinor), [`cuentas.filas[nombre=${a.name}].ultimo_corte.falta_por_pagar`]: card.bill === null ? undefined : cash(card.bill.leftMinor) });
    }
    const then = addDays(TODAY, -40);
    expect(pickRows(await ask('contexto_del_libro', { fecha: then }), 'cuentas', ['nombre', 'saldo'])).toEqual((await t.cuadra.accounts.list(ws, { asOf: then })).filter((a) => a.heldFor === undefined).map((a) => [a.name, cash(a.balanceMinor)]));
  });

  it('Movimientos: los totales de arriba y las filas, con filtro y sin él', async () => {
    const { ws, seen, ask } = b();
    const account = (await seen(queryDefs.accounts(ws)))[0]!;
    for (const [filter, input] of [
      [{}, {}],
      [{ period: { preset: 'this_year' } }, { periodo: 'este_año' }],
      [{ period: { preset: 'last_month' }, kinds: ['expense'] }, { periodo: 'mes_pasado', tipos: ['salida'] }],
      [{ period: { from: '2026-05-01', to: '2026-12-31' }, accountIds: [account.id] }, { desde: '2026-05-01', hasta: '2026-12-31', cuentas: [account.name] }],
      [{ text: 'pago' }, { texto: 'pago' }],
    ] as const) {
      const list = await seen(queryDefs.transactions(ws, { ...filter } as never, { limit: 20 }));
      const reply = await ask('buscar_movimientos', input);
      same(reply, {
        'movimientos.total': list.totals.count,
        'de_todos_ellos.entro': cash(list.cash.inMinor),
        'de_todos_ellos.salio': cash(list.cash.outMinor),
        'de_todos_ellos.con_fecha_futura_y_sin_contar.saldra': list.cash.scheduled === null ? undefined : cash(list.cash.scheduled.outMinor),
      });
      expect(pickRows(reply, 'movimientos', ['fecha', 'monto'])).toEqual(list.items.map((m) => [m.date, cash(m.amountMinor)]));
    }
  });

  it('Resumen: cada agrupación, y comparando', async () => {
    const { ws, seen, ask } = b();
    const contact = (await seen(queryDefs.fields(ws))).find((f) => f.role === 'contact');
    const groups: [GroupBy, string][] = [[{ by: 'account' }, 'cuenta'], [{ by: 'period', unit: 'month' }, 'mes'], [{ by: 'period', unit: 'week' }, 'semana'], ...(contact === undefined ? [] : [[{ by: 'field', fieldId: contact.id }, 'persona'] as [GroupBy, string]])];
    for (const [groupBy, agrupar_por] of groups) {
      const shown = await seen(queryDefs.summary(ws, { filter: { period: { preset: 'this_year' } }, groupBy }));
      const reply = await ask('resumir_dinero', { periodo: 'este_año', agrupar_por });
      // La cuenta de la pantalla es la de los grupos (sumGroups): la de los totales lleva además transferencias y saldos iniciales.
      same(reply, { entro: cash(shown.totals.inMinor), salio: cash(shown.totals.outMinor), diferencia: cash(shown.totals.netMinor), movimientos: shown.groups.reduce((n, g) => n + g.count, 0) });
      const moved = shown.groups.filter((g) => groupBy.by === 'period' || g.count > 0).map((g) => String([cash(g.inMinor), cash(g.outMinor), g.count]));
      const said = pickRows(reply, 'reparto', ['entro', 'salio', 'movimientos']).map(String);
      expect(valueAt(reply, 'reparto.total')).toBe(moved.length);
      // Las que caben son las primeras del mismo reparto.
      expect(moved).toEqual(expect.arrayContaining(said));
      if (said.length === moved.length) expect(said.toSorted()).toEqual(moved.toSorted());
    }
    const range = { from: '2026-01-01', to: '2026-12-31' };
    const before = await seen(queryDefs.summary(ws, { filter: { period: sameDaysBefore(range, TODAY, CALENDAR) }, groupBy: { by: 'kind' } }));
    same(await ask('resumir_dinero', { periodo: 'este_año', comparar: 'periodo_anterior' }), { 'periodo_anterior.entro': cash(before.totals.inMinor), 'periodo_anterior.salio': cash(before.totals.outMinor) });
  });

  it('Informes: lo que entró y salió el mes pasado es lo del informe', async () => {
    const { t, ws, ask } = b();
    const doc = await t.cuadra.reports.build(ws, await t.cuadra.reports.preset('summary', { preset: 'last_month' }));
    same(await ask('resumir_dinero', { periodo: 'mes_pasado' }), { entro: cash(doc.totals.inMinor), salio: cash(doc.totals.outMinor), diferencia: cash(doc.totals.netMinor) });
  });

  it('Gastos pequeños', async () => {
    const { ws, seen, ask } = b();
    const small = await seen(queryDefs.smallSpend(ws, monthRange('2026-06'), 50));
    const reply = await ask('resumir_dinero', { agrupar_por: 'gastos_pequeños' });
    // Sin tope la pantalla no enseña nada; aquí se dice que no se sabe.
    if (small.capMinor === null) expect(reply).toHaveProperty('no_se_sabe_todavia');
    else {
      same(reply, { total: cash(small.totalMinor), movimientos: small.count, se_cuenta_como_pequeño_hasta: cash(small.capMinor) });
      expect(pickRows(reply, 'grupos', ['total', 'veces'])).toEqual(small.groups.map((g) => [cash(g.totalMinor), g.count]));
    }
  });

  it('Pendientes: la misma lista y el número de la insignia', async () => {
    const { t, ws, seen, ask } = b();
    const items = (await t.cuadra.attention.list(ws, { snoozed: true })).filter((i) => i.snoozedUntil === undefined);
    const reply = await ask('ver_pendientes', {});
    same(reply, { por_atender_ahora: waitingCount(items), 'pendientes.total': items.length });
    const shown = table(reply, 'pendientes');
    expect(shown.map((r) => r['monto'])).toEqual(items.slice(0, shown.length).map((i) => (i.amountMinor === null ? undefined : cash(i.amountMinor))));
    const suggestion = await seen(queryDefs.closingSuggestion(ws));
    if (suggestion.throughDate !== null) {
      const review = await t.cuadra.monthClose.review(ws, suggestion.throughDate);
      same(await ask('ver_pendientes', { tema: 'cierre_del_mes' }), { cerraria_hasta: review.throughDate, pasos_sin_terminar: review.pending });
    }
  });

  it('Por venir: la agenda, los fijos, la proyección y lo que queda hasta cobrar', async () => {
    const { ws, seen, ask } = b();
    const [near, fixed, monthly, payday] = [await seen(queryDefs.forecast(ws, { days: 30 })), await seen(queryDefs.schedules(ws)), await seen(queryDefs.monthlyFixed(ws)), await seen(queryDefs.payday(ws))];
    const list = await ask('mirar_adelante', { tema: 'proximos' });
    expect(valueAt(list, 'lista.total')).toBe(near.items.length);
    expect(pickRows(list, 'lista', ['fecha', 'que', 'monto'])).toEqual(near.items.slice(0, table(list, 'lista').length).map((i) => [i.date, i.description, cash(i.amountMinor)]));
    same(await ask('mirar_adelante', { tema: 'fijos' }), {
      'al_mes.entra': cash(monthly.inMinor), 'al_mes.sale': cash(monthly.outMinor), 'al_mes.queda': cash(monthly.netMinor), 'fijos.total': fixed.filter((s) => s.status === 'active' || s.status === 'paused').length,
    });
    for (const days of [30, 60, 90] as const) {
      const view = await seen(queryDefs.forecast(ws, { days }));
      same(await ask('mirar_adelante', { tema: 'saldo_previsto', dias: days }), { hasta: view.to, saldo_al_final: cash(view.endMinor), 'dia_mas_bajo.saldo': cash(view.lowest.balanceMinor), 'dia_mas_bajo.fecha': view.lowest.date, alcanza: view.firstNegative === null });
    }
    same(await ask('mirar_adelante', { tema: 'hasta_el_cobro' }), {
      disponible_hoy: cash(payday.availableMinor),
      ...(payday.next === null ? {} : { 'proximo_cobro.fecha': payday.next.date, sale_antes_del_cobro: cash(payday.outMinor), queda_para_gastar: payday.leftMinor === null ? undefined : cash(payday.leftMinor), por_dia: payday.perDayMinor === null ? undefined : cash(payday.perDayMinor) }),
    });
  });

  it('Presupuesto, Metas y Suscripciones', async () => {
    const { ws, seen, ask } = b();
    const [budget, goals, subs] = [await seen(queryDefs.budget(ws)), await seen(queryDefs.goalsOverview(ws)), await seen(queryDefs.subscriptions(ws))];
    const said = await ask('mirar_adelante', { tema: 'presupuesto' });
    same(said, { mes: budget.month, 'gastos.tope': cash(budget.out.amountMinor), 'gastos.gastado': cash(budget.out.usedMinor), 'gastos.queda': cash(budget.out.remainingMinor), 'gastos.fuera_del_presupuesto': cash(budget.out.unbudgetedMinor) });
    expect(pickRows(said, 'gastos.por_categoria', ['categoria', 'gastado', 'queda'])).toEqual(budget.out.rows.map((r) => [r.label, cash(r.usedMinor), cash(r.remainingMinor)]));
    const saved = await ask('mirar_adelante', { tema: 'metas' });
    same(saved, { apartado_en_total: cash(goals.savedMinor), disponible_sin_apartar: cash(goals.availableMinor) });
    expect(pickRows(saved, 'metas', ['nombre', 'apartado', 'objetivo'])).toEqual(goals.open.map((g) => [g.name, cash(g.savedMinor), g.targetMinor === null ? undefined : cash(g.targetMinor)]));
    const paid = await ask('mirar_adelante', { tema: 'suscripciones' });
    same(paid, { al_mes: cash(subs.monthlyMinor), al_año: cash(subs.yearlyMinor) });
    expect(pickRows(paid, 'suscripciones', ['que', 'al_mes'])).toEqual(subs.active.map((s) => [s.description, cash(s.monthlyMinor)]));
  });

  it('Personas, Deudas y Sanes', async () => {
    const { ws, seen, ask } = b();
    const [people, debts, sums, sans] = [await seen(queryDefs.contacts(ws)), await seen(queryDefs.debts(ws)), await seen(queryDefs.debtTotals(ws)), await seen(queryDefs.sans(ws))];
    const all = await ask('consultar_personas', {});
    same(all, { 'en_todo_el_libro.me_deben': cash(people.totals.owedMinor), 'en_todo_el_libro.debo': cash(people.totals.oweMinor), 'personas.total': people.items.length });
    const listed = pickRows(all, 'personas', ['nombre', 'me_debe', 'le_debo']);
    expect(listed).toEqual(people.items.slice(0, listed.length).map((c) => [c.name, cash(c.owedMinor), cash(c.oweMinor)]));
    const loans = await ask('consultar_personas', { tema: 'deudas' });
    same(loans, { me_deben: cash(sums.owedMinor), debo: cash(sums.oweMinor), 'deudas.total': debts.length });
    expect(pickRows(loans, 'deudas', ['nombre', 'falta', 'pagado'])).toEqual(debts.slice(0, 50).map((d) => [d.name, cash(Math.max(d.balanceMinor, 0)), cash(d.paidMinor)]));
    expect(pickRows(await ask('consultar_personas', { tema: 'sanes' }), 'sanes', ['nombre', 'cuota'])).toEqual(sans.map((s) => [s.name, cash(s.terms.quotaMinor)]));
    for (const c of people.items.filter((x) => x.owedMinor + x.oweMinor > 0).slice(0, 3)) {
      const [card, account] = [await seen(queryDefs.contact(ws, c.id)), await seen(queryDefs.contactStatement(ws, c.id))];
      same(await ask('consultar_personas', { persona: c.name }), { me_debe: cash(card.owedMinor), le_debo: cash(card.oweMinor), 'este_año.entro_de_ella': cash(card.yearInMinor), 'este_año.salio_hacia_ella': cash(card.yearOutMinor), movimientos_en_total: card.movementCount });
      same(await ask('consultar_personas', { tema: 'estado_de_cuenta', persona: c.name }), { saldo_final: cash(account.closingMinor), cargos: cash(account.chargesMinor), abonos: cash(account.paymentsMinor), 'lineas.total': account.lines.length });
    }
  });

  it('Facturas: las cifras de arriba, la lista, una entera y los atrasos', async () => {
    const { t, ws, seen, ask } = b();
    const list = await seen(queryDefs.invoices(ws, { limit: 50 }));
    const reply = await ask('consultar_personas', { tema: 'facturas' });
    same(reply, { facturado: cash(list.totals.billedMinor), falta_por_cobrar: cash(list.totals.pendingMinor), vencido: cash(list.totals.overdueMinor), 'facturas.total': list.count });
    const rows = table(reply, 'facturas');
    expect(rows.map((r) => [r['total'], r['numero']])).toEqual(list.items.slice(0, rows.length).map((i) => [cash(i.totalMinor), i.number ?? undefined]));
    for (const [at, i] of list.items.slice(0, 3).entries()) {
      const whole = await seen(queryDefs.invoice(ws, i.id));
      // Una cotización o una nota de crédito no se cobra: de ellas no se dice ni lo cobrado.
      const paid = whole.kind === 'invoice' ? { 'factura.cobrado': cash(whole.paidMinor), 'factura.falta_por_cobrar': cash(whole.pendingMinor) } : {};
      same(await ask('consultar_personas', { tema: 'facturas', cual: rows[at]!['ref'] }), { 'factura.total': cash(whole.totalMinor), ...paid, 'factura.impuestos': cash(whole.taxMinor), 'lineas.total': whole.lines.length });
    }
    const aging = await t.cuadra.invoices.aging(ws, { side: 'owed' });
    same(await ask('consultar_personas', { tema: 'atrasos' }), { total: cash(aging.totals.totalMinor), sin_vencer: cash(aging.totals.current), mas_de_90_dias: cash(aging.totals.older) });
  });

  it('Impuestos: la cifra del mes, línea a línea, y lo que falta por arreglar', async () => {
    const { ws, seen, ask } = b();
    const start = await seen(taxDefs.start(ws));
    for (const month of [undefined, '2026-04']) {
      const m = await seen(taxDefs.month(ws, month ?? start));
      const figure = accountOf(m);
      const line = (id: string): Minor => Math.abs(figure.lines.find((l) => l.id === id)?.minor ?? 0);
      const reply = await ask('consultar_impuestos', month === undefined ? {} : { mes: month });
      same(reply, {
        mes: m.month,
        [figure.kind === 'pay' ? 'itbis.a_pagar' : 'itbis.queda_a_favor']: cash(figure.minor),
        'itbis.de_donde_sale.cobrado_en_ventas': cash(line('charged')),
        'itbis.de_donde_sale.menos_adelantado_en_compras': cash(line('advanced')),
        'itbis.de_donde_sale.menos_lo_que_le_retuvieron': cash(line('withheld')),
        'itbis.de_donde_sale.menos_saldo_a_favor_de_antes': cash(line('carried')),
        cosas_por_arreglar: fixesOf(m).length,
        'que_declarar.total': m.obligations.length,
      });
      const fixes = await ask('consultar_impuestos', { tema: 'por_arreglar', mes: m.month });
      expect(Number(valueAt(fixes, 'por_arreglar.total')) + ('falta_su_rnc' in fixes ? 1 : 0)).toBe(fixesOf(m).length);
      const papers = await seen(taxDefs.documents(ws, m.month));
      // Lo informado en un mes anterior vuelve solo por la retención, y va en su lista.
      const here = papers.filter((d) => d.reportMonth >= m.month);
      const said = await ask('consultar_impuestos', { tema: 'comprobantes', mes: m.month });
      same(said, { 'ventas.total': here.filter((d) => d.side === 'sale').length, 'compras.total': here.filter((d) => d.side === 'purchase').length });
      expect(valueAt(said, 'de_meses_anteriores_solo_por_la_retencion.total') ?? 0).toBe(papers.length - here.length);
    }
  });

  it('Libros: resultado, balance, flujo, balanza, mayor y revisión, comparando o no', async () => {
    const { t, ws, seen, ask } = b();
    const year = { from: '2026-01-01', to: '2026-12-31' };
    for (const [compare, input] of [['none', {}], ['previous', { comparar: 'periodo_anterior' }], ['last_year', { comparar: 'año_pasado' }]] as const) {
      const both = (path: string, f: { minor: Minor; compareMinor: Minor | null }): Record<string, unknown> => (f.compareMinor === null ? { [path]: cash(f.minor) } : { [`${path}.ahora`]: cash(f.minor), [`${path}.antes`]: cash(f.compareMinor) });
      const [income, balance, flow] = [await seen(booksDefs.income(ws, year, compare)), await seen(booksDefs.balance(ws, year, compare, '2025-12-31')), await seen(booksDefs.cash(ws, year, compare))];
      const asked = { periodo: 'este_año', ...input };
      same(await ask('consultar_contabilidad', { tema: 'resultado', ...asked }), { ...both('ganancia_o_perdida', income.net), ...both('ingresos.total', income.income.total), ...both('gastos.total', income.expense.total), 'periodo.hasta': income.to });
      same(await ask('consultar_contabilidad', { tema: 'balance', ...asked }), { ...both('lo_que_tiene.total', balance.assets.total), ...both('lo_que_debe.total', balance.liabilities.total), ...both('patrimonio.total', balance.equity.total), cuadra: balance.balanced, al_dia: balance.to });
      same(await ask('consultar_contabilidad', { tema: 'flujo_de_efectivo', ...asked }), { ...both('dinero_al_empezar', flow.opening), ...both('del_negocio.total', flow.operating.total), ...both('dinero_al_terminar', flow.closing) });
    }
    const [trial, check] = [await seen(booksDefs.trial(ws, year)), await seen(booksDefs.check(ws, year))];
    const sums = await ask('consultar_contabilidad', { tema: 'balanza', periodo: 'este_año' });
    same(sums, { 'totales.debe': cash(trial.totals.debitMinor), 'totales.haber': cash(trial.totals.creditMinor), 'cuentas.total': trial.rows.length });
    expect(pickRows(sums, 'cuentas', ['codigo', 'debe', 'haber'])).toEqual(trial.rows.slice(0, table(sums, 'cuentas').length).map((r) => [r.code, cash(r.debitMinor), cash(r.creditMinor)]));
    const review = await ask('consultar_contabilidad', { tema: 'revision', periodo: 'este_año' });
    expect(pickRows(review, 'por_mirar', ['cuantos', 'dinero'])).toEqual(check.issues.map((i) => [i.count, cash(i.minor)]));
    const [first] = trial.rows;
    if (first !== undefined) {
      const ledger = await t.cuadra.books.ledger(ws, { accountIds: [first.accountId], ...year, limit: 30 });
      const said = await ask('consultar_contabilidad', { tema: 'mayor', cuenta: first.code, periodo: 'este_año' });
      same(said, { saldo_al_empezar: cash(ledger.openingMinor), debe: cash(ledger.debitMinor), haber: cash(ledger.creditMinor), saldo_al_terminar: cash(ledger.closingMinor) });
      expect((said['lineas'] as Row[]).map((r) => [r['fecha'], r['saldo']])).toEqual(ledger.lines.map((l) => [l.date, cash(l.balanceMinor)]));
    }
  });

  it('Historial: los mismos cambios, en el mismo orden', async () => {
    const { ws, seen, ask } = b();
    const page = await seen(queryDefs.audit(ws, { ...toQuery({ ...NO_FILTERS, period: { preset: 'last_30_days' } }, TODAY), limit: 20 }));
    const reply = await ask('ver_historial', {});
    expect(table(reply, 'cambios')).toHaveLength(page.items.length);
    expect(Number(valueAt(reply, 'cambios.total')) > page.items.length).toBe(page.nextCursor !== null);
  });
});
