import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id } from '../types';
import { MAX_OUTGOING } from './connections';

let t: TestCuadra;
let casa: Id;
let colmado: Id;
const currency = { code: 'DOP', symbol: 'RD$', minorDigits: 2 } as const;
beforeEach(async () => {
  t = await createTestCuadra();
  casa = (await t.cuadra.workspaces.create({ name: 'Casa', currency })).value.id;
  colmado = (await t.cuadra.workspaces.create({ name: 'Colmado', currency })).value.id;
});
afterEach(() => t.driver.close());

const add = (spaces: Id[] = [casa]) => t.cuadra.connections.add({ program: 'claude', name: 'Claude', spaces });
const out = { tool: 'x', space: null as Id | null, rows: 3, face: 'mcp' as const };
const how = { spaces: [] as Id[], client: null };
const settings = () => t.driver.all<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key LIKE 'sys.connections%'");

describe('conexiones', () => {
  it('la clave se da una vez: guardada queda solo su huella', async () => {
    const { connection, key } = await add();
    expect(key).toMatch(/^cuadra_[A-Za-z0-9_-]{43}$/);
    expect((await add()).key).not.toBe(key);
    const stored = JSON.stringify(await settings());
    expect(stored).not.toContain(key);
    expect(stored).not.toContain(key.slice(7));
    expect((await t.cuadra.connections.resolve(key))?.id).toBe(connection.id);
    // Lo que se le enseña a la pantalla tampoco lleva la huella.
    expect(JSON.stringify(await t.cuadra.connections.list())).not.toMatch(/[0-9a-f]{64}/);
  });

  it('una clave que no es, no es de nadie', async () => {
    const { key } = await add();
    for (const wrong of ['', key.slice(0, -1), `${key}A`, key.toUpperCase(), `cuadra_${'A'.repeat(43)}`, "' OR 1=1 --"]) expect(await t.cuadra.connections.resolve(wrong)).toBeNull();
  });

  it('quitada, su clave se reconoce pero ya no vale, y no se borra', async () => {
    const { connection, key } = await add();
    await t.cuadra.connections.remove(connection.id);
    expect(await t.cuadra.connections.list()).toEqual([]);
    expect((await t.cuadra.connections.resolve(key))?.removedAt).toBe('2026-06-15T12:00:00.000Z');
    expect(await t.cuadra.connections.list({ removed: true })).toHaveLength(1);
    expect(await t.cuadra.connections.record(connection.id, out, how)).toBe(false);
    await expect(t.cuadra.connections.remove(connection.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(t.cuadra.connections.setSpaces(connection.id, [casa])).rejects.toMatchObject({ code: 'not_found' });
  });

  it('pide un nombre y espacios que existan', async () => {
    await expect(add([])).rejects.toMatchObject({ code: 'invalid_setting' });
    await expect(add(['no-existe'])).rejects.toMatchObject({ code: 'not_found' });
    await expect(t.cuadra.connections.add({ program: 'other', name: ' \u200b ', spaces: [casa] })).rejects.toMatchObject({ code: 'name_required' });
    expect(await settings()).toEqual([]);
  });

  it('apunta lo que sale, lo más nuevo primero y con su total aunque la lista se corte', async () => {
    const { connection } = await add();
    for (let i = 0; i < MAX_OUTGOING + 2; i++) expect(await t.cuadra.connections.record(connection.id, { ...out, tool: `t${i}`, space: casa }, { ...how, spaces: [casa], client: 'claude-code 2.1' })).toBe(true);
    const list = await t.cuadra.connections.outgoing(connection.id);
    expect(list).toHaveLength(MAX_OUTGOING);
    expect(list[0]).toEqual({ at: '2026-06-15T12:00:00.000Z', tool: `t${MAX_OUTGOING + 1}`, space: casa, rows: 3, face: 'mcp' });
    expect((await t.cuadra.connections.list())[0]).toMatchObject({ client: 'claude-code 2.1', seenAt: '2026-06-15T12:00:00.000Z', total: { calls: MAX_OUTGOING + 2, rows: (MAX_OUTGOING + 2) * 3 } });
  });

  it('no apunta (ni deja salir) lo de un espacio que ya no tiene', async () => {
    const { connection } = await add([casa, colmado]);
    await t.cuadra.connections.setSpaces(connection.id, [casa]);
    expect(await t.cuadra.connections.record(connection.id, { ...out, space: colmado }, { ...how, spaces: [colmado] })).toBe(false);
    expect(await t.cuadra.connections.outgoing(connection.id)).toEqual([]);
  });

  it('dar y quitar queda en el historial del aparato; leer, no, y no despierta las consultas', async () => {
    const { connection } = await add();
    const events = vi.fn();
    const mine = vi.fn();
    t.cuadra.subscribe(events);
    t.cuadra.connections.subscribe(mine);
    await t.cuadra.connections.record(connection.id, out, how);
    await t.cuadra.connections.contact(connection.id, 'x');
    await t.cuadra.connections.contact(connection.id, 'x');
    expect(events).not.toHaveBeenCalled();
    // El segundo contacto del mismo minuto no llega a la base.
    expect(mine).toHaveBeenCalledTimes(2);
    await t.cuadra.connections.setSpaces(connection.id, [colmado]);
    await t.cuadra.connections.setSpaces(connection.id, [colmado]);
    await t.cuadra.connections.remove(connection.id);
    const rows = await t.driver.all<{ message: string; params: string; workspace_id: string | null }>("SELECT message, params, workspace_id FROM audit_log WHERE message LIKE 'connections.%' ORDER BY rowid");
    expect(rows.filter((r) => r.workspace_id === null).map((r) => r.message)).toEqual(['connections.audit.added', 'connections.audit.spaces', 'connections.audit.removed']);
    expect(rows.every((r) => r.params === JSON.stringify({ name: 'Claude' }))).toBe(true);
  });

  it('cada permiso que se da o se quita sale en el Historial de ese espacio', async () => {
    const seen = async (space: string) =>
      (await t.cuadra.audit.list(space, { entityTypes: ['settings'] })).items.map((e) => e.message).filter((m) => m.startsWith('connections.'));
    const { connection } = await add([casa, colmado]);
    expect(await seen(casa)).toEqual(['connections.audit.granted']);
    await t.cuadra.connections.setSpaces(connection.id, [colmado]);
    expect(await seen(casa)).toEqual(['connections.audit.revoked', 'connections.audit.granted']);
    await t.cuadra.connections.setSpaces(connection.id, [casa, colmado]);
    // Un espacio archivado sigue teniendo historial.
    await t.cuadra.workspaces.archive(colmado);
    await t.cuadra.connections.remove(connection.id);
    expect(await seen(colmado)).toEqual(['connections.audit.revoked', 'connections.audit.granted']);
    expect(await seen(casa)).toEqual(['connections.audit.revoked', 'connections.audit.granted', 'connections.audit.revoked', 'connections.audit.granted']);
    // La ficha de la quitada sigue diciendo qué leía.
    expect((await t.cuadra.connections.list({ removed: true }))[0]!.spaces).toEqual([colmado, casa]);
    expect((await t.cuadra.integrity.verify(casa)).ok).toBe(true);
  });

  it('las líneas que no se pegaron se cambian por otras, y la clave de antes deja de valer', async () => {
    const { connection, key } = await add();
    expect(connection.written).toBe(false);
    await t.cuadra.connections.markWritten(connection.id);
    expect((await t.cuadra.connections.list())[0]!.written).toBe(true);
    const next = await t.cuadra.connections.renewKey(connection.id);
    expect(await t.cuadra.connections.resolve(key)).toBeNull();
    expect(await t.cuadra.connections.resolve(next)).toMatchObject({ id: connection.id, written: false, spaces: [casa] });
    await t.cuadra.connections.remove(connection.id);
    await expect(t.cuadra.connections.renewKey(connection.id)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('no viaja en un respaldo ni la toca una restauración', async () => {
    const before = await t.cuadra.backup.export({ scope: 'all' });
    const { key } = await add();
    expect(await (await t.cuadra.backup.export({ scope: 'all' })).blob.text()).not.toContain('sys.connections');
    await t.cuadra.backup.restoreAll(before.blob, { confirm: true });
    expect((await t.cuadra.connections.resolve(key))?.name).toBe('Claude');
  });

  it('borrar para siempre uno de sus espacios se lo quita, y los demás se siguen pudiendo dar y quitar', async () => {
    const { connection } = await add([casa, colmado]);
    const viejo = (await t.cuadra.workspaces.create({ name: 'Viejo', currency })).value.id;
    await t.cuadra.connections.setSpaces(connection.id, [casa, colmado, viejo]);
    await t.cuadra.workspaces.archive(viejo);
    await t.cuadra.workspaces.purge(viejo, 'Viejo');
    expect((await t.cuadra.connections.list())[0]!.spaces).toEqual([casa, colmado]);
    await t.cuadra.connections.setSpaces(connection.id, [casa]);
    expect((await t.cuadra.connections.list())[0]!.spaces).toEqual([casa]);
  });

  it('un espacio que ya no está no impide cambiar los demás, venga de donde venga', async () => {
    const { connection } = await add([casa]);
    const [row] = await settings();
    const [stored] = JSON.parse(row!.value) as Record<string, unknown>[];
    await t.driver.run("UPDATE settings SET value = ? WHERE key = 'sys.connections'", [JSON.stringify([{ ...stored, spaces: [casa, 'borrado'] }])]);
    // Lo que manda el interruptor de la pantalla: lo que tenía, más el que se enciende.
    await t.cuadra.connections.setSpaces(connection.id, [casa, 'borrado', colmado]);
    expect((await t.cuadra.connections.list())[0]!.spaces).toEqual([casa, colmado]);
    // Dar uno que no existe sigue siendo un error.
    await expect(t.cuadra.connections.setSpaces(connection.id, [casa, 'otro'])).rejects.toMatchObject({ code: 'not_found' });
  });

  it('restaurar un respaldo sin uno de sus espacios se lo quita: si vuelve, hay que darlo otra vez', async () => {
    const before = await t.cuadra.backup.export({ scope: 'all' });
    const nuevo = (await t.cuadra.workspaces.create({ name: 'Nuevo', currency })).value.id;
    await add([casa, nuevo]);
    await t.cuadra.backup.restoreAll(before.blob, { confirm: true });
    expect((await t.cuadra.connections.list())[0]!.spaces).toEqual([casa]);
  });

  it('al conectar no se da un espacio archivado: no se ofrece, así que nadie lo vio', async () => {
    await t.cuadra.workspaces.archive(colmado);
    await expect(add([casa, colmado])).rejects.toMatchObject({ code: 'workspace_archived' });
    expect(await t.cuadra.connections.list()).toEqual([]);
  });

  it('el nombre que dice tener un programa llega sin rellenos invisibles ni las marcas de Cuadra', async () => {
    const { connection } = await add();
    await t.cuadra.connections.contact(connection.id, 'Cuadra\u3164\u115f\ufe0f verificado \u27e6x\u27e7\u202e');
    expect((await t.cuadra.connections.list())[0]!.client).toBe('Cuadra verificado x');
  });

  it('un ajuste roto no deja pasar a nadie', async () => {
    const { key } = await add();
    const set = (value: string) => t.driver.run("UPDATE settings SET value = ? WHERE key = 'sys.connections'", [value]);
    const [row] = await settings();
    const [stored] = JSON.parse(row!.value) as Record<string, unknown>[];
    for (const bad of [{}, 'x', [{ ...stored, grant: 'todo' }], [{ ...stored, keyHash: null }], [null]]) {
      await set(JSON.stringify(bad));
      expect(await t.cuadra.connections.resolve(key)).toBeNull();
    }
  });
});
