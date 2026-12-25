// El buscador con 50 000 movimientos, tecla a tecla (node:sqlite en memoria). Cada respuesta, con su cuenta total, su
// agrupado y sus cifras, tiene que caber en 100 ms de procesador medidos en calma.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { cpuNow, underLoad } from '../../test/cpu';
import { addDays } from '../dates';
import type { SqlValue } from '../ports';
import { insertSql, recordValues } from '../sql/rows';
import { buildSearchText } from '../text';
import type { Id } from '../types';
import { ledgerFixture, prng } from './ledger.fixture';

const N = 50_000;
const BUDGET_MS = 100;
const CONCEPTS = ['Luz del local', 'Agua', 'Hielo para la nevera', 'Compra de mercancía', 'Venta de la mañana', 'Venta de la tarde', 'Alquiler', 'Fundas y empaques', 'Combustible', 'Pago a suplidor', 'Compra de pan para reventa — Panadería El Buen Trigo'];

let h: TestCuadra;
let ws: Id;

beforeAll(async () => {
  h = await createTestCuadra({ today: '2026-06-15' });
  const fx = ledgerFixture(h.driver, h.ids);
  ws = await fx.workspace();
  const accounts: Id[] = [];
  for (const name of ['Caja', 'Banco', 'Ahorro', 'Tarjeta', 'Billetera']) accounts.push(await fx.account(ws, name));
  const cat = await fx.field(ws, { key: 'categoria', label: 'Categoría', type: 'list', role: 'category', options: ['Ventas', 'Compras', 'Electricidad', 'Nómina', 'Alquiler', 'Impuestos', 'Otros'] });
  const contact = await fx.field(ws, { key: 'contacto', label: 'Contacto', type: 'list', role: 'contact', options: ['Juana Pérez', ...Array.from({ length: 1_500 }, (_, i) => `Cliente ${i}`)] });
  const ref = await fx.field(ws, { key: 'ncf', label: 'NCF', type: 'text', role: 'reference' });
  const cats = Object.values(cat.opt);
  const contacts = Object.values(contact.opt);
  const rnd = prng(11);
  const int = (n: number) => Math.floor(rnd() * n);
  const seq = new Map(accounts.map((a) => [a, 0]));
  const txRows: SqlValue[][] = [];
  const valueRows: SqlValue[][] = [];
  const now = '2026-06-15T12:00:00.000Z';
  for (let i = 0; i < N; i++) {
    const account = accounts[int(5)]!;
    const s = seq.get(account)! + 1;
    seq.set(account, s);
    const id = h.ids.next();
    const kind = rnd() < 0.4 ? 'income' : 'expense';
    const description = `${CONCEPTS[int(CONCEPTS.length)]!} ${int(900)}`;
    txRows.push(
      recordValues('transactions', {
        id, workspace_id: ws, account_id: account, seq: s, kind, direction: kind === 'income' ? 'in' : 'out', amount_minor: 100 + int(600_000), date: addDays('2024-12-01', int(560)), description, notes: '',
        search_text: buildSearchText(description, ''), ...(rnd() < 0.02 ? { status: 'voided', void_reason: 'x', voided_at: now } : { status: 'active', void_reason: null, voided_at: null }), voided_with_batch: 0, batch_id: null, transfer_group_id: null, recorded_at: now, updated_at: now,
      }),
    );
    valueRows.push(recordValues('transaction_field_values', { transaction_id: id, field_id: cat.id, value_option_id: cats[int(cats.length)]! }));
    if (rnd() < 0.6) valueRows.push(recordValues('transaction_field_values', { transaction_id: id, field_id: contact.id, value_option_id: contacts[int(contacts.length)]! }));
    if (rnd() < 0.2) valueRows.push(recordValues('transaction_field_values', { transaction_id: id, field_id: ref.id, value_text: `B01${String(i).padStart(8, '0')}` }));
  }
  await h.driver.transaction(async (tx) => {
    await tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', ?)", [now]);
    await tx.runMany(insertSql('transactions'), txRows);
    await tx.runMany(insertSql('transaction_field_values'), valueRows);
    for (const [a, s] of seq) await tx.run('UPDATE accounts SET next_seq = ? WHERE id = ?', [s + 1, a]);
    await tx.run("DELETE FROM settings WHERE scope_id = '' AND key = 'sys.maintenance'");
  });
  await h.driver.exec('ANALYZE');
}, 120_000);

afterAll(async () => {
  await h?.driver.close();
});

async function time(fn: () => Promise<unknown>): Promise<number> {
  await fn(); // calentar
  const runs: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t0 = cpuNow();
    await fn();
    runs.push(cpuNow() - t0);
  }
  return runs.sort((a, b) => a - b)[1]!;
}

describe(`buscar entre ${N} movimientos`, () => {
  it('cada tecla responde en menos de 100 ms', async () => {
    const typed = ['l', 'lu', 'luz', 'luz e', 'luz enero', '2', '21', '2150', '2,150.50', 'juana', 'juana 500', 'ayer banco', 'julio', 'B0100000123', 'electricidad mayo', 'zzzz', 'zzzz yyyy 7777',
      'Compra de pan para reventa — Panadería El Buen Trigo 123'];
    const results: Array<[string, number]> = [];
    for (const text of typed) results.push([text, Math.round(await time(() => h.cuadra.search.find(ws, { text })))]);
    console.log(results.map(([t, ms]) => `«${t}» ${ms} ms`).join(' · '));
    // Sin nada que enseñar se recorre otra vez el libro para decir qué palabra sobra: es una pasada más.
    for (const [text, ms] of results) expect(ms, `«${text}»`).toBeLessThan(underLoad(text === 'zzzz yyyy 7777' ? 1.5 * BUDGET_MS : BUDGET_MS));
  }, 60_000);

  it('dibujar lo marcado no vuelve a buscar su concepto entero', async () => {
    const name = 'Compra de pan para reventa — Panadería El Buen Trigo 123';
    const ms = Math.round(await time(() => h.cuadra.search.namesakes(ws, { name, kind: 'expense', day: '2026-01-15' })));
    console.log(`dibujo ${ms} ms`);
    expect(ms).toBeLessThan(underLoad(BUDGET_MS));
  }, 60_000);

  it('la lista de Movimientos, con lo mismo escrito, no se queda atrás', async () => {
    const results: Array<[string, number]> = [];
    for (const text of ['l', 'luz', 'juana 500', 'luz enero', 'ayer banco']) results.push([text, Math.round(await time(() => h.cuadra.queries.listTransactions(ws, { filter: { text, period: { preset: 'all' } } })))]);
    console.log(results.map(([t, ms]) => `lista «${t}» ${ms} ms`).join(' · '));
    // Con su saldo de totales y su página: más que el buscador, pero sin irse de las manos.
    for (const [text, ms] of results) expect(ms, `«${text}»`).toBeLessThan(underLoad(400));
  }, 60_000);
});
