// `facturar` por la puerta de verdad: solo quedan borradores, el precio no se inventa, el impuesto de costumbre se dice, y
// emitir no está. Nombres inventados.
import { beforeEach, describe, expect, it } from 'vitest';
import { money } from '../compose.testkit';
import { EXIT } from './gateway';
import { call, clean, connect, enteredGroup, gate, k, read, still, useWriteKit } from './write.testkit';

useWriteKit();

const ops = (...operaciones: object[]) => ({ operaciones });
const editing = async () => {
  const added = await connect('record');
  await k.cuadra.connections.startEditing(added.connection.id, { minutes: null });
  return added;
};
const on = async (invoices: boolean) => {
  const { modules } = await k.cuadra.settings.allWs(k.ws);
  await k.cuadra.settings.setWs(k.ws, 'modules', { ...modules, invoices });
};
const draft = async (more: { kind?: 'invoice' | 'quote'; price?: number; tax?: boolean } = {}) =>
  (await k.cuadra.invoices.create({ workspaceId: k.ws, kind: more.kind ?? 'invoice', contactId: k.friend, lines: [{ description: 'Instalación', unitPriceMinor: more.price ?? 100_000, ...(more.tax === true ? { taxId: k.tax['itbis_18']! } : {}) }] })).value.id;
const all = async () => (await k.cuadra.invoices.list(k.ws, { limit: 50 })).items;
const line = { descripcion: 'Instalación', precio: '1000.00' };
async function refused(key: string, operation: object, says: RegExp): Promise<void> {
  const same = await still();
  const reply = await call(key, 'facturar', ops(operation));
  expect([EXIT.misspelt, EXIT.missing, EXIT.failed], reply.text).toContain(reply.code);
  expect(reply.text).toMatch(says);
  expect(await k.cuadra.agentProposals.list(k.ws)).toEqual([]);
  await same();
}

describe('facturar', () => {
  beforeEach(() => on(true));

  it('con el módulo apagado ni se ofrece ni corre', async () => {
    await on(false);
    const { key } = await editing();
    const offered = (await gate.answer({ key, face: 'mcp', client: null, ask: { do: 'tools' } })).tools!.map((t) => t.name);
    expect(offered).not.toContain('facturar');
    const reply = await call(key, 'facturar', ops({ que: 'crear', cliente: 'Yudelka Ejemplo', lineas: [line] }));
    expect([reply.code, read(reply)['error']]).toEqual([EXIT.denied, 'modulo_apagado']);
  });

  it('con Editar el borrador entra, no se debe nada y deshacerlo lo descarta', async () => {
    const { key } = await editing();
    const before = await money(k);
    const reply = await call(key, 'facturar', ops({ que: 'crear', cliente: 'yudelka', lineas: [{ ...line, cantidad: '2.5', descuento_porciento: '10' }] }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect((await all()).map((i) => [i.status, i.totalMinor, i.number])).toEqual([['draft', 225_000, null]]);
    expect(read(reply)['notas']).toEqual(expect.arrayContaining([expect.stringContaining('Quedan en borrador'), expect.stringContaining('suma 2250.00 DOP')]));
    expect(await money(k)).toEqual(before);
    await clean();
    k.clock.advance(60_000);
    expect((await k.cuadra.undo.group(null, k.ws, await enteredGroup())).status).toBe('undone');
    expect(await all()).toEqual([]);
    await clean();
  });

  it('el impuesto de las otras veces se usa y se dice; si no lleva, no', async () => {
    await k.cuadra.invoices.issue(await draft({ tax: true }));
    k.clock.advance(60_000);
    const { key } = await editing();
    const usual = await call(key, 'facturar', ops({ que: 'crear', cliente: 'Yudelka', lineas: [line] }));
    expect(usual.code, usual.text).toBe(EXIT.done);
    expect(usual.text).toContain('como las otras veces');
    expect((await all()).find((i) => i.status === 'draft')).toMatchObject({ totalMinor: 118_000 });
    const without = await call(key, 'facturar', ops({ que: 'crear', tipo: 'cotizacion', cliente: 'Yudelka', lineas: [{ ...line, sin_itbis: true }] }));
    expect(without.code, without.text).toBe(EXIT.done);
    expect((await all()).find((i) => i.kind === 'quote')).toMatchObject({ totalMinor: 100_000 });
  });

  it('al cambiar un borrador cada línea conserva su impuesto, y deshacer lo deja como estaba', async () => {
    const id = await draft({ tax: true });
    const was = await k.cuadra.invoices.get(id);
    k.clock.advance(60_000);
    const { key } = await editing();
    const reply = await call(key, 'facturar', ops({ que: 'cambiar', factura: 'Yudelka', lineas: [{ descripcion: 'instalación', precio: '2000.00' }] }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect((await k.cuadra.invoices.get(id)).totalMinor).toBe(236_000);
    k.clock.advance(60_000);
    await k.cuadra.undo.group(null, k.ws, await enteredGroup());
    const back = await k.cuadra.invoices.get(id);
    expect([back.lines.map((l) => [l.description, l.unitPriceMinor, l.taxId, l.totalMinor]), back.dueDate, back.notes]).toEqual([was.lines.map((l) => [l.description, l.unitPriceMinor, l.taxId, l.totalMinor]), was.dueDate, was.notes]);
    await clean();
  });

  it('sin precio se pregunta, con el de la última vez a la vista', async () => {
    await draft({ price: 75_000 });
    const { key } = await editing();
    await refused(key, { que: 'crear', cliente: 'Yudelka', lineas: [{ descripcion: 'Instalación' }] }, /La última vez.*750\.00 DOP/);
    await refused(key, { que: 'crear', cliente: 'Yudelka', lineas: [{ descripcion: 'Pintura' }] }, /A cuánto es/);
  });

  it.each<[string, object, RegExp]>([
    ['una cantidad rara', { que: 'crear', cliente: 'Yudelka', lineas: [{ ...line, cantidad: 'dos' }] }, /cantidad/],
    ['dos descuentos', { que: 'crear', cliente: 'Yudelka', lineas: [{ ...line, descuento: '1.00', descuento_porciento: '1' }] }, /no los dos/],
    ['un impuesto que no está', { que: 'crear', cliente: 'Yudelka', lineas: [{ ...line, impuesto: 'Lujo' }] }, /ITBIS/],
    ['sin cliente ni líneas', { que: 'crear' }, /nombre de quién/],
    ['un cliente que no está', { que: 'crear', cliente: 'Doña Nadie', lineas: [line] }, /crear_persona/],
    ['un comprobante mal escrito', { que: 'crear', cliente: 'Yudelka', ncf: 'B99', lineas: [line] }, /comprobante|NCF/i],
    ['cambiar lo que no está', { que: 'cambiar', factura: 'Nadie', nota: 'x' }, /borrador/],
    ['una nota de crédito de un borrador', { que: 'nota_de_credito', factura: 'Yudelka' }, /emitida/],
  ])('%s no se supone', async (_name, operation, says) => {
    await draft();
    const { key } = await editing();
    await refused(key, operation, says);
  });

  it('entre dos borradores del mismo cliente no elige', async () => {
    await draft({ price: 10_000 });
    await draft({ price: 20_000 });
    const { key } = await editing();
    await refused(key, { que: 'cambiar', factura: 'Yudelka', nota: 'x' }, /100\.00 DOP.*fac_.*200\.00 DOP|200\.00 DOP.*fac_.*100\.00 DOP/);
  });

  it('lo emitido no se cambia, y una cotización se factura una sola vez', async () => {
    const quote = await draft({ kind: 'quote' });
    await k.cuadra.invoices.issue(quote);
    k.clock.advance(60_000);
    const { key } = await editing();
    await refused(key, { que: 'cambiar', factura: '1', nota: 'x' }, /borrador/);
    const first = await call(key, 'facturar', ops({ que: 'desde_cotizacion', factura: '1' }));
    expect(first.code, first.text).toBe(EXIT.done);
    k.clock.advance(60_000);
    const again = await call(key, 'facturar', { ...ops({ que: 'desde_cotizacion', factura: 'Yudelka' }) });
    expect([again.code, again.text.includes('ya tiene su factura')], again.text).toEqual([EXIT.failed, true]);
  });

  it('emitir, anular, cobrar y descartar no están', async () => {
    const { key } = await editing();
    for (const que of ['emitir', 'anular', 'cobrar', 'descartar']) await refused(key, { que, factura: '1' }, /que/);
  });
});
