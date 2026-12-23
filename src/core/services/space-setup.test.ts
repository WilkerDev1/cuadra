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
