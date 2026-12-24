// Ayudas de PRUEBA para escribir por la puerta de verdad: el libro de `composeKit`, un gasto de antes, la puerta de las
// IA de fuera y lo que haría la persona con una tarjeta. No lo importa ningún módulo de la app.
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { agentGate } from '../../app/data/agent';
import { composeKit, dump, money, type ComposeKit } from '../compose.testkit';
import type { Grant } from '../services/connections';
import type { Id } from '../types';
import type { Gate, GateAnswer, GateRequest, OpenScreen } from './gateway';
import type { Json } from './session.testkit';

export const openScreen = vi.fn<OpenScreen>();
export let k: ComposeKit;
export let gate: Gate;
let faults: unknown[];
/** Un gasto que ya estaba antes de que nadie pidiera nada. */
export let old: Id;

/** Antes de cada prueba, un libro nuevo; después, que no haya habido ningún fallo del programa. */
export function useWriteKit(): void {
  beforeEach(async () => {
    k = await composeKit();
    old = (await k.cuadra.transactions.create({
      accountId: k.acc['caja']!, kind: 'expense', amountMinor: 40_000, date: '2026-06-18', description: 'Fundas plásticas',
      values: { [k.categoryField]: { type: 'list', optionId: k.cat['mercancia']! } },
    })).value.id;
    // El reloj de las pruebas está quieto: sin esto, lo de antes tendría la misma hora que el primer ensayo.
    k.clock.advance(60_000);
    faults = [];
    gate = agentGate({ cuadra: k.cuadra, clock: k.clock, openScreen, onFault: (e) => faults.push(e) });
    openScreen.mockReset().mockResolvedValue({ ok: true, name: 'Facturas' });
  });
  afterEach(async () => {
    await k.driver.close();
    expect(faults).toEqual([]);
  });
}

/** Con su tope puesto: este libro tiene tan poco anotado que aún no se sabe qué monto es normal en él. */
export const connect = async (grant: Grant, spaces: readonly Id[] = [k.ws]) => {
  const added = await k.cuadra.connections.add({ program: 'claude', name: 'Claude', spaces, grant });
  await k.cuadra.connections.setLimit(added.connection.id, k.ws, 100_000_00);
  return added;
};
type Mode = 'see' | 'rehearse' | 'do';
export const call = (key: string, tool: string, input: unknown, mode: Mode = 'do', more: { seen?: string; face?: GateRequest['face'] } = {}): Promise<GateAnswer> =>
  gate.answer({ key, face: more.face ?? 'mcp', client: 'prueba 1', ask: { do: 'call', tool, input, mode, ...(more.seen === undefined ? {} : { seen: more.seen }) } });
export const read = (a: GateAnswer): Json => JSON.parse(a.text) as Json;
/** La base entera, menos lo que la puerta apunta de cada llamada (qué salió y cuándo llamó). */
export const book = async () => {
  const all = await dump(k.driver);
  all['settings'] = all['settings']!.filter((r) => !String((r as { key: string }).key).startsWith('sys.connections'));
  return all;
};
export const movements = async (): Promise<number> => Number((await k.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM transactions'))!.n);
export const clean = async () => expect(await k.cuadra.integrity.verify(k.ws)).toMatchObject({ ok: true, problems: [] });
/** La referencia con la que esa conexión conoce un movimiento, buscándolo como lo buscaría ella. */
export const refOf = async (key: string, text: string, space?: string): Promise<string> =>
  /mov_[a-z2-9]{4}_\d+/.exec((await call(key, 'buscar_movimientos', { texto: text, ...(space === undefined ? {} : { espacio: space }) }, 'see')).text)![0];

/** El último grupo que entró solo, sacado de la tabla de propuestas. */
export const enteredGroup = async (): Promise<Id> =>
  (await k.driver.get<{ group_id: Id }>("SELECT group_id FROM agent_proposals WHERE status = 'entered' ORDER BY rowid DESC LIMIT 1"))!.group_id;
/** La persona acepta lo único que espera, como lo hará la tarjeta: mirar y aceptar con la huella de lo mirado. */
export async function accept(): Promise<Id> {
  const waiting = await k.cuadra.agentProposals.list(k.ws);
  expect(waiting).toHaveLength(1);
  const ids = waiting.map((p) => p.id);
  const review = await k.cuadra.agentProposals.review(ids);
  if (review.status !== 'ready') throw new Error(review.status);
  const done = await k.cuadra.agentProposals.accept(ids, review.print);
  if (done.status !== 'accepted') throw new Error(done.status);
  expect((await k.cuadra.agentProposals.accept(ids, review.print)).status).toBe('already');
  return done.group;
}

/** Ni el dinero ni las filas se mueven: solo puede haber nacido una tarjeta. */
export const still = async () => {
  const [sums, tables] = [await money(k), await book()];
  return async () => {
    expect(await money(k)).toEqual(sums);
    const now = await book();
    for (const name of Object.keys(tables)) if (name !== 'agent_proposals') expect(now[name], name).toEqual(tables[name]);
  };
};
