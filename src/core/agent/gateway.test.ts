// Lo que no puede pasar por muchas vueltas que le dé una IA de fuera: llevarse algo con Cuadra bloqueada o prestada, ver
// un espacio que no se le dio (o enterarse de que existe), o que salga algo sin quedar apuntado.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentGate } from '../../app/data/agent';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { ConnectionsService } from '../services/connections';
import type { Id } from '../types';
import { READ_TOOLS } from './coverage';
import { EXIT, type Gate, type GateAnswer, type GateRequest, type OpenScreen } from './gateway';
import type { Json } from './session.testkit';
import { buscar } from './tools/buscar';

const PASSWORD = 'una-clave-larga';
const currency = { code: 'DOP', symbol: 'RD$', minorDigits: 2 } as const;
let t: TestCuadra;
let gate: Gate;
let casa: Id;
let secreto: Id;
const openScreen = vi.fn<OpenScreen>();

/** Un espacio con su cuenta y un movimiento, todos con su nombre dentro. */
async function book(name: string): Promise<Id> {
  const ws = (await t.cuadra.workspaces.create({ name, currency })).value.id;
  const account = (await t.cuadra.accounts.create({ workspaceId: ws, name: `Caja ${name}`, type: 'cash' })).value.id;
  await t.cuadra.transactions.create({ accountId: account, kind: 'income', amountMinor: 12_345, date: '2026-06-10', description: `Venta ${name}`, values: {} });
  return ws;
}
const newGate = (connections: ConnectionsService = t.cuadra.connections): Gate =>
  agentGate({ cuadra: { ...t.cuadra, connections }, clock: t.clock, openScreen, onFault: (e) => faults.push(e) });
let faults: unknown[];

beforeEach(async () => {
  t = await createTestCuadra();
  casa = await book('Casa');
  secreto = await book('Zafiro');
  faults = [];
  gate = newGate();
  openScreen.mockReset().mockResolvedValue({ ok: true, name: 'Movimientos' });
});
afterEach(async () => {
  await t.driver.close();
  expect(faults).toEqual([]);
});

const connect = async (...spaces: Id[]) => t.cuadra.connections.add({ program: 'claude', name: 'Claude', spaces });
const ask = (key: string, what: GateRequest['ask'], face: GateRequest['face'] = 'mcp') => gate.answer({ key, face, client: 'prueba 1', ask: what });
const call = (key: string, tool: string, input: unknown = {}, face: GateRequest['face'] = 'mcp') => ask(key, { do: 'call', tool, input }, face);
const read = (a: GateAnswer): Json => JSON.parse(a.text) as Json;
const LOOK = buscar.name;
const EVERYTHING: GateRequest['ask'][] = [
  { do: 'status' }, { do: 'tools' }, { do: 'open', screen: 'movimientos' }, { do: 'open', screen: 'movimientos', space: 'Casa' },
  ...READ_TOOLS.map((tool) => ({ do: 'call', tool, input: {} }) as const), { do: 'call', tool: 'no_existe', input: {} },
];

describe('bloqueada o prestada', () => {
  const nothing = async (key: string) => {
    for (const what of EVERYTHING) {
      const a = await ask(key, what);
      expect(a.code, JSON.stringify(what)).toBe(EXIT.locked);
      expect(a.tools).toBeUndefined();
      expect(read(a)).toEqual({ error: 'bloqueada', mensaje: expect.stringMatching(/^Cuadra está bloqueada\./) as string });
    }
    expect(openScreen).not.toHaveBeenCalled();
  };

  it('bloqueada: ni un dato ni el nombre de un espacio, y en cuanto se abre contesta', async () => {
    const { connection, key } = await connect(casa, secreto);
    await t.cuadra.auth.setup({ profileName: 'Ana', password: PASSWORD });
    expect((await call(key, LOOK, { espacio: 'Casa' })).code).toBe(EXIT.done);
    t.cuadra.auth.lock();
    await nothing(key);
    expect(await t.cuadra.connections.outgoing(connection.id)).toHaveLength(1);
    await t.cuadra.auth.unlock(PASSWORD);
    expect((await call(key, LOOK, { espacio: 'Casa' })).code).toBe(EXIT.done);
  });

  it('prestada: lo mismo que bloqueada', async () => {
    const { key } = await connect(casa);
    await t.cuadra.auth.lend({ workspaceId: casa, pin: '1234' });
    await nothing(key);
    await t.cuadra.auth.takeBack({ pin: '1234' });
    expect((await call(key, LOOK)).code).toBe(EXIT.done);
  });

  it('pasado el tiempo sin tocarla se bloquea, aunque una IA no pare de preguntar', async () => {
    const { key } = await connect(casa);
    await t.cuadra.auth.setup({ profileName: 'Ana', password: PASSWORD });
    await t.cuadra.auth.setAutoLock(5);
    for (let i = 0; i < 4; i++) {
      t.clock.advance(60_000);
      expect((await call(key, LOOK)).code).toBe(EXIT.done);
    }
    t.clock.advance(60_000);
    expect((await call(key, LOOK)).code).toBe(EXIT.locked);
  });

  it('si se bloquea mientras contestaba, no sale', async () => {
    const { key } = await connect(casa);
    await t.cuadra.auth.setup({ profileName: 'Ana', password: PASSWORD });
    gate = newGate({ ...t.cuadra.connections, record: async (...args) => (t.cuadra.auth.lock(), t.cuadra.connections.record(...args)) });
    for (const what of [{ do: 'status' }, { do: 'call', tool: LOOK, input: {} }] as const) {
      expect((await ask(key, what)).text).not.toContain('Casa');
      await t.cuadra.auth.unlock(PASSWORD);
    }
  });
});

describe('de quién es la clave', () => {
  it('sin clave o con una que no es: no se le dice nada, ni que está bloqueada', async () => {
    await t.cuadra.auth.setup({ profileName: 'Ana', password: PASSWORD });
    t.cuadra.auth.lock();
    for (const key of ['', 'x', `cuadra_${'A'.repeat(43)}`]) for (const what of EVERYTHING) expect(read(await ask(key, what))['error']).toBe('sin_conexion');
  });

  it('quitar corta al instante, también lo que estaba a medias', async () => {
    const { connection, key } = await connect(casa);
    expect((await call(key, LOOK)).code).toBe(EXIT.done);
    let removed = false;
    gate = newGate({
      ...t.cuadra.connections,
      record: async (...args) => {
        if (!removed) await t.cuadra.connections.remove(connection.id);
        removed = true;
        return t.cuadra.connections.record(...args);
      },
    });
    for (const what of [{ do: 'call', tool: LOOK, input: {} } as const, ...EVERYTHING]) {
      const a = await ask(key, what);
      expect(a.code).toBe(EXIT.denied);
      expect(read(a)).toMatchObject({ error: 'conexion_quitada', mensaje: expect.stringContaining('se quitó en Cuadra') as string });
    }
    expect(await t.cuadra.connections.outgoing(connection.id)).toHaveLength(1);
  });

  it('cada una lleva su cuenta: la referencia de una no vale en la otra', async () => {
    const one = await connect(casa);
    const two = await connect(casa);
    expect((await call(one.key, LOOK)).text).toContain('mov_1');
    expect((await call(two.key, LOOK, { movimiento: 'mov_1' })).code).toBe(EXIT.missing);
  });
});

describe('un espacio que no se le dio', () => {
  it('no se nombra ni se confirma: contesta igual que por uno inventado', async () => {
    const { key } = await connect(casa);
    const said: string[] = [];
    for (const what of EVERYTHING) {
      const a = await ask(key, what);
      said.push(a.text, JSON.stringify(a.tools ?? ''));
    }
    expect(said.join()).not.toMatch(/Zafiro/);
    for (const [name, other] of [['Zafiro', 'Zircón'], [secreto, '00000000-0000-7000-8000-000000000000'], ['esp_2', 'esp_9']]) {
      for (const make of [(espacio: string) => ({ do: 'call', tool: LOOK, input: { espacio } }) as const, (space: string) => ({ do: 'open', screen: 'movimientos', space }) as const]) {
        const real = await ask(key, make(name!));
        const invented = await ask(key, make(other!));
        expect(real.code).toBe(EXIT.missing);
        expect(real.text.replaceAll(name!, 'X')).toBe(invented.text.replaceAll(other!, 'X'));
      }
    }
  });

  it('quitarle uno vale desde la siguiente llamada', async () => {
    const { connection, key } = await connect(casa, secreto);
    expect((await call(key, LOOK, { espacio: 'Zafiro' })).code).toBe(EXIT.done);
    const tools = (await ask(key, { do: 'tools' })).tools!;
    expect(tools.every((x) => 'espacio' in (x.inputSchema as { properties: object }).properties)).toBe(true);
    await t.cuadra.connections.setSpaces(connection.id, [casa]);
    expect((await call(key, LOOK, { espacio: 'Zafiro' })).code).toBe(EXIT.missing);
    expect((await call(key, LOOK, {})).code).toBe(EXIT.done);
    expect((await ask(key, { do: 'tools' })).tools!.some((x) => 'espacio' in (x.inputSchema as { properties: object }).properties)).toBe(false);
  });

  it('archivado: contesta y lo dice', async () => {
    const { key } = await connect(casa);
    await t.cuadra.workspaces.archive(casa);
    expect(read(await call(key, LOOK))).toMatchObject({ libro_archivado: expect.any(String) as string });
  });
});

describe('qué salió', () => {
  it('queda apuntado qué se pidió, de qué espacio, cuántas filas y por dónde, sin lo que decía', async () => {
    const { connection, key } = await connect(casa, secreto);
    await call(key, LOOK, { espacio: 'Casa' });
    await ask(key, { do: 'status' }, 'cli');
    await call(key, LOOK, { espacio: 'Casa', de: 'Zzz' });
    await call(key, 'inventada', {});
    await ask(key, { do: 'tools' });
    const list = await t.cuadra.connections.outgoing(connection.id);
    expect(list.map(({ at: _, ...x }) => x).reverse()).toEqual([
      { tool: LOOK, space: casa, rows: 1, face: 'mcp' },
      { tool: 'estado', space: null, rows: 2, face: 'cli' },
      expect.objectContaining({ tool: LOOK, face: 'mcp' }),
    ]);
    expect(JSON.stringify(list)).not.toMatch(/Venta|Casa|Zzz|inventada/);
  });

  it('si no se puede apuntar, no sale', async () => {
    const { key } = await connect(casa);
    gate = newGate({ ...t.cuadra.connections, record: () => Promise.reject(new Error('disco lleno')) });
    const a = await call(key, LOOK);
    expect(read(a)['error']).toBe('fallo');
    expect(a.text).not.toMatch(/Venta|Casa/);
    expect(faults.splice(0)).toHaveLength(1);
  });
});

describe('la misma pregunta', () => {
  it('contesta lo mismo por el protocolo, por la terminal y dentro de la app, y otra vez al reintentar', async () => {
    const one = await connect(casa);
    const two = await connect(casa);
    const { strictSession } = await import('./session.testkit');
    const inside = strictSession(t, () => [casa]);
    for (const tool of READ_TOOLS) {
      const app = (await inside.call(tool, {})).text;
      expect((await call(one.key, tool, {}, 'mcp')).text, tool).toBe(app);
      expect((await call(two.key, tool, {}, 'cli')).text, tool).toBe(app);
      expect((await call(one.key, tool, {}, 'cli')).text, tool).toBe(app);
    }
  });

  it('al volver a abrir Cuadra una referencia vieja no señala otra cosa', async () => {
    const { key } = await connect(casa);
    expect((await call(key, LOOK)).text).toContain('mov_1');
    gate = newGate();
    expect((await call(key, LOOK, { movimiento: 'mov_1' })).code).toBe(EXIT.missing);
    const text = (await call(key, LOOK)).text;
    expect(text).toContain('mov_2');
    expect(text).not.toContain('mov_1"');
  });
});

describe('abrir una pantalla', () => {
  it('lleva a la del espacio permitido y dice cuál; no deja nada apuntado', async () => {
    const { connection, key } = await connect(casa);
    expect(await ask(key, { do: 'open', screen: 'movimientos' }, 'cli')).toEqual({ code: EXIT.done, text: '{"abierta":"Movimientos"}' });
    expect(openScreen).toHaveBeenCalledWith(casa, 'movimientos');
    openScreen.mockResolvedValue({ ok: false, why: 'unknown', names: ['inicio'] });
    expect(await ask(key, { do: 'open', screen: 'zzz' }, 'cli')).toMatchObject({ code: EXIT.missing, text: expect.stringContaining('inicio') as string });
    openScreen.mockResolvedValue({ ok: false, why: 'busy' });
    expect((await ask(key, { do: 'open', screen: 'movimientos' }, 'cli')).code).toBe(EXIT.failed);
    expect(await t.cuadra.connections.outgoing(connection.id)).toEqual([]);
  });
});

it('no usa temporizadores ni la pantalla: con la ventana minimizada van frenados', () => {
  const files = ['./gateway.ts', './session.ts', '../services/connections.ts', '../services/auth.ts'];
  for (const f of files) expect(readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\/.*$/gm, ''), f).not.toMatch(/setTimeout|setInterval|requestAnimationFrame|requestIdleCallback|document\.|window\./);
});
