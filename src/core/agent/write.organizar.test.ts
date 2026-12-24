// `organizar_libro` por la puerta de verdad: con dos iguales no elige, lo repetido no se crea, lo que no sabe lo pregunta,
// y lo que es de la persona no llega ni a tarjeta. Nombres inventados.
import { describe, expect, it } from 'vitest';
import { money } from '../compose.testkit';
import { EXIT } from './gateway';
import { accept, call, clean, connect, k, read, still, useWriteKit } from './write.testkit';

useWriteKit();

const ops = (...operaciones: object[]) => ({ operaciones });
const editing = async () => {
  const added = await connect('record');
  await k.cuadra.connections.startEditing(added.connection.id, { minutes: null });
  return added;
};
async function refused(key: string, operation: object, codes: number[], says: RegExp): Promise<void> {
  const same = await still();
  const reply = await call(key, 'organizar_libro', ops(operation));
  expect(codes, reply.text).toContain(reply.code);
  expect(reply.text).toMatch(says);
  expect(await k.cuadra.agentProposals.list(k.ws)).toEqual([]);
  await same();
}
async function proposed(key: string, operation: object) {
  const same = await still();
  const reply = await call(key, 'organizar_libro', ops(operation));
  expect(reply.code, reply.text).toBe(EXIT.proposed);
  await same();
  return read(reply);
}
const categories = async () => (await k.cuadra.fields.list(k.ws)).find((f) => f.role === 'category')!.options;
const balances = async () => ((await money(k)) as { accounts: unknown }).accounts;

describe('organizar_libro', () => {
  it('con Editar entra solo, con nombres, y el dinero no se mueve', async () => {
    const { key } = await editing();
    const before = await balances();
    const reply = await call(key, 'organizar_libro', ops(
      { que: 'crear_opcion', nombre: 'Jardinería', lado: 'gasto' },
      { que: 'cambiar_cuenta', cuenta: 'caja', nombre: 'Gaveta' },
      { que: 'guardar_vista', nombre: 'Lo del banco', cuentas: ['banco'], tipos: ['salida'] },
    ));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect((await categories()).find((o) => o.label === 'Jardinería')).toMatchObject({ appliesTo: 'out' });
    expect((await k.cuadra.accounts.list(k.ws)).map((a) => a.name)).toEqual(['Gaveta', 'Banco', 'Tarjeta de crédito']);
    expect((await k.cuadra.views.list(k.ws, 'filter')).find((v) => v.name === 'Lo del banco')!.recipe.filter).toMatchObject({ accountIds: [k.acc['banco']], kinds: ['expense'] });
    expect((await balances() as unknown[][]).map((a) => a[1])).toEqual((before as unknown[][]).map((a) => a[1]));
    expect(read(reply)['notas']).toEqual([expect.stringMatching(/enseña: cuentas: ⟦Banco⟧; tipos: salidas/)]);
    await clean();
  });

  it('un saldo inicial espera siempre, y en una tarjeta es lo que se debe', async () => {
    const { key } = await editing();
    const said = await proposed(key, { que: 'crear_cuenta', nombre: 'Visa', tipo_cuenta: 'tarjeta', saldo: '1,200.00' });
    expect(said['porque']).toContain('saldo inicial');
    expect(said['notas']).toEqual([expect.stringContaining('lo que se debe'), expect.stringContaining('fecha de hoy')]);
    await accept();
    expect((await k.cuadra.accounts.list(k.ws)).find((a) => a.name === 'Visa')!.balanceMinor).toBe(-120_000);
    await clean();
  });

  it('en rojo lo es solo si se dice', async () => {
    const { key } = await editing();
    await proposed(key, { que: 'crear_cuenta', nombre: 'Sobregiro', tipo_cuenta: 'banco', saldo: '100.00', en_contra: true, fecha: '2026-06-01' });
    await accept();
    expect((await k.cuadra.accounts.list(k.ws)).find((a) => a.name === 'Sobregiro')!.balanceMinor).toBe(-10_000);
  });

  it.each<[string, object, RegExp]>([
    ['una categoría casi igual a otra', { que: 'crear_opcion', nombre: 'Electricidades', lado: 'gasto' }, /se parece a/],
    ['una cuenta casi igual a otra', { que: 'cambiar_cuenta', cuenta: 'Caja', nombre: 'Banco Dos' }, /se parece a/],
  ])('%s se marca y espera', async (_name, operation, says) => {
    const { key } = await editing();
    expect(JSON.stringify(await proposed(key, operation))).toMatch(says);
  });

  it('quitar un campo que Cuadra usa para algo espera, aunque se pueda editar', async () => {
    const used = (await k.cuadra.fields.list(k.ws)).find((f) => f.role === 'payment_method')!;
    const { key } = await editing();
    await proposed(key, { que: 'desactivar_campo', campo: used.label });
  });

  it('las opciones de otro campo se piden por su nombre', async () => {
    const fund = (await k.cuadra.fields.create({ workspaceId: k.ws, label: 'Fondo', type: 'list', options: [{ label: 'General' }] })).value.id;
    const { key } = await editing();
    const reply = await call(key, 'organizar_libro', ops({ que: 'crear_opcion', campo: 'fondo', nombre: 'Becas' }, { que: 'cambiar_opcion', campo: 'Fondo', opcion: 'General', nombre: 'Corriente' }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect((await k.cuadra.fields.list(k.ws)).find((f) => f.id === fund)!.options.map((o) => o.label).sort()).toEqual(['Becas', 'Corriente']);
    await refused(key, { que: 'crear_opcion', campo: 'Sucursal', nombre: 'Centro' }, [EXIT.missing], /Fondo/);
  });

  it('entre dos cuentas parecidas no elige, y enseña las dos', async () => {
    await k.cuadra.accounts.create({ workspaceId: k.ws, name: 'Banco Popular', type: 'bank' });
    await k.cuadra.accounts.create({ workspaceId: k.ws, name: 'Banco Reservas', type: 'bank' });
    await k.cuadra.accounts.update(k.acc['banco']!, { name: 'Corriente' });
    const { key } = await editing();
    await refused(key, { que: 'cambiar_cuenta', cuenta: 'banco', nombre: 'Otra' }, [EXIT.misspelt], /Popular.*Reservas|Reservas.*Popular/);
  });

  it('lo que ya está no se crea otra vez, y se dice cuál es', async () => {
    const { key } = await editing();
    await refused(key, { que: 'crear_cuenta', nombre: 'BANCO', tipo_cuenta: 'banco' }, [EXIT.failed], /Ya hay una cuenta.*cta_/);
    await refused(key, { que: 'crear_opcion', nombre: 'electricidad', lado: 'gasto' }, [EXIT.failed], /Ya hay una opción.*cat_/);
    await refused(key, { que: 'crear_campo', nombre: 'categoría', tipo_campo: 'texto' }, [EXIT.failed], /Ya hay un campo/);
    const old = (await k.cuadra.accounts.create({ workspaceId: k.ws, name: 'Vieja' })).value.id;
    await k.cuadra.accounts.archive(old);
    await refused(key, { que: 'crear_cuenta', nombre: 'Vieja', tipo_cuenta: 'efectivo' }, [EXIT.failed], /recuperar_cuenta/);
    await k.cuadra.fields.deactivateOption(k.cat['mercancia']!);
    await refused(key, { que: 'crear_opcion', nombre: 'Compra de mercancía', lado: 'gasto' }, [EXIT.failed], /reactivar_opcion/);
  });

  it.each<[string, object, RegExp]>([
    ['una cuenta sin decir qué es', { que: 'crear_cuenta', nombre: 'Ahorro' }, /efectivo, banco/],
    ['una cuenta sin nombre', { que: 'crear_cuenta', tipo_cuenta: 'banco' }, /nombre/],
    ['una fecha sin saldo', { que: 'crear_cuenta', nombre: 'Ahorro', tipo_cuenta: 'ahorro', fecha: '2026-06-01' }, /saldo/],
    ['un saldo inicial sin monto', { que: 'saldo_inicial', cuenta: 'Caja' }, /Con cuánto/],
    ['una categoría sin lado', { que: 'crear_opcion', nombre: 'Jardinería' }, /de gasto, de ingreso/],
    ['una lista sin opciones', { que: 'crear_campo', nombre: 'Sucursal', tipo_campo: 'lista' }, /opciones/],
    ['opciones en un campo de texto', { que: 'crear_campo', nombre: 'Sucursal', tipo_campo: 'texto', opciones: ['A'] }, /lista/],
    ['un campo sin decir qué se escribe', { que: 'crear_campo', nombre: 'Sucursal' }, /número, fecha/],
    ['una vista sin filtro', { que: 'guardar_vista', nombre: 'Algo' }, /Qué debe enseñar/],
    ['una vista que no está', { que: 'quitar_vista', vista: 'Algo' }, /ninguna vista que se llame/],
    ['una categoría que no está', { que: 'desactivar_opcion', opcion: 'Jardinería' }, /Electricidad/],
    ['un dato que no va', { que: 'recuperar_cuenta', cuenta: 'Caja', saldo: '1.00' }, /no va/],
    ['una persona como opción', { que: 'crear_opcion', campo: 'Persona', nombre: 'Alguien' }, /guardar_persona|Hay/],
    ['quitar las categorías', { que: 'desactivar_campo', campo: 'Categoría' }, /parte del libro/],
    ['cambiarle el lado a las categorías', { que: 'cambiar_campo', campo: 'Categoría', lado: 'gasto' }, /solo se le cambia el nombre/],
  ])('%s no se supone', async (_name, operation, says) => {
    const { key } = await editing();
    await refused(key, operation, [EXIT.misspelt, EXIT.missing, EXIT.failed], says);
  });

  it('archivar y borrar no están: el catálogo ni los nombra', async () => {
    const { key } = await editing();
    for (const que of ['archivar_cuenta', 'borrar_opcion', 'juntar_opciones']) {
      await refused(key, { que, cuenta: 'Caja' }, [EXIT.misspelt], /que/);
    }
  });
});
