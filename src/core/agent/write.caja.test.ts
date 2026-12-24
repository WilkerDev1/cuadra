// `contar_caja` por la puerta de verdad: un conteo no se retira y por eso siempre espera; si no cuadra, se pregunta qué
// hacer; lo que se ajusta o se vende se deshace, y el conteo queda dicho en el historial. Nombres inventados.
import { describe, expect, it } from 'vitest';
import { money } from '../compose.testkit';
import { EXIT } from './gateway';
import { accept, call, clean, connect, gate, k, read, still, useWriteKit } from './write.testkit';

useWriteKit();

const editing = async () => {
  const added = await connect('record');
  await k.cuadra.connections.startEditing(added.connection.id, { minutes: null });
  return added;
};
const inBox = async () => (await k.cuadra.cash.expected(k.acc['caja']!)).expectedMinor;
const text = (minor: number) => (minor / 100).toFixed(2);
/** Lo que dice el libro más `delta`, como lo escribiría el modelo. */
const off = async (delta: number) => text((await inBox()) + delta);
const counts = () => k.cuadra.cash.list(k.ws);
/** Propone, la persona acepta, y devuelve el grupo para deshacerlo. */
async function accepted(key: string, input: object): Promise<string> {
  const reply = await call(key, 'contar_caja', input);
  expect(reply.code, reply.text).toBe(EXIT.proposed);
  expect(reply.text).toContain('NO está anotado');
  expect(await counts()).toEqual([]);
  const group = await accept();
  await clean();
  return group;
}
async function refused(key: string, input: object, says: RegExp): Promise<void> {
  const same = await still();
  const reply = await call(key, 'contar_caja', input);
  expect([EXIT.misspelt, EXIT.missing, EXIT.failed], reply.text).toContain(reply.code);
  expect(reply.text).toMatch(says);
  expect(await k.cuadra.agentProposals.list(k.ws)).toEqual([]);
  await same();
}

describe('contar_caja', () => {
  it('no hay permiso con el que un conteo entre sin que la persona lo mire', async () => {
    for (const [i, level] of (['record', 'edit'] as const).entries()) {
      const { key } = level === 'edit' ? await editing() : await connect('record');
      const reply = await call(key, 'contar_caja', { contado: await off(-10_000 - i), si_no_cuadra: 'ajustar' });
      expect(reply.code, reply.text).toBe(EXIT.proposed);
      expect(reply.text).toMatch(/un conteo no se retira/i);
    }
    expect(await counts()).toEqual([]);
  });

  it('el que cuadra queda contado, sin movimientos, y no hay nada que deshacer', async () => {
    const { key } = await editing();
    const before = await money(k);
    const group = await accepted(key, { contado: await off(0) });
    expect(await counts()).toMatchObject([{ differenceMinor: 0, adjustmentTransactionId: null }]);
    expect(await money(k)).toEqual(before);
    expect(await k.cuadra.undo.outlook(k.ws, group)).toMatchObject({ can: false });
  });

  it('lo ajustado se deshace con los mismos saldos e informes, y el conteo se queda', async () => {
    const { key } = await editing();
    const before = await money(k);
    const group = await accepted(key, { contado: await off(-2_500), si_no_cuadra: 'ajustar', nota: 'Conté dos veces' });
    expect(await counts()).toMatchObject([{ differenceMinor: -2_500, note: 'Conté dos veces' }]);
    k.clock.advance(60_000);
    expect((await k.cuadra.undo.group(null, k.ws, group)).status).toBe('undone');
    expect(await money(k)).toEqual(before);
    expect(await counts()).toHaveLength(1);
    await clean();
  });

  it('lo que sobra se puede anotar como venta de hoy, con lo vendido por otra cuenta', async () => {
    const { key } = await editing();
    const before = await money(k);
    const group = await accepted(key, { contado: await off(70_000), si_no_cuadra: 'venta', otras_ventas: { cuenta: 'Banco', monto: '1200.00' } });
    const sales = await k.driver.all("SELECT amount_minor, description, date FROM transactions WHERE description = 'Venta del día' ORDER BY amount_minor");
    expect(sales).toMatchObject([{ amount_minor: 70_000, date: '2026-06-30' }, { amount_minor: 120_000, date: '2026-06-30' }]);
    expect(await counts()).toMatchObject([{ differenceMinor: 0, mode: 'day_sales' }]);
    k.clock.advance(60_000);
    expect((await k.cuadra.undo.group(null, k.ws, group)).status).toBe('undone');
    expect(await money(k)).toEqual(before);
    await clean();
  });

  it('dejar la diferencia la anota sin tocar el dinero', async () => {
    const { key } = await editing();
    const before = await money(k);
    await accepted(key, { contado: await off(-300), si_no_cuadra: 'dejar' });
    expect(await counts()).toMatchObject([{ differenceMinor: -300, adjustmentTransactionId: null }]);
    expect(await money(k)).toEqual(before);
  });

  it('con billetes y monedas suma la app', async () => {
    const { key } = await editing();
    const expected = await inBox();
    const thousands = Math.floor(expected / 100_000);
    const rest = expected - thousands * 100_000;
    const pieces = [{ valor: '1000', cantidad: thousands }, ...(rest === 0 ? [] : [{ valor: text(rest), cantidad: 1 }])];
    await accepted(key, { piezas: pieces });
    expect(await counts()).toMatchObject([{ countedMinor: expected, differenceMinor: 0 }]);
  });

  it('si no cuadra y no se dijo qué hacer, pregunta cuánto falta y qué se quiere', async () => {
    const { key } = await editing();
    await refused(key, { contado: await off(-10_000) }, /Faltan 100\.00 DOP.*dejar.*ajustar/);
    await refused(key, { contado: await off(10_000) }, /Sobran 100\.00 DOP.*dejar.*ajustar.*venta/);
  });

  it('dice qué movimiento explicaría la diferencia', async () => {
    const { key } = await editing();
    for (let i = 0; i < 2; i++) {
      await k.cuadra.transactions.create({ accountId: k.acc['caja']!, kind: 'expense', amountMinor: 8_800, date: '2026-06-30', description: 'Agua', values: {} });
      k.clock.advance(1_000);
    }
    await refused(key, { contado: await off(8_800) }, /anotado dos veces.*Agua.*mov_[a-z2-9]{4}_\d+/);
  });

  it.each<[string, object, RegExp]>([
    ['sin decir cuánto hay', {}, /contado.*piezas|Cuánto/],
    ['un monto que no lo es', { contado: 'mucho' }, /no es un monto/],
    ['un monto negativo', { contado: '-1' }, /contado/],
    ['otra moneda', { contado: 'US$ 20' }, /no convierte monedas/],
    ['una cuenta de banco', { cuenta: 'Banco', contado: '10' }, /no es de efectivo/],
    ['una cuenta que no hay', { cuenta: 'Caja chica del sótano', contado: '10' }, /No hay/],
    ['el total y las piezas no dicen lo mismo', { contado: '900.00', piezas: [{ valor: '500', cantidad: 1 }] }, /piezas suman 500\.00/],
    ['otras ventas sin anotar la venta', { contado: '10', si_no_cuadra: 'dejar', otras_ventas: { cuenta: 'Banco', monto: '5.00' } }, /otras_ventas/],
    ['falta dinero y se pide venta', { contado: '10', si_no_cuadra: 'venta' }, /no hay venta/],
    ['categoría sin ajuste', { contado: '10', si_no_cuadra: 'dejar', categoria: 'Electricidad' }, /categoria/],
  ])('no anota %s', async (_name, input, says) => {
    const { key } = await editing();
    await refused(key, input, says);
  });

  it('con dos cajas pregunta cuál', async () => {
    await k.cuadra.accounts.create({ workspaceId: k.ws, name: 'Caja del mostrador', type: 'cash' });
    k.clock.advance(60_000);
    const { key } = await editing();
    await refused(key, { contado: '10' }, /Cuál caja.*Caja del mostrador/);
  });

  it('solo leer: ni se le ofrece', async () => {
    const { key } = await connect('read');
    const offered = (await gate.answer({ key, face: 'mcp', client: null, ask: { do: 'tools' } })).tools!.map((t) => t.name);
    expect(offered).not.toContain('contar_caja');
    expect((await call(key, 'contar_caja', { contado: '10' })).code).toBe(EXIT.denied);
  });

  it('dice que la caja ya se contó hoy', async () => {
    const { key } = await editing();
    await k.cuadra.cash.count({ accountId: k.acc['caja']!, countedMinor: await inBox() });
    k.clock.advance(60_000);
    const reply = await call(key, 'contar_caja', { contado: await off(0) });
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    expect(read(reply)['notas']).toEqual(expect.arrayContaining([expect.stringContaining('ya se contó')]));
  });
});
