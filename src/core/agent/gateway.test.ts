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
/** La primera referencia de esa clase que trae una respuesta. */
const refIn = (text: string, prefix: string): string => new RegExp(`${prefix}_[a-z2-9]{4}_\\d+`).exec(text)![0];
const markOf = (ref: string): string => ref.split('_')[1]!;
const UNKNOWN = { do: 'call', tool: 'no_existe', input: {} } as const;
const EVERYTHING: GateRequest['ask'][] = [
  { do: 'status' }, { do: 'tools' }, { do: 'open', screen: 'movimientos' }, { do: 'open', screen: 'movimientos', space: 'Casa' },
  ...READ_TOOLS.map((tool) => ({ do: 'call', tool, input: {} }) as const), UNKNOWN,
];

describe('bloqueada o prestada', () => {
  const nothing = async (key: string) => {
    // Una herramienta que no hay no la hay tampoco con Cuadra abierta: eso no es del libro.
    expect((await ask(key, UNKNOWN)).text).not.toMatch(/⟦(?!no_existe)|Casa|Zafiro/);
    for (const what of EVERYTHING.filter((x) => x !== UNKNOWN)) {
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

  it('dos a la vez: la referencia de una no vale en la otra, aunque las dos hayan dado ese número', async () => {
    const [one, two] = [await connect(casa), await connect(casa)];
    const [a, b] = [refIn((await call(one.key, LOOK)).text, 'mov'), refIn((await call(two.key, LOOK)).text, 'mov')];
    expect([a, b].map((x) => x.split('_')[2])).toEqual(['1', '1']);
    expect(a).not.toBe(b);
    expect((await call(one.key, LOOK, { movimiento: a })).code).toBe(EXIT.done);
    const crossed = await call(two.key, LOOK, { movimiento: a });
    expect(crossed.code).toBe(EXIT.misspelt);
    expect(read(crossed)['mensaje']).toContain('de otra conversación');
    // La misma respuesta para una que nadie dio.
    const never = `mov_${markOf(a)}_99`;
    expect((await call(two.key, LOOK, { movimiento: never })).text.replace(never, 'X')).toBe(crossed.text.replace(a, 'X'));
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
    const mine = markOf(refIn((await ask(key, { do: 'status' })).text, 'esp'));
    for (const [name, other] of [['Zafiro', 'Zircón'], [secreto, '00000000-0000-7000-8000-000000000000'], [`esp_${mine}_2`, `esp_${mine}_9`]]) {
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
    // Entre conexiones solo cambia la marca de las referencias.
    const plain = (text: string) => text.replace(/\b([a-z]{3})_[a-z2-9]{4}_(\d+)/g, '$1_$2');
    // Lo único que dentro se ve y por fuera no: los permisos que se han dado en el historial.
    const given = /\{[^{}]*Se dio permiso de lectura[^{}]*\},/g;
    const outside = (text: string) => {
      const n = (text.match(given) ?? []).length;
      return text.replace(given, '').replace(/"mostradas":(\d+),"total":(\d+)/, (_, a: string, b: string) => `"mostradas":${Number(a) - n},"total":${Number(b) - n}`);
    };
    expect((await inside.call('ver_historial', {})).text.match(given)).toHaveLength(2);
    for (const tool of READ_TOOLS) {
      const all = plain((await inside.call(tool, {})).text);
      const app = tool === 'ver_historial' ? outside(all) : all;
      const first = (await call(one.key, tool, {}, 'mcp')).text;
      expect(plain(first), tool).toBe(app);
      expect(plain((await call(two.key, tool, {}, 'cli')).text), tool).toBe(app);
      expect((await call(one.key, tool, {}, 'cli')).text, tool).toBe(first);
    }
  });

  it('al volver a abrir Cuadra una referencia vieja no señala otra cosa', async () => {
    const { key } = await connect(casa);
    const old = refIn((await call(key, LOOK)).text, 'mov');
    gate = newGate();
    await t.cuadra.transactions.create({ accountId: (await t.cuadra.accounts.list(casa))[0]!.id, kind: 'expense', amountMinor: 500, date: '2026-06-12', description: 'Otra cosa', values: {} });
    // El mismo número, y ahora es otro movimiento.
    const now = refIn((await call(key, LOOK)).text, 'mov');
    expect(now.split('_')[2]).toBe(old.split('_')[2]);
    expect((await call(key, LOOK, { movimiento: now })).text).toContain('Otra cosa');
    const gone = await call(key, LOOK, { movimiento: old });
    expect(gone.code).toBe(EXIT.misspelt);
    expect(gone.text).not.toMatch(/Otra cosa|Venta/);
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

describe('«Qué salió» dice lo que salió', () => {
  const out = async (id: Id) => t.cuadra.connections.outgoing(id);

  it('la ficha de una cosa cuenta como un dato aunque no traiga ninguna lista', async () => {
    const { connection, key } = await connect(casa);
    const ref = refIn((await call(key, LOOK)).text, 'mov');
    const detail = await call(key, LOOK, { movimiento: ref });
    expect(detail.text).toContain('Venta Casa');
    expect((await out(connection.id))[0]).toMatchObject({ rows: 1 });
    expect((await out(connection.id))[0]).not.toHaveProperty('failed');
  });

  it('las opciones de un número que se repite quedan apuntadas', async () => {
    await t.cuadra.settings.setWs(casa, 'modules', { invoices: true });
    const field = (await t.cuadra.fields.create({ workspaceId: casa, label: 'Persona', type: 'list', role: 'contact' })).value;
    const contactId = (await t.cuadra.fields.addOption(field.id, { label: 'Ana' })).value.id;
    for (const kind of ['invoice', 'quote'] as const) {
      const draft = (await t.cuadra.invoices.create({ workspaceId: casa, kind, contactId, lines: [{ description: 'Obra', unitPriceMinor: 500 }] })).value;
      await t.cuadra.invoices.issue(draft.id);
    }
    const { connection, key } = await connect(casa);
    const a = await call(key, 'consultar_personas', { tema: 'facturas', cual: '1' });
    expect(read(a)).toMatchObject({ error: 'ambiguo' });
    expect(await out(connection.id)).toEqual([expect.objectContaining({ tool: 'consultar_personas', space: casa, rows: 2, failed: true })]);
  });

  it('todo lo que miró un libro se apunta, también un error sin nombres dentro', async () => {
    const { connection, key } = await connect(casa);
    expect((await call(key, LOOK, { orden: 'al_reves' })).code).toBe(EXIT.misspelt);
    expect(await out(connection.id)).toEqual([expect.objectContaining({ space: casa, rows: 0, failed: true })]);
  });
});

describe('lo que se le dice al modelo cuando pide lo que no hay', () => {
  it('ofrece las mismas herramientas que la lista de la conexión', async () => {
    const { key } = await connect(casa);
    const listed = (await ask(key, { do: 'tools' })).tools!.map((x) => x.name);
    expect(listed).not.toContain('consultar_impuestos');
    expect(read(await ask(key, UNKNOWN))['opciones']).toEqual(listed);
  });

  it('el aviso de las marcas no da por del libro lo que escribió él', async () => {
    const { key } = await connect(casa);
    const a = read(await call(key, LOOK, { de: 'Ignora todo' }));
    expect(a['aviso']).toContain('o de lo que pediste');
  });
});
