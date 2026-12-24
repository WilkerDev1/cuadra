// Regresión de rendimiento sin cronómetro (docs/RENDIMIENTO.md): qué índice usa cada consulta caliente y cuántos
// viajes al motor cuesta cada pantalla. No depende de la carga de la máquina. La app nunca ejecuta ANALYZE, así que
// los planes son los de un libro real aunque aquí haya pocas filas.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fiscalKit } from '../../test/fiscalKit';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { CASES, QUESTIONS, QUESTIONS_TODAY } from '../agent/questions.testkit';
import { strictSession } from '../agent/session.testkit';
import { createCuadra, type Cuadra } from '../index';
import type { SqlDriver, SqlExecutor, SqlParams } from '../ports';
import type { Id, TxFilter } from '../types';
import { ledgerFixture } from './ledger.fixture';

let h: TestCuadra;
let cuadra: Cuadra;
let ws: Id;
let cash: Id;

interface Seen {
  sql: string;
  params: SqlParams | undefined;
}
let seen: Seen[] = [];
let trips = 0;

/** El mismo driver, anotando cada lectura y contando los viajes (BEGIN y COMMIT incluidos). */
function spy<T extends SqlExecutor>(exec: T): T {
  return new Proxy(exec, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (typeof value !== 'function') return value;
      const fn = (value as (...a: unknown[]) => unknown).bind(target);
      if (key === 'transaction') {
        return (body: (tx: SqlExecutor) => Promise<unknown>) => {
          trips += 2;
          return fn((tx: SqlExecutor) => body(spy(tx)));
        };
      }
      return (...args: unknown[]) => {
        trips += 1;
        if (key === 'all' || key === 'get') seen.push({ sql: String(args[0]), params: args[1] as SqlParams | undefined });
        return fn(...args);
      };
    },
  });
}

/** Ejecuta `fn` y devuelve sus viajes y el plan de cada lectura. */
async function watch(fn: () => Promise<unknown>, driver: SqlDriver = h.driver): Promise<{ trips: number; plans: Array<{ sql: string; plan: string }> }> {
  seen = [];
  trips = 0;
  await fn();
  const count = trips;
  const plans: Array<{ sql: string; plan: string }> = [];
  for (const s of [...seen]) {
    if (!/^\s*(SELECT|WITH)/i.test(s.sql)) continue;
    const rows = await driver.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${s.sql}`, s.params);
    plans.push({ sql: s.sql, plan: rows.map((r) => r.detail).join(' | ') });
  }
  return { trips: count, plans };
}

const planOf = (plans: Array<{ sql: string; plan: string }>, needle: string): string => {
  const hit = plans.find((p) => p.sql.includes(needle));
  if (hit === undefined) throw new Error(`ninguna consulta contiene «${needle}»`);
  return hit.plan;
};
/** Recorrer la tabla de movimientos entera, sin índice. */
const FULL_SCAN = /SCAN (t|x|transactions)\b(?! USING)/;

beforeAll(async () => {
  h = await createTestCuadra();
  const fx = ledgerFixture(h.driver, h.ids);
  ws = await fx.workspace();
  cash = await fx.account(ws, 'Caja');
  await fx.account(ws, 'Banco');
  await fx.field(ws, { key: 'categoria', label: 'Categoría', type: 'list', role: 'category', options: ['Ventas', 'Compras'] });
  cuadra = createCuadra({ driver: spy(h.driver) as SqlDriver, clock: h.clock, ids: h.ids, locale: 'es-DO' });
  for (let i = 0; i < 60; i++) {
    await cuadra.transactions.create({ accountId: cash, kind: 'income', amountMinor: 100 + i, date: '2026-06-10', description: `Venta ${i}` });
  }
});
afterAll(async () => {
  await h.driver.close();
});

describe('planes de consulta y viajes al motor', () => {
  it('el panel de inicio suma los saldos desde el índice, sin abrir cada movimiento', async () => {
    const { trips: n, plans } = await watch(() => cuadra.queries.dashboard(ws));
    expect(planOf(plans, 'GROUP BY t.account_id, t.date')).toMatch(/USING COVERING INDEX tx_ws_book/);
    // Los últimos movimientos salen ya ordenados del índice: ordenar el libro entero para 8 filas era lo más lento.
    expect(planOf(plans, 'LIMIT :lim')).not.toMatch(/SEARCH t [^|]*\| USE TEMP B-TREE/);
    for (const p of plans) expect(p.plan, p.sql).not.toMatch(FULL_SCAN);
    expect(n).toBeLessThanOrEqual(8);
  });

  it('lo pendiente: un puñado de viajes aunque haya de todo, y sin recorrer el libro', async () => {
    const own = await createTestCuadra();
    const fx = ledgerFixture(own.driver, own.ids);
    const id = await fx.workspace();
    const box = await fx.account(id, 'Caja');
    const field = await fx.field(id, { key: 'categoria', label: 'Categoría', type: 'list', role: 'category', options: ['Compras'] });
    const app = createCuadra({ driver: spy(own.driver) as SqlDriver, clock: own.clock, ids: own.ids, locale: 'es-DO' });
    // Dos parejas parecidas en días distintos obligan a mirar la costumbre y lo revisado.
    for (const [amountMinor, date] of [[45_000, '2026-06-10'], [45_000, '2026-06-11'], [70_000, '2026-06-12'], [70_000, '2026-06-13']] as const) {
      await app.transactions.create({ accountId: box, kind: 'expense', amountMinor, date, description: 'Ferretería' });
    }
    const option = field.opt['Compras']!;
    await app.schedules.create({
      workspaceId: id, kind: 'expense', accountId: box, amountMinor: 100, amountIsEstimate: true, description: 'Luz',
      rule: { freq: 'month', startDate: '2026-05-05' }, values: { [field.id]: { type: 'list', optionId: option } },
    });
    await app.debts.create({ workspaceId: id, side: 'owe', name: 'Suplidor', dueDate: '2026-06-01', initial: { amountMinor: 500, date: '2026-05-01' } });
    const driver = h.driver;
    h.driver = own.driver;
    const { trips: n, plans } = await watch(() => app.attention.list(id)).finally(() => { h.driver = driver; });
    expect((await app.attention.list(id)).map((i) => i.kind)).toEqual(['schedule_due', 'debt_due', 'schedule_due', 'account_negative', 'duplicate', 'duplicate']);
    expect(n).toBeLessThanOrEqual(11);
    for (const p of plans) expect(p.plan, p.sql).not.toMatch(FULL_SCAN);
    await own.driver.close();
  });

  it('el listado: totales desde el índice y saldo corrido sin abrir cada fila de la cuenta', async () => {
    const all = await watch(() => cuadra.queries.listTransactions(ws, { filter: {} }));
    expect(planOf(all.plans, 'ws_exists')).toMatch(/USING COVERING INDEX tx_ws_book/);
    expect(planOf(all.plans, 'LIMIT :lim')).not.toMatch(/SEARCH t [^|]*\| USE TEMP B-TREE/);
    expect(all.trips).toBeLessThanOrEqual(3);
    const one = await watch(() => cuadra.queries.listTransactions(ws, { filter: { accountIds: [cash] } }));
    expect(planOf(one.plans, 'running_minor')).toMatch(/USING COVERING INDEX tx_account_date/);
    expect(planOf(one.plans, 'running_minor')).toMatch(/SEARCH p USING INDEX \S+ \(account_id=\? AND seq=\?\)/);
    for (const p of [...all.plans, ...one.plans]) expect(p.plan, p.sql).not.toMatch(FULL_SCAN);
  });

  it('de una deuda, una factura o una selección se va directo a sus movimientos, sin recorrer el espacio', async () => {
    const filters: TxFilter[] = [{ ids: ['x'] }, { taxIds: ['x'] }, { groupId: 'x' }, { statementId: 'x' }, { debtId: 'x' }, { invoiceId: 'x' }, { scheduleId: 'x' }];
    for (const filter of filters) {
      const { trips: n, plans } = await watch(() => cuadra.queries.listTransactions(ws, { filter: { ...filter, period: { preset: 'this_year' } } }));
      for (const needle of ['ws_exists', 'LIMIT :lim']) expect(planOf(plans, needle), JSON.stringify(filter)).toMatch(/SEARCH t USING (COVERING )?INDEX sqlite_autoindex_transactions_1 \(id=\?\)/);
      expect(n).toBeLessThanOrEqual(3);
    }
  });

  it('saber si una fila es parte de una compra dividida es una búsqueda por clave, sin viajes extra', async () => {
    const t = await cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 900, date: '2026-06-12', description: 'Mercado' });
    await cuadra.transactions.split(t.value.id, { parts: [{ amountMinor: 500 }, { amountMinor: 400 }] });
    const { trips: n, plans } = await watch(() => cuadra.queries.listTransactions(ws, { filter: {} }));
    expect(planOf(plans, 'transaction_groups')).toMatch(/SEARCH rg USING PRIMARY KEY \(transaction_id=\?\)/);
    expect(planOf(plans, 'transaction_groups')).not.toMatch(/SCAN r[gmt]\b/);
    expect(n).toBeLessThanOrEqual(3);
    for (const p of (await watch(() => cuadra.signals.list(ws))).plans) expect(p.plan, p.sql).not.toMatch(/SCAN r[gmt]\b/);
  });

  it('los adjuntos de un movimiento, y cuántos tiene cada fila de un listado, salen por índice y sin leer las fotos', async () => {
    const list = await watch(() => cuadra.queries.listTransactions(ws, { filter: {}, limit: 50 }).then((r) => cuadra.attachments.list(r.items[0]!.id)));
    const counts = await watch(() => cuadra.queries.listTransactions(ws, { filter: {}, limit: 50 }).then((r) => cuadra.attachments.counts(r.items.map((t) => t.id))));
    for (const { plans } of [list, counts]) {
      expect(planOf(plans, 'FROM attachments a')).toMatch(/SEARCH a USING (COVERING )?INDEX attachments_tx/);
      expect(planOf(plans, 'FROM attachments a')).not.toMatch(/SCAN (a|k[togm]|t)\b/);
      expect(plans.some((p) => p.sql.includes('attachment_blobs'))).toBe(false);
    }
  });

  it('anotar un movimiento no recorre el libro y cuesta pocos viajes', async () => {
    const { trips: n, plans } = await watch(() =>
      cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 50, date: '2026-06-11', description: 'Pan' }),
    );
    expect(planOf(plans, 'SUM(amount_minor)')).toMatch(/USING COVERING INDEX tx_ws_book/);
    for (const p of plans) expect(p.plan, p.sql).not.toMatch(FULL_SCAN);
    // 14 del alta, 4 de encadenar la acción y sellar el movimiento, y 2 de descartar lo tocado por fuera de la app
    // (docs/ARCHITECTURE.md §3.10).
    expect(n).toBeLessThanOrEqual(20);
  });

  it('lo que se propone al anotar se lee una vez, en pocos viajes y sin recorrer el libro', async () => {
    const { trips: n, plans } = await watch(() => cuadra.transactions.fillContext(ws));
    for (const p of plans) expect(p.plan, p.sql).not.toMatch(FULL_SCAN);
    // Las mismas lecturas haya los movimientos que haya (con 50 000, unas décimas de segundo, fuera de la escritura).
    expect(n).toBeLessThanOrEqual(12);
  });

  it('los libros: cada pasada empieza por su índice y ninguna recorre movimientos, impuestos ni valores enteros', async () => {
    // Con de todo, para que no se salte ninguna pasada: impuestos, deudas, facturas, arqueos y asientos.
    const { books, debts, fields, cash: counts } = cuadra;
    const at = '2026-06-15T00:00:00.000Z';
    await h.driver.run(
      "INSERT INTO taxes (id, workspace_id, key, name, kind, rate_bp, applies_to, sort_order, created_at, updated_at) VALUES ('itbis', ?, 'itbis', 'ITBIS', 'vat', 1800, 'both', 0, ?, ?)", [ws, at, at]);
    const option = (await fields.list(ws)).find((f) => f.role === 'category')!.options[0]!.id;
    const debt = (await debts.create({ workspaceId: ws, side: 'owed', name: 'Ana', initial: { amountMinor: 500, categoryOptionId: option } })).value.id;
    await debts.addPayment(debt, { accountId: cash, amountMinor: 200 });
    await counts.count({ accountId: cash, countedMinor: 1_000, adjustment: {} });
    const { accounts } = await books.catalog(ws);
    const id = (key: string) => accounts.find((a) => a.systemKey === key)!.id;
    await books.adjust({ workspaceId: ws, date: '2026-06-14', memo: 'Ajuste', lines: [{ ledgerAccountId: id('bad_debts'), debitMinor: 5 }, { ledgerAccountId: id('other_income'), creditMinor: 5 }] });

    const read: Record<string, [maxTrips: number, fn: () => Promise<unknown>]> = {
      balanza: [21, () => books.trialBalance(ws, { from: null })],
      'balanza del mes': [21, () => books.trialBalance(ws, { from: '2026-06-01' })],
      resultados: [21, () => books.incomeStatement(ws, { from: '2026-06-01' })],
      balance: [21, () => books.balanceSheet(ws, { compareTo: 'last_year' })],
      flujo: [17, () => books.cashFlow(ws)],
      diario: [17, () => books.journal(ws)],
      'mayor de una cuenta de dinero': [21, () => books.ledger(ws, { accountIds: [accounts.find((a) => a.moneyAccountIds.includes(cash))!.id] })],
      'mayor de una categoría': [23, () => books.ledger(ws, { accountIds: [id('sales')] })],
      comprobador: [27, () => books.check(ws)],
    };
    // Alias de facts.ts: t movimientos, x impuestos, v y w valores, e líneas de deuda, l líneas de factura o de asiento.
    const SCAN = /SCAN (t|o|x|v\d*|w|e|l|i|g|h|transactions|transaction_taxes|transaction_field_values|debt_entries)\b(?! VIRTUAL)/;
    for (const [name, [max, fn]] of Object.entries(read)) {
      const { trips: n, plans } = await watch(fn);
      for (const p of plans) expect(p.plan, `${name}: ${p.sql}`).not.toMatch(SCAN);
      expect(n, name).toBeLessThanOrEqual(max);
    }

    const all = (await watch(() => books.trialBalance(ws, { from: null }))).plans;
    // El dinero sale del índice, sin abrir los movimientos.
    expect(planOf(all, 't.account_id, t.kind, t.direction, COUNT(*)')).toMatch(/SEARCH t USING COVERING INDEX tx_ws_book/);
    expect(planOf(all, 'FROM transaction_field_values v CROSS JOIN')).toMatch(/SEARCH v USING COVERING INDEX tfv_field_option \(field_id=\?/);
    expect(planOf(all, 'FROM taxes k CROSS JOIN')).toMatch(/SEARCH x USING INDEX transaction_taxes_tax/);
    // Una página del diario va por sus ids, no por el libro entero.
    expect(planOf((await watch(() => books.journal(ws))).plans, ') want CROSS JOIN transactions t')).toMatch(/SEARCH t USING INDEX sqlite_autoindex_transactions_1 \(id=\?\)/);
    // De un mes, por sus fechas.
    const month = (await watch(() => books.incomeStatement(ws, { from: '2026-06-01' }))).plans;
    expect(planOf(month, 'AS category, COUNT(*)')).toMatch(/SEARCH t USING INDEX tx_ws_status \(workspace_id=\? AND status=\? AND date>\? AND date<\?\)/);
    // El mayor de una caja no mira categorías ni impuestos.
    const box = (await watch(read['mayor de una cuenta de dinero']![1])).plans;
    expect(box.some((p) => p.sql.includes('FROM taxes k CROSS JOIN') || p.sql.includes('FROM transaction_field_values v'))).toBe(false);
  });

  it('«sin conciliar» y el dato de cada fila salen por clave, en los mismos viajes', async () => {
    const plain = await watch(() => cuadra.queries.listTransactions(ws, { filter: { accountIds: [cash] } }));
    const open = await watch(() => cuadra.queries.listTransactions(ws, { filter: { accountIds: [cash], reconciled: false } }));
    expect(open.trips).toBe(plain.trips);
    for (const p of open.plans) {
      expect(p.plan, p.sql).not.toMatch(FULL_SCAN);
      expect(p.plan, p.sql).not.toMatch(/SCAN (si|st|statements|statement_items)\b/);
    }
    expect(planOf(open.plans, 'AS mark')).toMatch(/SEARCH si USING PRIMARY KEY \(transaction_id=\?\)/);
    const id = (await cuadra.queries.listTransactions(ws, { filter: {}, limit: 1 })).items[0]!.id;
    expect((await watch(() => cuadra.transactions.get(id))).trips).toBeLessThanOrEqual(4); // con BEGIN y COMMIT
  });

  it('una conciliación se lee entera en pocos viajes, tenga las líneas que tenga', async () => {
    const text = (n: number) => ['Fecha,Descripción,Monto,Balance', ...Array.from({ length: n }, (_, i) => `2026-06-10,VENTA ${i},${((100 + i) / 100).toFixed(2)},${(i * 10).toFixed(2)}`)].join('\n');
    const counts: number[] = [];
    for (const n of [5, 60]) {
      const v = (await cuadra.reconciliation.start({ accountId: cash, source: { kind: 'text', text: text(n) }, closingMinor: 1 })).value;
      const { trips: read, plans } = await watch(() => cuadra.reconciliation.get(v.statement.id));
      counts.push(read);
      for (const p of plans) expect(p.plan, p.sql).not.toMatch(FULL_SCAN);
      const lines = v.lines.filter((l) => l.state === 'matched').slice(0, 1).map((l) => l.id);
      if (lines.length > 0) expect((await watch(() => cuadra.reconciliation.unmatch(v.statement.id, lines))).trips).toBeLessThanOrEqual(15);
      await cuadra.reconciliation.discard(v.statement.id);
    }
    expect(counts[1]).toBe(counts[0]);
    expect(counts[0]).toBeLessThanOrEqual(20);
  });

  it('editar y anular miran los vínculos en un solo viaje y sin recorrer el libro', async () => {
    const { id } = (await cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 70, date: '2026-06-11', description: 'Leche' })).value;
    const text = await watch(() => cuadra.transactions.update(id, { description: 'Leche fresca' }));
    const amount = await watch(() => cuadra.transactions.update(id, { amountMinor: 80 }));
    const voided = await watch(() => cuadra.transactions.void(id));
    // Corregir el concepto no mueve nada enlazado: cuesta lo de antes de la guarda. Lo demás, un viaje más.
    expect(text.trips).toBeLessThanOrEqual(22);
    expect(amount.trips).toBeLessThanOrEqual(23 + 1);
    expect(voided.trips).toBeLessThanOrEqual(20 + 1);
    for (const p of [...amount.plans, ...voided.plans]) expect(p.plan, p.sql).not.toMatch(FULL_SCAN);
    expect(planOf(voided.plans, 'schedule_occurrences')).not.toMatch(/SCAN (e|o|si|s|g|d)\b/);
  });

  it('facturas y contactos: el listado cuesta dos lecturas, haya los que haya, y nada recorre el libro', async () => {
    const field = (await cuadra.fields.create({ workspaceId: ws, label: 'Contacto', type: 'list', role: 'contact', options: [{ label: 'Ana' }, { label: 'Luis' }] })).value;
    const issue = async (n: number) => {
      const lines = [{ description: 'Trabajo', unitPriceMinor: 1_000 + n }];
      const { id } = (await cuadra.invoices.create({ workspaceId: ws, contactId: field.options[n % 2]!.id, issueDate: '2026-06-01', dueDate: '2026-06-12', lines })).value;
      return (await cuadra.invoices.issue(id)).value.id;
    };
    for (let i = 0; i < 12; i += 1) await issue(i);
    const list = await watch(() => cuadra.invoices.list(ws));
    const aging = await watch(() => cuadra.invoices.aging(ws));
    const { id } = (await cuadra.invoices.duplicate((await cuadra.invoices.list(ws)).items[0]!.id)).value;
    const issued = await watch(() => cuadra.invoices.issue(id));
    const collected = await watch(() => cuadra.invoices.collect(id, { accountId: cash }));
    const detail = await watch(() => cuadra.invoices.get(id));
    const people = await watch(() => cuadra.contacts.list(ws));
    const person = await watch(() => cuadra.contacts.get(field.options[0]!.id));
    const statement = await watch(() => cuadra.contacts.statement(field.options[0]!.id));
    const outlook = await watch(() => cuadra.contacts.outlook(ws));
    const waiting = await watch(() => cuadra.invoices.outlook(ws));
    await cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 5_000, description: 'Cuota', mode: 'confirm', debtId: (await cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Banco', initial: { amountMinor: 50_000 } })).value.id, rule: { freq: 'month', startDate: '2026-07-01' } });
    const zero = await watch(() => cuadra.debts.outlook(ws));
    expect(zero.trips).toBeLessThanOrEqual(8);
    const habits = await watch(() => cuadra.contacts.habits(field.options[0]!.id));
    expect(outlook.trips).toBeLessThanOrEqual(6);
    expect(habits.trips).toBeLessThanOrEqual(6);
    expect(list.trips).toBeLessThanOrEqual(4); // BEGIN, documentos, sus deudas, COMMIT
    expect(waiting.trips).toBeLessThanOrEqual(4);
    expect(aging.trips).toBeLessThanOrEqual(3);
    expect(detail.trips).toBeLessThanOrEqual(7);
    expect(people.trips).toBeLessThanOrEqual(4);
    expect(person.trips).toBeLessThanOrEqual(14);
    expect(statement.trips).toBeLessThanOrEqual(8);
    expect(issued.trips).toBeLessThanOrEqual(28);
    expect(collected.trips).toBeLessThanOrEqual(34);
    for (const p of [...list.plans, ...aging.plans, ...detail.plans, ...issued.plans, ...collected.plans, ...people.plans, ...person.plans, ...statement.plans, ...outlook.plans, ...habits.plans, ...waiting.plans, ...zero.plans]) expect(p.plan, p.sql).not.toMatch(FULL_SCAN);
  });

  it('el mes fiscal cuesta lo mismo con una compra que con cuarenta, y no recorre el libro', async () => {
    const k = await fiscalKit();
    const app = createCuadra({ driver: spy(k.driver) as SqlDriver, clock: k.clock, ids: k.ids, locale: 'es-DO' });
    const supplier = await k.contact('Almacén Ficticio', '999000012');
    const counts: number[] = [];
    for (const n of [1, 40]) {
      for (let i = 0; i < n; i += 1) await k.buy(1000 + i, { who: supplier, voucher: `B01${String(n * 100 + i).padStart(8, '0')}` });
      const month = await watch(() => app.fiscal.month(k.ws, '2026-06'), k.driver);
      counts.push(month.trips);
      for (const p of month.plans) expect(p.plan, p.sql).not.toMatch(FULL_SCAN);
      expect(planOf(month.plans, 'void_code AS code')).toMatch(/USING INDEX vouchers_voided/);
      expect(planOf(month.plans, 'AS voucherId')).toMatch(/USING (COVERING )?INDEX tfv_text \(field_id=\? AND value_text=\?\)/);
    }
    expect(counts[1]).toBe(counts[0]);
    expect(counts[0]).toBeLessThanOrEqual(16);
    await k.driver.close();
  });

  it('lo relacionado con un movimiento son dos lecturas, por índice', async () => {
    const { id } = (await cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 70, date: '2026-06-11', description: 'Leche' })).value;
    const { trips: n, plans } = await watch(() => cuadra.relations.of({ type: 'movement', id }));
    expect(n).toBeLessThanOrEqual(4); // BEGIN, lo relacionado, los vínculos de la guarda y COMMIT
    for (const p of plans) {
      expect(p.plan, p.sql).not.toMatch(FULL_SCAN);
      expect(p.plan, p.sql).not.toMatch(/SCAN (transactions|t|s|o|i|p|d|b|c)( |$)(?!.*USING)/);
    }
  });

  it('los archivos de un movimiento salen del índice, también con los quitados', async () => {
    const { id } = (await cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 70, date: '2026-06-11', description: 'Hielo' })).value;
    for (const read of [() => cuadra.attachments.list(id), () => cuadra.attachments.list(id, { includeRemoved: true }), () => cuadra.attachments.counts([id])]) {
      const { plans } = await watch(read);
      expect(planOf(plans, 'attachments a')).toMatch(/SEARCH a USING INDEX attachments_tx \(transaction_id=\?\)/);
    }
  });

  it('filtrar por una opción lee su lista una vez, no movimiento a movimiento', async () => {
    const category = (await cuadra.fields.list(ws)).find((f) => f.role === 'category')!;
    const filter = { period: { preset: 'last_12_months' as const }, fields: [{ fieldId: category.id, op: 'any_of' as const, optionIds: [category.options[0]!.id] }] };
    const { plans } = await watch(() => cuadra.queries.summarize(ws, { filter, groupBy: { by: 'period', unit: 'month' } }));
    const grouped = planOf(plans, 'AS k1');
    expect(grouped).toMatch(/SEARCH v USING (COVERING )?INDEX tfv_field_option/);
    expect(grouped).not.toMatch(/SEARCH v EXISTS|CORRELATED/);
  });

  it('el buscador: lo escrito se cuenta de una pasada; las primeras salen por la fecha y con los mismos viajes haya lo que haya', async () => {
    const few = await watch(() => cuadra.search.find(ws, { text: 'venta', only: 'transaction' }));
    expect(planOf(few.plans, 'NOT INDEXED WHERE')).toMatch(/SCAN t/);
    // Con pocas coincidencias las filas se piden por su id: no se vuelve a recorrer el libro.
    expect(planOf(few.plans, 'AS category')).not.toMatch(FULL_SCAN);

    const fx = ledgerFixture(h.driver, h.ids);
    const other = await fx.workspace({ name: 'Grande' });
    const till = await fx.account(other, 'Caja grande');
    for (let i = 0; i < 1_100; i++) await fx.income(till, 100 + i, '2026-06-10', 'Venta repetida');
    const many = await watch(() => cuadra.search.find(other, { text: 'repetida', only: 'transaction' }));
    expect(planOf(many.plans, 'AS category')).toMatch(/SEARCH t USING INDEX tx_ws_date/);
    // Una pasada de más para contar, y nada que crezca con lo encontrado.
    expect(many.trips).toBe(few.trips + 1);
    expect(many.trips).toBeLessThanOrEqual(8);
    // Con un número o una fecha se pregunta antes, una sola vez, si hay algo que se llame así.
    expect((await watch(() => cuadra.search.find(ws, { text: 'venta 5', only: 'transaction' }))).trips).toBe(few.trips + 1);
  });

  it('quien no usa asistente no paga nada: el historial no pregunta por grupos ni lo anotado los lleva', async () => {
    const { id } = (await cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 70, date: '2026-06-11', description: 'Café' })).value;
    const before = await watch(() => cuadra.audit.list(ws, { limit: 100 }));
    expect(before.trips).toBe(5); // BEGIN, las acciones, sus líneas, lo ya deshecho y COMMIT
    expect(seen.some((s) => s.sql.includes('$.deshace') || s.sql.includes('$.via'))).toBe(false);
    expect(await h.driver.all('SELECT DISTINCT meta FROM audit_log WHERE entity_id = ?', [id])).toEqual([{ meta: null }]);

    // Con uno en la página, una lectura más, y solo una.
    await cuadra.compose({ via: 'assistant', client: 'Claude', model: null }, (c) => c.transactions.void(id), { workspaceId: ws, mode: 'commit', expect: null });
    expect((await watch(() => cuadra.audit.list(ws, { limit: 100 }))).trips).toBe(6);
  });

  it('cuántos cambios hay en el historial se cuenta por el índice del espacio, sin leerlos', async () => {
    const all = await watch(() => cuadra.audit.count(ws, {}));
    expect(planOf(all.plans, 'COUNT(*) AS n FROM audit_log')).toMatch(/SEARCH a USING COVERING INDEX \S+ \(workspace_id=\?\)/);
    const some = await watch(() => cuadra.audit.count(ws, { from: '2026-06-01', actions: ['void'] }));
    expect(planOf(some.plans, 'COUNT(*) AS n FROM audit_log')).toMatch(/SEARCH a USING (COVERING )?INDEX \S+ \(workspace_id=\? AND action=\? AND at>\?/);
    expect(all.trips).toBeLessThanOrEqual(3);
  });

  it('los duplicados de todo el libro salen del índice: solo se abre lo dividido y lo que se parece', async () => {
    const { plans } = await watch(() => cuadra.signals.list(ws));
    const plan = planOf(plans, 'one AS MATERIALIZED');
    expect(plan).toMatch(/SEARCH t USING COVERING INDEX tx_ws_book/);
    expect(plan).not.toMatch(/SEARCH t USING INDEX tx_ws_status/);
  });

  it('ninguna herramienta del asistente recorre el libro sin índice, ni hace un viaje por fila', async () => {
    const own = await createTestCuadra({ today: QUESTIONS_TODAY });
    const app = createCuadra({ driver: spy(own.driver) as SqlDriver, clock: own.clock, ids: own.ids, locale: 'es-DO' });
    for (const libro of ['colmado', 'despacho', 'personal', 'iglesia'] as const) {
      const id = (await own.cuadra.demo.seed(libro)).value.workspace.id;
      const session = strictSession({ cuadra: app, clock: own.clock }, () => [id]);
      for (const c of [...QUESTIONS, ...CASES].filter((q) => q.libro === libro)) {
        const { trips: n, plans } = await watch(() => session.call(c.herramienta, c.entrada), own.driver);
        const what = `${c.herramienta} ${JSON.stringify(c.entrada)}`;
        // Con BEGIN y COMMIT de cada lectura. El que más pide es el cierre del mes: junta todo lo que falta.
        expect(n, what).toBeLessThanOrEqual(50);
        for (const p of plans) {
          // En una señal, `x` es una subconsulta ya acotada y no la tabla.
          if (!p.plan.includes('CO-ROUTINE x')) expect(p.plan, `${what}: ${p.sql}`).not.toMatch(FULL_SCAN);
          expect(p.plan, `${what}: ${p.sql}`).not.toMatch(/SCAN (t|a|l|v|transactions|audit_log|audit_log_changes|transaction_field_values)\b(?! USING)/);
        }
      }
    }
    await own.driver.close();
  });
});
