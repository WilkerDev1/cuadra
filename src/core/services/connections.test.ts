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
const how = { spaces: [] as Id[], refs: {}, client: null };
const settings = () => t.driver.all<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key LIKE 'sys.connections%'");

describe('conexiones', () => {
  it('la clave se da una vez: guardada queda solo su huella', async () => {
    const { connection, key } = await add();
    expect(key).toMatch(/^cuadra_[A-Za-z0-9_-]{43}$/);
    expect((await add()).key).not.toBe(key);
    const stored = JSON.stringify(await settings());
    expect(stored).not.toContain(key);
    expect(stored).not.toContain(key.slice(7));
    expect((await t.cuadra.connections.resolve(key))?.connection.id).toBe(connection.id);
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
    expect((await t.cuadra.connections.resolve(key))?.connection.removedAt).toBe('2026-06-15T12:00:00.000Z');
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
    expect(await t.cuadra.connections.get(connection.id)).toMatchObject({ client: 'claude-code 2.1', seenAt: '2026-06-15T12:00:00.000Z', total: { calls: MAX_OUTGOING + 2, rows: (MAX_OUTGOING + 2) * 3 } });
  });

  it('no apunta (ni deja salir) lo de un espacio que ya no tiene', async () => {
    const { connection } = await add([casa, colmado]);
    await t.cuadra.connections.setSpaces(connection.id, [casa]);
    expect(await t.cuadra.connections.record(connection.id, { ...out, space: colmado }, { ...how, spaces: [colmado] })).toBe(false);
    expect(await t.cuadra.connections.outgoing(connection.id)).toEqual([]);
  });

  it('los números de las referencias solo suben', async () => {
    const { connection, key } = await add();
    await t.cuadra.connections.record(connection.id, out, { ...how, refs: { mov: 12, per: 2 } });
    await t.cuadra.connections.record(connection.id, out, { ...how, refs: { mov: 9, cta: 1 } });
    expect((await t.cuadra.connections.resolve(key))?.refs).toEqual({ mov: 12, per: 2, cta: 1 });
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
    expect(rows.map((r) => r.message)).toEqual(['connections.audit.added', 'connections.audit.spaces', 'connections.audit.removed']);
    expect(rows.every((r) => r.workspace_id === null && r.params === JSON.stringify({ name: 'Claude' }))).toBe(true);
  });

  it('no viaja en un respaldo ni la toca una restauración', async () => {
    const before = await t.cuadra.backup.export({ scope: 'all' });
    const { key } = await add();
    expect(await (await t.cuadra.backup.export({ scope: 'all' })).blob.text()).not.toContain('sys.connections');
    await t.cuadra.backup.restoreAll(before.blob, { confirm: true });
    expect((await t.cuadra.connections.resolve(key))?.connection.name).toBe('Claude');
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
