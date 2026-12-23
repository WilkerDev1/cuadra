// Lo que un espacio decide de su marco: módulos puestos, barra del móvil y tarjetas de Inicio. Viene de la plantilla
// mientras el espacio no diga otra cosa, y puede darse al crearlo.
import { afterEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';

let h: TestCuadra | undefined;
afterEach(async () => {
  await h?.driver.close();
  h = undefined;
});
const open = async () => (h = await createTestCuadra()).cuadra;

const wsSettings = async (c: TestCuadra['cuadra'], id: string) => ({
  modules: await c.settings.getWs(id, 'modules'),
  navBar: await c.settings.getWs(id, 'nav.bar'),
  homeCards: await c.settings.getWs(id, 'home.cards'),
});
const NOTHING = { modules: {}, navBar: [], homeCards: [] };

describe('ajustes del marco', () => {
  it('sin decir nada están vacíos; guardan y rechazan lo que no es', async () => {
    const c = await open();
    const ws = (await c.workspaces.create({ name: 'Taller' })).value;
    expect(await wsSettings(c, ws.id)).toEqual(NOTHING);
    expect(await c.settings.getWs(ws.id, 'modules.offered')).toEqual({});
    await c.settings.setWs(ws.id, 'modules', { invoices: true, small_spend: false });
    await c.settings.setWs(ws.id, 'modules.offered', { taxes: '2026-03-01T10:00:00.000Z' });
    await c.settings.setWs(ws.id, 'nav.bar', ['home', 'people']);
    expect(await c.settings.getWs(ws.id, 'modules')).toEqual({ invoices: true, small_spend: false });
    expect(await c.settings.getWs(ws.id, 'nav.bar')).toEqual(['home', 'people']);
    await expect(c.settings.setWs(ws.id, 'modules', { invoices: 'sí' } as never)).rejects.toMatchObject({ code: 'invalid_setting' });
    await expect(c.settings.setWs(ws.id, 'modules', ['invoices'] as never)).rejects.toMatchObject({ code: 'invalid_setting' });
    await expect(c.settings.setWs(ws.id, 'modules.offered', { taxes: 'ayer' })).rejects.toMatchObject({ code: 'invalid_setting' });
    await expect(c.settings.setWs(ws.id, 'nav.bar', ['inventario'] as never)).rejects.toMatchObject({ code: 'invalid_setting' });
  });
});

describe('al crear el espacio', () => {
  it('una plantilla de Cuadra no se copia: manda ella hasta que el espacio cambie algo', async () => {
    const c = await open();
    const ws = (await c.templates.apply('negocio', { name: 'Colmado' })).value;
    expect(await wsSettings(c, ws.id)).toEqual(NOTHING);
  });

  it('lo que decide el perfil queda en el espacio, en la misma acción que lo crea', async () => {
    const c = await open();
    const setup = { modules: { subscriptions: true, budget: false }, navBar: ['home', 'upcoming'] as const, homeCards: ['fijos', 'san'] };
    const r = await c.templates.apply('personal', { name: 'Casa', setup: { ...setup, navBar: [...setup.navBar] } });
    expect(await wsSettings(c, r.value.id)).toEqual({ modules: setup.modules, navBar: ['home', 'upcoming'], homeCards: ['fijos', 'san'] });
    expect((await c.audit.list(r.value.id, {})).items.map((e) => e.action)).toEqual(['template_apply']);
  });

  it('un perfil con algo que no es no crea el espacio', async () => {
    const c = await open();
    await expect(c.templates.apply('personal', { name: 'Casa', setup: { navBar: ['inventario'] as never } })).rejects.toMatchObject({ code: 'invalid_setting' });
    expect(await c.workspaces.list()).toHaveLength(0);
  });

  it('una plantilla de archivo trae lo suyo, y el perfil puede cambiarlo', async () => {
    const c = await open();
    const file = { ...c.templates.get('blanco'), id: 'mia', modules: ['books', 'algo_nuevo'], navBar: ['home', 'people'] as ('home' | 'people')[], homeCards: ['saldo'] };
    const plain = (await c.templates.apply(file, { name: 'Uno' })).value;
    expect(await wsSettings(c, plain.id)).toEqual({ modules: { books: true, algo_nuevo: true }, navBar: ['home', 'people'], homeCards: ['saldo'] });
    const tuned = (await c.templates.apply(file, { name: 'Dos', setup: { modules: { books: false } } })).value;
    expect((await wsSettings(c, tuned.id)).modules).toEqual({ books: false, algo_nuevo: true });
  });
});

describe('guardar el espacio como plantilla', () => {
  it('lleva la barra, las tarjetas y los módulos puestos, y vuelve igual', async () => {
    const c = await open();
    const ws = (await c.templates.apply('negocio', { name: 'Colmado', setup: { modules: { books: true, taxes: false }, homeCards: ['fiado'] } })).value;
    const file = await c.templates.exportFromWorkspace(ws.id);
    expect(file.navBar).toEqual(c.templates.get('negocio').navBar);
    expect(file).toMatchObject({ modules: ['books'], homeCards: ['fiado'] });
    // Quien exporta sabe además qué módulos estaban puestos por la plantilla.
    const full = await c.templates.exportFromWorkspace(ws.id, { modules: ['invoices', 'books'] });
    expect(full.modules).toEqual(['invoices', 'books']);
    const parsed = c.templates.parse(c.templates.serialize(full).json);
    expect(parsed.ok && parsed.value.modules).toEqual(['invoices', 'books']);
  });
});

describe('varios ajustes a la vez', () => {
  it('se leen todos con su valor por defecto y se cambian en una sola transacción', async () => {
    const c = await open();
    const ws = (await c.workspaces.create({ name: 'Taller' })).value;
    expect(await c.settings.allWs(ws.id)).toMatchObject({ modules: {}, 'nav.bar': [], 'nav.order': [], 'home.cards': [], 'capture.lastKind': 'expense' });
    expect(await c.settings.all()).toMatchObject({ theme: 'system', 'backup.reminderDays': 30 });
    const seen: string[][] = [];
    c.subscribe((e) => seen.push([...e.tables]));
    await c.settings.patchWs(ws.id, { modules: { books: true }, 'nav.bar': ['home', 'control'] });
    expect(seen).toEqual([['settings']]);
    expect(await c.settings.allWs(ws.id)).toMatchObject({ modules: { books: true }, 'nav.bar': ['home', 'control'] });
  });

  it('si uno no vale, no entra ninguno', async () => {
    const c = await open();
    const ws = (await c.workspaces.create({ name: 'Taller' })).value;
    await expect(c.settings.patchWs(ws.id, { modules: { books: true }, 'nav.order': ['inventario'] as never })).rejects.toMatchObject({ code: 'invalid_setting' });
    expect(await wsSettings(c, ws.id)).toEqual(NOTHING);
    await expect(c.settings.patchWs('no-existe', { modules: {} })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('un valor guardado que ya no cumple vuelve al de por defecto sin estropear los demás', async () => {
    const c = await open();
    const ws = (await c.workspaces.create({ name: 'Taller' })).value;
    await c.settings.patchWs(ws.id, { modules: { books: true } });
    await h!.driver.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES (?, 'nav.bar', '\"roto\"', ?)", [ws.id, '2026-06-01T10:00:00.000Z']);
    expect(await wsSettings(c, ws.id)).toEqual({ ...NOTHING, modules: { books: true } });
  });
});

describe('apagar un módulo no borra', () => {
  const withGoal = async (c: TestCuadra['cuadra']) => {
    const ws = (await c.templates.apply('personal', { name: 'Casa' })).value;
    const account = (await c.accounts.list(ws.id))[0]!;
    await c.transactions.setOpening(account.id, { direction: 'in', amountMinor: 500_00, date: '2026-06-01' });
    await c.goals.create({ workspaceId: ws.id, accountId: account.id, name: 'Nevera', initialMinor: 200_00 });
    return { ws, account };
  };

  it('lo suyo sigue contando y se dice cuánto hay', async () => {
    const c = await open();
    const { ws, account } = await withGoal(c);
    const before = await c.accounts.get(account.id);
    await c.settings.setWs(ws.id, 'modules', { goals: false });
    expect(await c.accounts.get(account.id)).toEqual(before);
    expect(await c.usage.byModule(ws.id)).toEqual({ invoices: 0, taxes: 0, books: 0, budget: 0, goals: 1, subscriptions: 0, san: 0 });
  });

  it('un tope que cambió de monto es uno, y puesto a cero ya no está', async () => {
    const c = await open();
    const ws = (await c.templates.apply('personal', { name: 'Casa' })).value;
    const option = (await c.fields.list(ws.id)).find((f) => f.role === 'category')!.options.find((o) => o.appliesTo === 'out')!;
    await c.budgets.set(ws.id, { optionId: option.id, amountMinor: 100_00, fromMonth: '2026-06' });
    await c.budgets.set(ws.id, { optionId: option.id, amountMinor: 150_00, fromMonth: '2026-07' });
    expect((await c.usage.byModule(ws.id)).budget).toBe(1);
    await c.budgets.set(ws.id, { optionId: option.id, amountMinor: 0, fromMonth: '2026-08' });
    expect((await c.usage.byModule(ws.id)).budget).toBe(0);
  });

  it('el respaldo se lleva los datos y el marco del espacio, y vuelven iguales', async () => {
    const c = await open();
    const { ws } = await withGoal(c);
    const frame = { modules: { goals: false, san: true, modulo_futuro: true }, 'nav.bar': ['home', 'people'] as ('home' | 'people')[], 'nav.order': ['home', 'people', 'movements'] as ('home' | 'people' | 'movements')[], 'home.cards': ['movements'] };
    await c.settings.patchWs(ws.id, frame);
    const file = await c.backup.export({ scope: 'workspace', workspaceId: ws.id });
    const copy = (await c.backup.importWorkspace(file.blob, ws.id)).value;
    expect(copy.id).not.toBe(ws.id);
    expect(await c.settings.allWs(copy.id)).toMatchObject(frame);
    expect((await c.usage.byModule(copy.id)).goals).toBe(1);
  });
});
