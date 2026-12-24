// Las 40 preguntas con su respuesta exacta. Las que son sumas de movimientos se comprueban además con SQL escrito aquí a
// mano, que no pasa por ningún servicio: una respuesta copiada de la propia herramienta no probaría nada.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DemoProfileId } from '../services/demo';
import { READ_TOOLS } from './coverage';
import { CASES, QUESTIONS, valueAt } from './questions.testkit';
import { openDemos, type Demos } from './session.testkit';

let demos: Demos;
beforeAll(async () => {
  demos = await openDemos();
});
afterAll(() => demos.driver.close());

describe('las 40 preguntas', () => {
  it('son 40, sin repetir, y cada herramienta contesta alguna', () => {
    expect(QUESTIONS).toHaveLength(40);
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(40);
    expect([...new Set(QUESTIONS.map((q) => q.herramienta))].sort()).toEqual([...READ_TOOLS].sort());
  });
  it.each(QUESTIONS.map((q) => [q.id, q] as const))('%s', async (_, q) => {
    const reply = await demos.ask(q.libro, q.herramienta, q.entrada);
    expect(Object.fromEntries(Object.keys(q.respuesta).map((path) => [path, valueAt(reply, path)]))).toEqual(q.respuesta);
  });
  it.each(CASES.map((c) => [`${c.herramienta} ${JSON.stringify(c.entrada)}`, c] as const))('contesta %s', async (_, c) => {
    expect(await demos.ask(c.libro, c.herramienta, c.entrada)).not.toHaveProperty('error');
  });
});

describe('las mismas cifras, sumadas a mano en la base', () => {
  const FROM = "FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.workspace_id = :ws AND t.status = 'active'";
  const has = (label: string) => `EXISTS (SELECT 1 FROM transaction_field_values v JOIN field_options o ON o.id = v.value_option_id WHERE v.transaction_id = t.id AND o.label = '${label}')`;
  const sum = (where: string) => `SELECT SUM(t.amount_minor) AS n ${FROM} AND ${where}`;
  const balance = (name: string, day: string) => `SELECT SUM(CASE t.direction WHEN 'in' THEN t.amount_minor ELSE -t.amount_minor END) AS n ${FROM} AND a.name = '${name}' AND t.date <= '${day}'`;
  // Lo que el cliente retuvo al pagar también salda la factura, aunque no entrara en ninguna cuenta.
  const kept = "COALESCE((SELECT SUM(x.amount_minor) FROM transaction_taxes x JOIN taxes k ON k.id = x.tax_id WHERE k.kind = 'withholding' AND x.transaction_id = t.id), 0)";
  const owed = (side: 'owe' | 'owed', more = '') => `SELECT SUM(CASE e.kind WHEN 'charge' THEN COALESCE(e.amount_minor, t.amount_minor) ELSE -COALESCE(e.amount_minor, t.amount_minor + ${kept}) END) AS n
    FROM debts d JOIN debt_entries e ON e.debt_id = d.id LEFT JOIN transactions t ON t.id = e.transaction_id
    WHERE d.workspace_id = :ws AND d.side = '${side}' AND d.settled_at IS NULL AND e.voided_at IS NULL AND (t.id IS NULL OR t.status = 'active') ${more}`;
  const MAY = "t.date BETWEEN '2026-05-01' AND '2026-05-31'";
  const YEAR = "t.date BETWEEN '2026-01-01' AND '2026-06-15'";
  const byHand: [id: string, path: string, sql: string][] = [
    ['me-debe-carmen', 'le_debe_a_la_persona', owed('owed', "AND d.name LIKE 'Doña Carmen%'")],
    ['me-deben-total', 'en_todo_el_libro.me_deben', owed('owed')],
    ['a-quien-debo', 'en_todo_el_libro.debo', owed('owe')],
    ['quien-no-ha-pagado', 'total', owed('owed')],
    ['en-caja', 'cuentas.filas[nombre=Caja].saldo', balance('Caja', '2026-06-15')],
    ['banco-en-mayo', 'cuentas.filas[nombre=Banco].saldo', balance('Banco', '2026-05-31')],
    ['ventas-ayer', 'entro', sum(`t.kind = 'income' AND t.date = '2026-06-14' AND ${has('Ventas')}`)],
    ['en-que-se-fue', 'salio', sum(`t.kind = 'expense' AND ${MAY}`)],
    ['en-que-se-fue', 'reparto.filas[0].salio', sum(`t.kind = 'expense' AND ${MAY} AND ${has('Compra de mercancía')}`)],
    ['mayo-contra-abril', 'periodo_anterior.entro', sum(`t.kind = 'income' AND t.date BETWEEN '2026-04-01' AND '2026-04-30' AND ${has('Ventas')}`)],
    ['pagado-a-suplidor', 'salio', sum(`t.kind = 'expense' AND ${YEAR} AND ${has('Bebidas del Valle')}`)],
    ['gasto-mas-grande', 'movimientos.filas[0].monto', `SELECT MAX(t.amount_minor) AS n ${FROM} AND t.kind = 'expense' AND t.date BETWEEN '2026-06-01' AND '2026-06-30'`],
    ['quien-pago-en-mayo', 'reparto.filas[0].entro', sum(`t.kind = 'income' AND ${MAY} AND ${has('Grupo Hotelero Costa Azul')}`)],
    ['diezmos-de-mayo', 'entro', sum(`t.kind = 'income' AND ${MAY} AND ${has('Diezmos')}`)],
    ['gasto-por-fondo', 'salio', sum(`t.kind = 'expense' AND ${YEAR}`)],
    ['gasto-por-fondo', 'reparto.filas[0].salio', sum(`t.kind = 'expense' AND ${YEAR} AND ${has('Fondo general')}`)],
  ];
  it.each(byHand)('%s: %s', async (id, path, sql) => {
    const q = QUESTIONS.find((x) => x.id === id)!;
    const row = await demos.driver.get<{ n: number }>(sql, { ws: demos.spaces[q.libro as DemoProfileId] });
    const [whole, cents] = [Math.trunc(row!.n / 100), row!.n % 100];
    expect(`${whole}.${String(cents).padStart(2, '0')} DOP`).toBe(valueAt(await demos.ask(q.libro, q.herramienta, q.entrada), path));
  });
});
