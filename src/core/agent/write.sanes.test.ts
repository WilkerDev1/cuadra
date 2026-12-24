// `sanes` por la puerta de verdad: el trato no se supone, la cuota es la del san, cobrar antes de tiempo y dar algo por
// perdido esperan, y nada de esto es gasto ni ingreso. Nombres inventados.
import { beforeEach, describe, expect, it } from 'vitest';
import { money } from '../compose.testkit';
import { EXIT } from './gateway';
import { accept, call, clean, connect, gate, k, read, still, useWriteKit } from './write.testkit';

useWriteKit();

const ops = (...operaciones: object[]) => ({ operaciones });
const editing = async () => {
  const added = await connect('record');
  await k.cuadra.connections.startEditing(added.connection.id, { minutes: null });
  return added;
};
const on = async (san: boolean) => {
  const { modules } = await k.cuadra.settings.allWs(k.ws);
  await k.cuadra.settings.setWs(k.ws, 'modules', { ...modules, san });
};
const san = async (name = 'San del mercado', more: { mine?: number[]; startDate?: string; organizer?: boolean } = {}) =>
  (await k.cuadra.sans.create({ workspaceId: k.ws, name, quotaMinor: 200_000, numbers: 10, mine: more.mine ?? [3], freq: 'month', startDate: more.startDate ?? '2026-07-15', accountId: k.acc['banco']!, organizer: more.organizer ?? false })).value.id;
const spent = async () => (await k.driver.all("SELECT id, kind, amount_minor FROM transactions WHERE kind IN ('income', 'expense') AND status = 'active' ORDER BY id"));
async function refused(key: string, operation: object, says: RegExp): Promise<void> {
  const same = await still();
  const reply = await call(key, 'sanes', ops(operation));
  expect([EXIT.misspelt, EXIT.missing, EXIT.failed], reply.text).toContain(reply.code);
  expect(reply.text).toMatch(says);
  expect(await k.cuadra.agentProposals.list(k.ws)).toEqual([]);
  await same();
}
const nuevo = { que: 'crear', nombre: 'San nuevo', cuota: '500.00', numeros: 6, mis_numeros: [4], cada: 'semana', desde: '2026-07-06', cuenta: 'Banco' };

describe('sanes', () => {
  beforeEach(() => on(true));

  it('con el módulo apagado ni se ofrece ni corre', async () => {
    await on(false);
    const { key } = await editing();
    const offered = (await gate.answer({ key, face: 'mcp', client: null, ask: { do: 'tools' } })).tools!.map((t) => t.name);
    expect(offered).not.toContain('sanes');
    const reply = await call(key, 'sanes', ops(nuevo));
    expect([reply.code, read(reply)['error']]).toEqual([EXIT.denied, 'modulo_apagado']);
  });

  it('con Editar se crea y se pone la cuota, y no es gasto ni ingreso', async () => {
    const { key } = await editing();
    const before = await spent();
    const made = await call(key, 'sanes', ops(nuevo));
    expect(made.code, made.text).toBe(EXIT.done);
    expect(read(made)['notas']).toEqual([expect.stringContaining('cuenta aparte'), expect.stringMatching(/cuota 500\.00 DOP, mano 3000\.00 DOP/)]);
    const put = await call(key, 'sanes', ops({ que: 'poner', san: 'san nuevo' }));
    expect(put.code, put.text).toBe(EXIT.done);
    expect((await k.cuadra.sans.list(k.ws))[0]!.state).toMatchObject({ putMinor: 50_000, owedMinor: 50_000 });
    expect(await spent()).toEqual(before);
    await clean();
  });

  it('el que uno solo organiza no lleva cuenta ni mueve dinero', async () => {
    const { key } = await editing();
    const before = await money(k);
    const reply = await call(key, 'sanes', ops({ que: 'crear', nombre: 'San del barrio', cuota: '100.00', numeros: 4, organizo: true, cada: 'semana', desde: '2026-07-06', participantes: [{ numero: 1, nombre: 'Ana' }] }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect((await k.cuadra.sans.list(k.ws))[0]).toMatchObject({ accountId: null, organizer: true });
    expect(await money(k)).toEqual(before);
  });

  it('entre dos parecidos no elige, y enseña los dos', async () => {
    await san('San de la tienda');
    await san('San de la oficina');
    const { key } = await editing();
    await refused(key, { que: 'poner', san: 'san de la' }, /tienda.*oficina|oficina.*tienda/);
  });

  it.each<[string, object, RegExp]>([
    ['sin cuota', { ...nuevo, cuota: undefined }, /cuota/],
    ['sin números', { ...nuevo, numeros: undefined }, /Cuántos números/],
    ['sin mi número', { ...nuevo, mis_numeros: undefined }, /organizo: true/],
    ['sin decir cada cuánto', { ...nuevo, cada: undefined }, /Cada cuánto/],
    ['sin primera fecha', { ...nuevo, desde: undefined }, /primera ronda/],
    ['sin saber de qué cuenta', { ...nuevo, cuenta: undefined }, /De qué cuenta/],
    ['que ya empezó, sin decir cuántas rondas van', { ...nuevo, desde: '2026-06-01' }, /ya pasaron 5 rondas/],
    ['con un número que no existe', { ...nuevo, mis_numeros: [9] }, /no vale/],
    ['de quien no está', { ...nuevo, quien_lleva: 'Doña Nadie' }, /Yudelka|Suplidora/],
  ])('un san %s no se supone', async (_name, operation, says) => {
    const { key } = await editing();
    await refused(key, JSON.parse(JSON.stringify(operation)) as object, says);
  });

  it('la cuota es la del san: otra cifra se dice', async () => {
    await san();
    const { key } = await editing();
    await refused(key, { que: 'poner', san: 'San del mercado', monto: '2500.00' }, /2000\.00 DOP, no de 2500\.00/);
  });

  it('cobrar antes de que toque la mano espera, aunque se pueda editar', async () => {
    await san();
    const { key } = await editing();
    const same = await still();
    const reply = await call(key, 'sanes', ops({ que: 'cobrar', san: 'San del mercado' }));
    expect([reply.code, JSON.stringify(read(reply)['marcado'])], reply.text).toEqual([EXIT.proposed, expect.stringContaining('aún no llega')]);
    await same();
  });

  it('con dinero dentro no se cierra sin que se diga; al darlo por perdido espera', async () => {
    const id = await san();
    await k.cuadra.sans.put(id);
    const { key } = await editing();
    await refused(key, { que: 'cerrar', san: 'San del mercado' }, /te deben 2000\.00 DOP/);
    const same = await still();
    const reply = await call(key, 'sanes', ops({ que: 'cerrar', san: 'San del mercado', dar_por_perdido: true }));
    expect([reply.code, read(reply)['porque']], reply.text).toEqual([EXIT.proposed, expect.stringContaining('sin que entre dinero')]);
    await same();
    await accept();
    expect(await k.cuadra.sans.list(k.ws)).toEqual([]);
    await clean();
  });

  it('lo mío no se marca a mano, y quién puso es solo del que organizo', async () => {
    await san('San mío', { organizer: true });
    await san('San ajeno');
    const { key } = await editing();
    await refused(key, { que: 'marcar_pago', san: 'San mío', ronda: 1, numero: 3 }, /es tuyo/);
    await refused(key, { que: 'marcar_pago', san: 'San ajeno', ronda: 1, numero: 2 }, /no lo organizas/);
    await refused(key, { que: 'marcar_pago', san: 'San mío', ronda: 99, numero: 2 }, /del 1 al 10/);
  });

  it('la cuota y los números no se cambian', async () => {
    await san();
    const { key } = await editing();
    await refused(key, { que: 'cambiar', san: 'San del mercado', cuota: '1.00' }, /no va/);
    await refused(key, { que: 'cambiar', san: 'San del mercado' }, /no se cambian/);
  });

  it('otro con casi el mismo nombre se marca', async () => {
    await san();
    const { key } = await editing();
    const reply = await call(key, 'sanes', ops({ ...nuevo, nombre: 'San del mercado' }));
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    expect(reply.text).toContain('Ya hay un san');
  });
});
