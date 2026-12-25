// Qué le pasa a la cadena cuando un espacio se importa, se restaura desde un libro sin cadena o se borra.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { tamper } from '../../test/tamper';
import { legacyBackup } from '../../test/backups';
import { computeChecksum, type BackupFile } from '../services/backup';
import type { Account, Workspace } from '../types';

let t: TestCuadra;
let ws: Workspace;
let caja: Account;

beforeEach(async () => {
  t = await createTestCuadra();
  ws = (await t.cuadra.workspaces.create({ name: 'Colmado' })).value;
  caja = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Caja', opening: { amountMinor: 1_000, direction: 'in', date: '2026-01-01' } })).value;
  await t.cuadra.transactions.create({ accountId: caja.id, kind: 'income', amountMinor: 50, date: '2026-05-05', description: 'Venta' });
});
afterEach(async () => {
  await t.driver.close();
});

const exportWs = async () => (await t.cuadra.backup.export({ scope: 'workspace', workspaceId: ws.id })).blob;
const importNote = async (id: string) => (await t.cuadra.audit.list(id, { actions: ['workspace_import'] })).items[0]?.params;

describe('importar un espacio', () => {
  it('anota dónde acababa la cadena de origen y que cuadraba; la copia estrena la suya', async () => {
    await t.cuadra.closings.close(ws.id, { throughDate: '2026-05-31' });
    await t.cuadra.cash.count({ accountId: caja.id, breakdown: [{ valueMinor: 100_000, quantity: 1 }], note: 'x' });
    const { head } = await t.cuadra.integrity.verify(ws.id);
    const copy = (await t.cuadra.backup.importWorkspace(await exportWs(), ws.id)).value;
    expect(await importNote(copy.id)).toMatchObject({ sourceChainPos: head!.pos, sourceChainHash: head!.hash, sourceChainOk: true });
    expect(await t.cuadra.integrity.verify(copy.id)).toMatchObject({ ok: true, problems: [], movements: 2 });
  });

  it('los cierres importados llegan sin código y todo sigue funcionando con ellos', async () => {
    const original = (await t.cuadra.closings.close(ws.id, { throughDate: '2026-05-31' })).value;
    const copy = (await t.cuadra.backup.importWorkspace(await exportWs(), ws.id)).value;
    const closing = (await t.cuadra.closings.current(copy.id))!;
    expect(closing).toMatchObject({ code: null, throughDate: '2026-05-31', totals: original.totals });
    const account = (await t.cuadra.accounts.list(copy.id))[0]!;
    expect(closing.accounts[0]!.accountId).toBe(account.id);
    await expect(t.cuadra.transactions.create({ accountId: account.id, kind: 'income', amountMinor: 1, date: '2026-05-01', description: 'x' })).rejects.toMatchObject({ code: 'period_closed' });
    expect(await t.cuadra.integrity.verifyCode(original.code!)).toMatchObject({ status: 'match', workspaceId: ws.id });
    await t.cuadra.closings.reopen(closing.id, 'revisar');
    expect((await t.cuadra.closings.close(copy.id, { throughDate: '2026-05-31' })).value.code).not.toBeNull();
    expect((await t.cuadra.integrity.verify(copy.id)).ok).toBe(true);
  });

  it('un original manipulado se importa igual, pero queda dicho', async () => {
    await tamper(t.driver, 'UPDATE transactions SET amount_minor = 5000 WHERE amount_minor = 50');
    const copy = (await t.cuadra.backup.importWorkspace(await exportWs(), ws.id)).value;
    expect(await importNote(copy.id)).toMatchObject({ sourceChainOk: false });
  });
});

describe('libros sin cadena', () => {
  const NEW_IN_2 = new Set(['debts', 'debt_entries', 'schedules', 'schedule_field_values', 'schedule_occurrences', 'audit_chain', 'audit_seals', 'period_closings', 'cash_counts', 'signal_reviews', 'verification_codes']);
  it('restaurar un respaldo anterior a la cadena la activa en el momento', async () => {
    await tamper(t.driver, 'DELETE FROM audit_seals', 'DELETE FROM audit_chain');
    const file = JSON.parse(await legacyBackup((await t.cuadra.backup.export({ scope: 'all' })).blob)) as BackupFile;
    const old = Object.fromEntries(Object.entries(file.tables).filter(([name]) => !NEW_IN_2.has(name))) as typeof file.tables;
    const text = JSON.stringify({ ...file, schemaVersion: 1, tables: old, checksum: await computeChecksum(old) });
    expect(await importNoteOfCopy(text)).toMatchObject({ sourceChainPos: 0, sourceChainHash: null, sourceChainOk: null });
    await t.cuadra.backup.restoreAll(text, { confirm: true });
    const [last] = (await t.cuadra.audit.list(ws.id, {})).items;
    expect(last).toMatchObject({ action: 'seal', message: 'audit.integrity.start', params: { movements: 2 } });
    expect(await t.cuadra.integrity.verify(ws.id)).toMatchObject({ ok: true, movements: 2, since: last!.at });
  });
  const importNoteOfCopy = async (text: string) => importNote((await t.cuadra.backup.importWorkspace(text, ws.id)).value.id);
});

it('al borrar un espacio, su último hash queda en el historial de instalación', async () => {
  const { head } = await t.cuadra.integrity.verify(ws.id);
  await t.cuadra.workspaces.purge(ws.id, 'Colmado');
  const row = await t.driver.get<{ params: string }>("SELECT params FROM audit_log WHERE message = 'audit.workspace.purge'");
  expect(JSON.parse(row!.params)).toMatchObject({ name: 'Colmado', chainPos: head!.pos, chainHash: head!.hash });
  expect((await t.cuadra.integrity.verify(null)).ok).toBe(true);
});
