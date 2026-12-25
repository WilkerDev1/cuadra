// Cadena del historial y sellos (integrity/seal.ts): qué escribe cada acción y qué manipulaciones dejan huella.
// `check` recalcula todo desde cero, sin usar el servicio.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { selectColumns, type AuditChainRecord, type AuditChangeRecord, type AuditLogRecord, type AuditSealRecord } from '../sql/rows';
import type { Account, Id, Workspace } from '../types';
import { mutate, type CoreDeps } from '../uow';
import { createEventBus } from '../events';
import { createAuditWriter } from '../services/audit';
import { sha256Hex } from '../sha256';
import { chainHash, currentSeals, sealOf, type SealedMovement, type SealPair } from './seal';

let t: TestCuadra;
let ws: Workspace;
let caja: Account;
let banco: Account;

beforeEach(async () => {
  t = await createTestCuadra();
  ws = (await t.cuadra.workspaces.create({ name: 'Colmado' })).value;
  caja = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Caja', opening: { amountMinor: 500000, direction: 'in', date: '2026-01-01' } })).value;
  banco = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Banco' })).value;
});
afterEach(async () => {
  await t.driver.close();
});

/** Problemas de la cadena de un ámbito, recalculada entera. [] = intacta. */
async function check(scope: Id): Promise<string[]> {
  return t.driver.transaction(async (tx) => {
    const problems: string[] = [];
    const chain = await tx.all<AuditChainRecord>('SELECT * FROM audit_chain WHERE scope = ? ORDER BY pos', [scope]);
    const latest = new Map<Id, string>();
    let prev = '';
    let expected = 1;
    for (const link of chain) {
      if (link.pos !== expected) problems.push(`gap:${expected}`);
      const action = await tx.get<AuditLogRecord>(`SELECT ${selectColumns('audit_log')} FROM audit_log WHERE id = ?`, [link.action_id]);
      const changes = await tx.all<AuditChangeRecord>('SELECT * FROM audit_log_changes WHERE action_id = ? ORDER BY ord', [link.action_id]);
      const seals = await tx.all<AuditSealRecord>('SELECT * FROM audit_seals WHERE action_id = ?', [link.action_id]);
      const pairs: SealPair[] = seals.map((s) => [s.transaction_id, s.hash]);
      if (link.prev_hash !== prev || chainHash({ scope, pos: link.pos, prevHash: prev }, action!, changes, pairs) !== link.hash) {
        problems.push(`hash:${link.pos}`);
      }
      for (const [id, hash] of pairs) latest.set(id, hash);
      prev = link.hash;
      expected = link.pos + 1;
    }
    const actions = await tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE workspace_id IS ?', [scope === '' ? null : scope]);
    if (actions!.n !== chain.length) problems.push(`unchained:${actions!.n - chain.length}`);
    if (scope !== '') {
      for (const [id, hash] of await currentSeals(tx, scope)) {
        if (latest.get(id) !== hash) problems.push(`movement:${id}`);
      }
    }
    const pending = await tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM sys_unsealed');
    if (pending!.n !== 0) problems.push(`pending:${pending!.n}`);
    return problems;
  });
}

const sale = (amountMinor = 12500, date = '2026-05-01') =>
  t.cuadra.transactions.create({ accountId: caja.id, kind: 'income', amountMinor, date, description: 'Venta' });

/** Edita la base como lo haría alguien con un editor de SQLite: quitando antes los triggers. */
async function tamper(sql: string, params: Array<string | number> = []): Promise<void> {
  for (const { name } of await t.driver.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger'")) {
    await t.driver.exec(`DROP TRIGGER "${name}"`);
  }
  await t.driver.run(sql, params);
}

// El sello ya está guardado en los libros de la gente: su contenido es el JSON de siempre, carácter a carácter. Los ids
// pueden venir de un respaldo de fuera, así que no se puede dar por hecho que no lleven comillas ni barras.
describe('el formato del sello', () => {
  const base: SealedMovement = {
    id: 'm', workspace_id: 'w', account_id: 'a', seq: 3, kind: 'expense', direction: 'out', amount_minor: 1500, date: '2026-06-01',
    description: 'Compra', notes: '', status: 'active', void_reason: null, voided_at: null, voided_with_batch: 0, batch_id: null,
    transfer_group_id: null, recorded_at: '2026-06-01T12:00:00.000Z',
  };
  const ODD = 'a"b\\c\nd';

  it.each(['id', 'workspace_id', 'account_id', 'date', 'recorded_at', 'description'] as const)('%s entra escapado', (column) => {
    const t = { ...base, [column]: ODD };
    const fields = [['f"1', null, 1.5, null, null, null]];
    const taxes = [['t\\1', 100, 18]] as const;
    const json = JSON.stringify([1, t.id, t.workspace_id, t.account_id, t.seq, t.kind, t.direction, t.amount_minor, t.date, t.description, t.notes,
      t.status, t.void_reason, t.voided_at, t.voided_with_batch, t.batch_id, t.transfer_group_id, t.recorded_at, fields, taxes]);
    const value = { field_id: 'f"1', value_text: null, value_number: 1.5, value_date: null, value_option_id: null, value_bool: null };
    expect(sealOf(t, [value], taxes)).toBe(sha256Hex(json).slice(0, 32));
  });
});

describe('cadena del historial', () => {
  it('cuadra tras todo tipo de operaciones, con una posición por acción', async () => {
    const c = t.cuadra;
    const cat = (await c.fields.create({ workspaceId: ws.id, label: 'Categoría', type: 'list', options: [{ label: 'Luz' }, { label: 'Electricidad' }] })).value;
    const [luz, elec] = cat.options;
    const one = (await sale()).value;
    await c.transactions.create({ accountId: caja.id, kind: 'expense', amountMinor: 900, date: '2026-05-02', description: 'Recibo', values: { [cat.id]: { type: 'list', optionId: luz!.id } } });
    const transfer = (await c.transactions.createTransfer({ fromAccountId: caja.id, toAccountId: banco.id, amountMinor: 10000, date: '2026-05-03', description: 'Depósito' })).value;
    await c.transactions.update(one.id, { amountMinor: 13000, values: { [cat.id]: { type: 'list', optionId: elec!.id } } });
    await c.transactions.void(one.id, 'repetida');
    await c.transactions.restore(one.id);
    await c.fields.mergeOptions(luz!.id, elec!.id);
    const batch = (await c.transactions.createMany({
      workspaceId: ws.id,
      batch: { source: 'capture', accountId: caja.id, label: 'Tanda' },
      drafts: Array.from({ length: 30 }, (_, i) => ({ accountId: caja.id, kind: 'income' as const, amountMinor: 100 + i, date: '2026-05-04', description: `V${i}` })),
      audit: { action: 'batch_create', message: 'audit.batch.capture', params: { count: 30 } },
    })).value;
    await c.batches.void(batch.batchId, 'tanda equivocada');
    await c.settings.set('theme', 'dark');
    expect(transfer).toBeDefined();
    expect(await check(ws.id)).toEqual([]);
    expect(await check('')).toEqual([]);
  });

  it('los datos de ejemplo salen sellados', async () => {
    await t.cuadra.demo.seedAll();
    for (const { id } of await t.driver.all<{ id: string }>('SELECT id FROM workspaces')) expect(await check(id)).toEqual([]);
  }, 60_000);

  it('delata un monto cambiado por fuera, aunque se retoque también el historial', async () => {
    const { id } = (await sale(12500)).value;
    await sale(900);
    await tamper('UPDATE transactions SET amount_minor = 2500 WHERE id = ?', [id]);
    expect(await check(ws.id)).toContain(`movement:${id}`);
    await t.driver.run('DELETE FROM sys_unsealed');
    await t.driver.run("UPDATE audit_log_changes SET new_value = replace(new_value, '12500', '2500') WHERE entity_id = ?", [id]);
    expect((await check(ws.id)).filter((p) => p.startsWith('hash:')).length).toBeGreaterThan(0);
  });

  it('delata una acción quitada de en medio', async () => {
    const { id } = (await sale()).value;
    await t.cuadra.transactions.void(id, 'x');
    const action = await t.driver.get<{ id: string }>("SELECT id FROM audit_log WHERE action = 'void'");
    await sale(700);
    await tamper('DELETE FROM audit_seals WHERE action_id = ?', [action!.id]);
    await t.driver.run('DELETE FROM audit_chain WHERE action_id = ?', [action!.id]);
    const problems = await check(ws.id);
    expect(problems.some((p) => p.startsWith('gap:'))).toBe(true);
    expect(problems).toContain(`movement:${id}`);
  });

  it('un libro sin cadena la estrena con todo lo anterior dentro; hacerlo dos veces no añade nada', async () => {
    await sale();
    const before = (await t.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE workspace_id = ?', [ws.id]))!.n;
    await t.driver.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', 'x')");
    await t.driver.run('DELETE FROM audit_seals');
    await t.driver.run('DELETE FROM audit_chain');
    await t.driver.run("DELETE FROM settings WHERE key = 'sys.maintenance'");
    expect(await t.cuadra.integrity.ensureSealed()).toEqual([ws.id]);
    expect(await check(ws.id)).toEqual([]);
    expect(await t.cuadra.integrity.ensureSealed()).toEqual([]);
    const head = await t.driver.get<{ pos: number }>('SELECT MAX(pos) AS pos FROM audit_chain WHERE scope = ?', [ws.id]);
    expect(head!.pos).toBe(before + 1);
  });

  it('restaurar un respaldo conserva la cadena; importar un espacio estrena una propia', async () => {
    await sale();
    const { blob } = await t.cuadra.backup.export({ scope: 'all' });
    const head = await t.driver.get('SELECT hash FROM audit_chain WHERE scope = ? ORDER BY pos DESC LIMIT 1', [ws.id]);
    await sale(1);
    await t.cuadra.backup.restoreAll(blob, { confirm: true });
    expect(await t.driver.get('SELECT hash FROM audit_chain WHERE scope = ? ORDER BY pos DESC LIMIT 1', [ws.id])).toEqual(head);
    expect(await check(ws.id)).toEqual([]);
    expect(await check('')).toEqual([]);
    const copy = (await t.cuadra.backup.importWorkspace(blob, ws.id)).value;
    expect(await check(copy.id)).toEqual([]);
    expect(await check(ws.id)).toEqual([]);
  });

  it('tocar movimientos sin dejar historial deshace la operación', async () => {
    const { id } = (await sale()).value;
    const deps: CoreDeps = { driver: t.driver, clock: t.clock, ids: t.ids, events: createEventBus(), audit: createAuditWriter(t), locale: 'es-DO' };
    const sneaky = mutate(deps, ws.id, 'prueba', async (ctx) => {
      await ctx.tx.run('UPDATE transactions SET amount_minor = 1 WHERE id = ?', [id]);
      ctx.touch('transactions');
    });
    await expect(sneaky).rejects.toMatchObject({ code: 'write_without_history' });
    expect(await check(ws.id)).toEqual([]);
  });
});
