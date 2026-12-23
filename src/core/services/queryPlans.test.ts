// Regresión de rendimiento sin cronómetro (docs/RENDIMIENTO.md): qué índice usa cada consulta caliente y cuántos
// viajes al motor cuesta cada pantalla. No depende de la carga de la máquina. La app nunca ejecuta ANALYZE, así que
// los planes son los de un libro real aunque aquí haya pocas filas.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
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
async function watch(fn: () => Promise<unknown>): Promise<{ trips: number; plans: Array<{ sql: string; plan: string }> }> {
  seen = [];
  trips = 0;
  await fn();
  const count = trips;
  const plans: Array<{ sql: string; plan: string }> = [];
  for (const s of [...seen]) {
    if (!/^\s*(SELECT|WITH)/i.test(s.sql)) continue;
    const rows = await h.driver.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${s.sql}`, s.params);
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

  it('lo que pide atención: un puñado de viajes aunque haya de todo, y sin recorrer el libro', async () => {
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
    expect((await app.attention.list(id)).map((i) => i.kind)).toEqual(['schedule_due', 'debt_due', 'account_negative', 'duplicate', 'duplicate', 'backup_overdue']);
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
});
