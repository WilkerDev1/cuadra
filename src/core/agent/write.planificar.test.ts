// `planificar` por la puerta de verdad: con dos iguales no elige, lo que no sabe lo pregunta, un módulo apagado lo dice, y
// lo que el libro no deja no llega ni a tarjeta. Nombres inventados.
import { beforeEach, describe, expect, it } from 'vitest';
import { money } from '../compose.testkit';
import { EXIT } from './gateway';
import { call, clean, connect, k, read, still, useWriteKit } from './write.testkit';

useWriteKit();

const ops = (...operaciones: object[]) => ({ operaciones });
const editing = async () => {
  const added = await connect('record');
  await k.cuadra.connections.startEditing(added.connection.id, { minutes: null });
  return added;
};
async function refused(key: string, input: object, code: number, says: string | RegExp): Promise<void> {
  const same = await still();
  const reply = await call(key, 'planificar', input);
  expect(reply.code, reply.text).toBe(code);
  expect(reply.text).toMatch(says);
  expect(await k.cuadra.agentProposals.list(k.ws)).toEqual([]);
  await same();
}
const on = async (modules: Record<string, boolean>) => {
  const now = (await k.cuadra.settings.allWs(k.ws)).modules;
  await k.cuadra.settings.setWs(k.ws, 'modules', { ...now, ...modules });
};
const goal = async (name: string, initialMinor = 100_000) => (await k.cuadra.goals.create({ workspaceId: k.ws, accountId: k.acc['banco']!, name, initialMinor })).value.id;

describe('planificar', () => {
  beforeEach(() => on({ goals: true, budget: true }));

  it('con Editar entra solo, con nombres, y el dinero no se mueve', async () => {
    const { key } = await editing();
    const before = (await money(k)) as { accounts: unknown };
    const reply = await call(key, 'planificar', ops({ que: 'crear_meta', nombre: 'Camioneta', cuenta: 'banco', objetivo: '1000.00', monto: '250.00' }, { que: 'tope', categoria: 'electricidad', monto: '4000.00' }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect(((await money(k)) as { accounts: unknown }).accounts).toEqual(before.accounts);
    expect((await k.cuadra.goals.list(k.ws)).map((g) => [g.name, g.savedMinor, g.targetMinor])).toEqual([['Camioneta', 25_000, 100_000]]);
    expect((await k.cuadra.budgets.month(k.ws, '2026-06')).out.rows.map((r) => [r.label, r.amountMinor])).toEqual([['Electricidad', 400_000]]);
    expect(read(reply)['notas']).toEqual([expect.stringContaining('hasta que se cambie')]);
    await clean();
  });

  it('el tope de un solo mes no sigue al siguiente', async () => {
    const { key } = await editing();
    const reply = await call(key, 'planificar', ops({ que: 'tope', categoria: 'Electricidad', monto: '4000.00', mes: '2026-07', solo_ese_mes: true }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    const caps = async (month: string) => (await k.cuadra.budgets.month(k.ws, month)).out.rows.map((r) => r.amountMinor);
    expect([await caps('2026-06'), await caps('2026-07'), await caps('2026-08')]).toEqual([[], [400_000], []]);
  });

  it('entre dos metas parecidas pregunta, y la cerrada no cuenta para apartar', async () => {
    await goal('Viaje a Puerto Plata');
    await goal('Viaje a Jarabacoa');
    const closed = await goal('Viaje');
    const { key } = await editing();
    await k.cuadra.goals.close(closed);
    await refused(key, ops({ que: 'apartar', meta: 'viaje a', monto: '1.00' }), EXIT.misspelt, /Puerto Plata.*Jarabacoa|Jarabacoa.*Puerto Plata/);
    await refused(key, ops({ que: 'apartar', meta: 'Mudanza', monto: '1.00' }), EXIT.missing, /Se llame|que se llame|Hay/);
  });

  it.each<[string, object, RegExp]>([
    ['un tope sin monto', { que: 'tope', categoria: 'Electricidad' }, /De cuánto/],
    ['un tope sin categoría', { que: 'tope', monto: '1.00' }, /categoría/],
    ['una categoría que no está', { que: 'tope', categoria: 'Jardinería', monto: '1.00' }, /Electricidad/],
    ['un mes mal escrito', { que: 'tope', categoria: 'Electricidad', monto: '1.00', mes: 'julio' }, /no es un mes/],
    ['una meta sin nombre', { que: 'crear_meta', cuenta: 'Banco' }, /nombre/],
    ['una meta sin cuenta, habiendo dos', { que: 'crear_meta', nombre: 'Camioneta' }, /En qué cuenta/],
    ['apartar en ninguna', { que: 'apartar', monto: '1.00' }, /cuál meta/],
    ['un dato que no va', { que: 'cerrar_meta', meta: 'x', monto: '1.00' }, /no va/],
    ['el corte de lo que no es tarjeta', { que: 'corte_tarjeta', cuenta: 'Banco', dia_corte: 1, dia_limite: 2 }, /cuenta/],
  ])('%s no se supone', async (_name, operation, says) => {
    const { key } = await editing();
    const same = await still();
    const reply = await call(key, 'planificar', ops(operation));
    expect([EXIT.misspelt, EXIT.missing], reply.text).toContain(reply.code);
    expect(reply.text).toMatch(says);
    await same();
  });

  it('un corte con un día imposible o a medias se pregunta', async () => {
    await k.cuadra.accounts.create({ workspaceId: k.ws, name: 'Visa', type: 'card' });
    const { key } = await editing();
    await refused(key, ops({ que: 'corte_tarjeta', cuenta: 'Visa', dia_corte: 40, dia_limite: 10 }), EXIT.misspelt, /1 al 31/);
    await refused(key, ops({ que: 'corte_tarjeta', cuenta: 'Visa', dia_corte: 20 }), EXIT.misspelt, /dia_limite/);
  });

  it('apartar más de lo que hay, o sacar más de lo metido, no llega ni a tarjeta', async () => {
    await goal('Camioneta');
    const { key } = await editing();
    for (const operation of [{ que: 'apartar', meta: 'Camioneta', monto: '99999999.00' }, { que: 'sacar', meta: 'Camioneta', monto: '5000.00' }]) {
      const same = await still();
      const reply = await call(key, 'planificar', ops(operation));
      expect(reply.code, reply.text).toBe(EXIT.failed);
      expect(await k.cuadra.agentProposals.list(k.ws)).toEqual([]);
      await same();
    }
  });

  it('quitar un tope que no hay lo dice', async () => {
    const { key } = await editing();
    await refused(key, ops({ que: 'quitar_tope', categoria: 'Electricidad' }), EXIT.failed, /ya está así/);
  });

  it('con el módulo apagado no se hace', async () => {
    await on({ goals: false, budget: false });
    const { key } = await editing();
    await refused(key, ops({ que: 'tope', categoria: 'Electricidad', monto: '1.00' }), EXIT.denied, /Presupuesto/);
    await refused(key, ops({ que: 'crear_meta', nombre: 'Camioneta', cuenta: 'Banco' }), EXIT.denied, /Metas/);
  });
});
