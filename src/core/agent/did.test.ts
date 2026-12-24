// Lo que la pantalla necesita saber de lo que propuso o hizo una IA: descartar tiene vuelta, y lo que entró solo espera a que
// alguien lo mire.
import { describe, expect, it } from 'vitest';
import { call, connect, enteredGroup, k, movements, useWriteKit } from './write.testkit';

useWriteKit();

const water = (monto = '1250.00') => ({ movimientos: [{ tipo: 'salida', monto, concepto: 'Botellones de agua', cuenta: 'Caja', categoria: 'Mercancía' }] });

describe('descartar', () => {
  it('se deshace: vuelve a esperar tal como estaba, y se puede aceptar', async () => {
    const { key } = await connect('propose');
    await call(key, 'anotar_movimientos', water());
    const [one] = await k.cuadra.agentProposals.list(k.ws);
    await k.cuadra.agentProposals.discard([one!.id]);
    expect(await k.cuadra.agentProposals.list(k.ws)).toEqual([]);
    await k.cuadra.agentProposals.restore([one!.id]);
    expect(await k.cuadra.agentProposals.list(k.ws)).toEqual([one]);
    expect((await k.cuadra.agentProposals.review([one!.id])).status).toBe('ready');
  });

  it('lo que ya se aceptó no vuelve a esperar', async () => {
    const { key } = await connect('propose');
    await call(key, 'anotar_movimientos', water());
    const ids = (await k.cuadra.agentProposals.list(k.ws)).map((p) => p.id);
    const seen = await k.cuadra.agentProposals.review(ids);
    if (seen.status !== 'ready') throw new Error(seen.status);
    await k.cuadra.agentProposals.accept(ids, seen.print);
    const before = await movements();
    await k.cuadra.agentProposals.restore(ids);
    expect(await k.cuadra.agentProposals.list(k.ws)).toEqual([]);
    expect(await movements()).toBe(before);
  });
});

describe('lo que hizo', () => {
  it('sale de lo más nuevo a lo más viejo, y desde donde se miró por última vez', async () => {
    const { key, connection } = await connect('record');
    await call(key, 'anotar_movimientos', water());
    const [first] = await k.cuadra.agentProposals.entered(k.ws);
    expect(first).toMatchObject({ status: 'entered', undone: false, connectionId: connection.id });
    await k.cuadra.settings.setWs(k.ws, 'agent.seenAt', { [connection.id]: first!.createdAt });
    expect(await k.cuadra.settings.getWs(k.ws, 'agent.seenAt')).toEqual({ [connection.id]: first!.createdAt });
    expect(await k.cuadra.agentProposals.entered(k.ws, { since: first!.createdAt })).toEqual([]);
    k.clock.advance(60_000);
    await call(key, 'anotar_movimientos', water('90.00'));
    expect(await k.cuadra.agentProposals.entered(k.ws, { since: first!.createdAt })).toHaveLength(1);
    expect((await k.cuadra.agentProposals.entered(k.ws)).map((e) => e.id).at(-1)).toBe(first!.id);
  });

  it('lo deshecho sigue en la lista, dicho', async () => {
    const { key } = await connect('record');
    await call(key, 'anotar_movimientos', water());
    await k.cuadra.undo.group(null, k.ws, await enteredGroup());
    expect(await k.cuadra.agentProposals.entered(k.ws)).toMatchObject([{ undone: true }]);
  });
});
