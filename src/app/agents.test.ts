import { createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentLink, Id } from '../core';
import { createTestCuadra, type TestCuadra } from '../test/harness';
import { createOpenScreen, serveAgents } from './agents';
import { features } from './registry/collect';
import { selectDestinations } from './registry/select';

let h: TestCuadra;
let casa: Id;
beforeEach(async () => {
  h = await createTestCuadra();
  casa = (await h.cuadra.workspaces.create({ name: 'Casa', currency: { code: 'DOP', symbol: 'RD$', minorDigits: 2 } })).value.id;
});
afterEach(() => h.driver.close());

const routerAt = (path: string) => createMemoryRouter([{ path: '*', element: null }], { initialEntries: [path] });

describe('abrir una pantalla desde fuera', () => {
  it.each([
    ['inicio', ''],
    ['por-venir/fijos', '/por-venir/fijos'],
    ['Movimientos', '/movimientos'],
    ['HISTORIAL', '/historial'],
  ])('«%s» lleva a su sitio', async (asked, to) => {
    const router = routerAt('/');
    expect(await createOpenScreen(h.cuadra, () => router, features)(casa, asked)).toMatchObject({ ok: true });
    expect(router.state.location.pathname).toBe(`/e/${casa}${to}`);
  });

  it.each([
    ['Análisis', 'analysis'],
    ['control', 'control'],
    ['Cuentas', 'accounts'],
  ])('un nombre de la barra, «%s», lleva a su primera pantalla', async (asked, id) => {
    const router = routerAt('/');
    const { landing } = selectDestinations(features).find((d) => d.id === id)!;
    expect(await createOpenScreen(h.cuadra, () => router, features)(casa, asked)).toMatchObject({ ok: true });
    expect(router.state.location.pathname).toBe(`/e/${casa}/${landing.to}`);
  });

  it('una que no hay dice cuáles sí, sin las de módulos apagados', async () => {
    const router = routerAt('/');
    const open = createOpenScreen(h.cuadra, () => router, features);
    const before = await open(casa, 'facturas');
    expect(before).toMatchObject({ ok: false, why: 'unknown' });
    expect(router.state.location.pathname).toBe('/');
    const names = before.ok || before.why !== 'unknown' ? [] : before.names;
    expect(names).toContain('movimientos');
    expect(names).not.toContain('facturas');
    expect(new Set(names).size).toBe(names.length);
    await h.cuadra.settings.patchWs(casa, { modules: { invoices: true } });
    expect(await open(casa, 'facturas')).toMatchObject({ ok: true });
  });

  it('con algo a medio escribir no se mueve: la app pregunta', async () => {
    const router = routerAt('/e/x/nuevo');
    router.getBlocker('hoja', () => true);
    expect(await createOpenScreen(h.cuadra, () => router, features)(casa, 'movimientos')).toEqual({ ok: false, why: 'busy' });
    expect(router.state.location.pathname).toBe('/e/x/nuevo');
  });
});

describe('atender', () => {
  const fakeLink = () => {
    let answer: ((line: string) => Promise<string>) | null = null;
    const listen = vi.fn(async (fn: (line: string) => Promise<string>) => void (answer = fn));
    return { link: { listen } as unknown as AgentLink, listen, ask: async (line: object): Promise<unknown> => JSON.parse(await answer!(JSON.stringify({ v: 1, face: 'cli', client: null, ...line }))) };
  };

  it('sin conexiones no se abre el enlace; con la primera, sí, y contesta', async () => {
    const { link, listen, ask } = fakeLink();
    const router = routerAt('/');
    const stop = serveAgents(h.cuadra, () => router, link);
    await vi.waitFor(async () => expect(await h.cuadra.connections.list()).toEqual([]));
    expect(listen).not.toHaveBeenCalled();
    const { connection, key } = await h.cuadra.connections.add({ program: 'terminal', name: 'Terminal', spaces: [casa] });
    await vi.waitFor(() => expect(listen).toHaveBeenCalledTimes(1));
    expect(await ask({ key, ask: { do: 'open', screen: 'cuentas' } })).toMatchObject({ code: 0 });
    expect(router.state.location.pathname).toBe(`/e/${casa}/cuentas`);
    await h.cuadra.connections.remove(connection.id);
    expect(await ask({ key, ask: { do: 'status' } })).toMatchObject({ code: 5 });
    expect(listen).toHaveBeenCalledTimes(1);
    stop();
  });

  it('con una quitada también se atiende: su programa tiene que enterarse', async () => {
    const { connection } = await h.cuadra.connections.add({ program: 'claude', name: 'Claude', spaces: [casa] });
    await h.cuadra.connections.remove(connection.id);
    const { link, listen } = fakeLink();
    const stop = serveAgents(h.cuadra, () => routerAt('/'), link);
    await vi.waitFor(() => expect(listen).toHaveBeenCalledTimes(1));
    stop();
  });
});
