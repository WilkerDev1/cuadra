// integrity.verify: cada tipo de problema provocado manipulando la base de verdad, y todo lo que hace la app
// (importar, datos de ejemplo, fusionar, restaurar, lotes) deja el libro intacto.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { tamper } from '../../test/tamper';
import type { SqlExecutor } from '../ports';
import { createEventBus } from '../events';
import { createAuditWriter } from '../services/audit';
import { insertSql, recordValues, type FilingRecord } from '../sql/rows';
import { mutate, type CoreDeps, type UowCtx } from '../uow';
import type { Account, Field, Id, IntegrityProblem, Transaction, Workspace } from '../types';
import { MAX_PROBLEMS, ProblemSink } from './verify';

let t: TestCuadra;
let ws: Workspace;
let caja: Account;
let banco: Account;
let cat: Field;

beforeEach(async () => {
  t = await createTestCuadra();
  ws = (await t.cuadra.workspaces.create({ name: 'Colmado' })).value;
  caja = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Caja', opening: { amountMinor: 500_000, direction: 'in', date: '2026-01-01' } })).value;
  banco = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Banco' })).value;
  cat = (await t.cuadra.fields.create({ workspaceId: ws.id, label: 'Categoría', type: 'list', role: 'category', options: [{ label: 'Luz' }, { label: 'Electricidad' }] })).value;
});
afterEach(async () => {
  await t.driver.close();
});

const coreDeps = (c: TestCuadra): CoreDeps => ({ driver: c.driver, clock: c.clock, ids: c.ids, events: createEventBus(), audit: createAuditWriter(c), locale: 'es-DO' });
const sale = async (amountMinor = 12_500, date = '2026-05-10', accountId = caja.id): Promise<Transaction> =>
  (await t.cuadra.transactions.create({ accountId, kind: 'income', amountMinor, date, description: 'Venta' })).value;
const verify = (id: Id | null = ws.id) => t.cuadra.integrity.verify(id);
const problems = async (id: Id | null = ws.id): Promise<IntegrityProblem[]> => (await verify(id)).problems;
const codes = async (id: Id | null = ws.id) => [...new Set((await problems(id)).map((p) => p.code))].sort();

describe('libro intacto', () => {
  it('cuenta acciones y movimientos, y dice desde cuándo cubre', async () => {
    await sale();
    const r = await verify();
    expect(r).toMatchObject({ ok: true, problems: [], problemCount: 0, movements: 2 });
    expect(r.actions).toBeGreaterThanOrEqual(5);
    expect(r.head).toEqual({ pos: r.actions, hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(r.since).not.toBeNull();
    expect(await verify(null)).toMatchObject({ ok: true, movements: 0, fingerprint: '' });
  });

  it('espacio que no existe → not_found', async () => {
    await expect(verify('no-existe')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('sigue intacto tras lotes, fusión, ediciones, transferencias, cierre y arqueo', async () => {
    const c = t.cuadra;
    const [luz, elec] = cat.options;
    const one = await sale();
    const res = await c.batches.capture({
      workspaceId: ws.id, accountId: caja.id, kind: 'expense', date: '2026-05-02', controlTotalMinor: null,
      rows: [{ amount: 100, description: 'a', values: { [cat.id]: { type: 'list', optionId: luz!.id } } }, { amount: 200, description: 'b' }],
    });
    if (res.status !== 'saved') throw new Error(res.status);
    await c.batches.void(res.batchId, 'repetido');
    await c.batches.restore(res.batchId);
    await c.fields.mergeOptions(luz!.id, elec!.id);
    await c.transactions.createTransfer({ fromAccountId: caja.id, toAccountId: banco.id, amountMinor: 1_000, date: '2026-05-03', description: 'Depósito' });
    await c.transactions.update(one.id, { amountMinor: 13_000 });
    await c.transactions.void(one.id);
    await c.cash.count({ accountId: caja.id, countedMinor: 400_000, adjustment: {} });
    await c.closings.close(ws.id, { throughDate: '2026-05-31' });
    expect(await verify()).toMatchObject({ ok: true, problemCount: 0 });
  });

  it('cambiar de cuenta en bloque un movimiento con adjunto lleva el adjunto y no es una alteración', async () => {
    const one = await sale();
    await t.cuadra.attachments.add(one.id, [{ name: 'a.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]) }]);
    await t.cuadra.bulk.move({ workspaceId: ws.id, select: { ids: [one.id] }, change: { op: 'account', accountId: banco.id } });
    expect(await verify()).toMatchObject({ ok: true, problemCount: 0 });
  });

  it('un valor numérico que no cabe en 15 cifras se puede editar sin que parezca alterado', async () => {
    const f = (await t.cuadra.fields.create({ workspaceId: ws.id, label: 'Peso', type: 'number' })).value;
    const tx = (await t.cuadra.transactions.create({ accountId: caja.id, kind: 'income', amountMinor: 5, date: '2026-05-01', description: 'x', values: { [f.id]: { type: 'number', value: 0.1 + 0.2 } } })).value;
    await t.cuadra.transactions.update(tx.id, { amountMinor: 6 });
    expect((await verify()).ok).toBe(true);
  });

  it('informa del avance y se puede cancelar', async () => {
    const seen: number[] = [];
    await t.cuadra.integrity.verify(ws.id, { onProgress: ({ done, total }) => seen.push(done / total) });
    expect(seen.at(-1)).toBe(1);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
    await expect(t.cuadra.integrity.verify(ws.id, { signal: AbortSignal.abort(new Error('basta')) })).rejects.toThrow('basta');
  });

  it('si se anota algo mientras verifica, no da una falsa alarma', async () => {
    const tx = await sale();
    let edits = 0;
    const r = await t.cuadra.integrity.verify(ws.id, {
      onProgress: () => {
        if (edits++ < 3) void t.cuadra.transactions.update(tx.id, { amountMinor: 20_000 + edits });
      },
    });
    expect(r).toMatchObject({ ok: true, problemCount: 0 });
    expect(edits).toBeGreaterThan(1);
  });
});

describe('manipulación por fuera de la app', () => {
  it('movement_changed: monto, fecha, texto, valor de un campo o motivo', async () => {
    const tx = await sale();
    const edits = [
      `UPDATE transactions SET amount_minor = 1 WHERE id = '${tx.id}'`,
      `UPDATE transactions SET date = '2026-05-11', amount_minor = 12500 WHERE id = '${tx.id}'`,
      `UPDATE transactions SET date = '2026-05-10', description = 'Otra' WHERE id = '${tx.id}'`,
      `INSERT INTO transaction_field_values (transaction_id, field_id, value_option_id) VALUES ('${tx.id}', '${cat.id}', '${cat.options[0]!.id}')`,
    ];
    for (const sql of edits) {
      await tamper(t.driver, sql);
      expect(await problems(), sql).toEqual([{ code: 'movement_changed', transactionId: tx.id, accountId: caja.id, seq: tx.seq }]);
    }
  });

  it('movement_unsealed: una fila añadida a mano', async () => {
    const tx = await sale();
    await tamper(t.driver,
      `INSERT INTO transactions SELECT 'intruso', workspace_id, account_id, seq + 1, kind, direction, amount_minor, date, description, notes, search_text, status, void_reason, voided_at, voided_with_batch, batch_id, transfer_group_id, recorded_at, updated_at FROM transactions WHERE id = '${tx.id}'`,
      `UPDATE accounts SET next_seq = next_seq + 1 WHERE id = '${caja.id}'`);
    expect(await problems()).toEqual([{ code: 'movement_unsealed', transactionId: 'intruso', accountId: caja.id, seq: tx.seq + 1 }]);
  });

  it('seq_gap y movement_missing: borrar un movimiento, en medio o al final', async () => {
    const a = await sale();
    const b = await sale();
    const erase = (id: Id) => async () => {
      await t.driver.exec('PRAGMA foreign_keys = OFF');
      await t.driver.run('DELETE FROM transactions WHERE id = ?', [id]);
      await t.driver.exec('PRAGMA foreign_keys = ON');
    };
    await tamper(t.driver, erase(b.id));
    expect(await problems()).toEqual([
      { code: 'movement_missing', transactionId: b.id },
      { code: 'seq_gap', accountId: caja.id, seq: b.seq },
    ]);
    await tamper(t.driver, erase(a.id));
    expect((await problems()).filter((p) => p.code === 'seq_gap')).toEqual([
      { code: 'seq_gap', accountId: caja.id, seq: a.seq },
      { code: 'seq_gap', accountId: caja.id, seq: b.seq },
    ]);
  });

  it('chain_broken: retocar una acción, una línea, un sello, el espacio de una acción o un hash', async () => {
    const tx = await sale();
    await t.cuadra.transactions.update(tx.id, { amountMinor: 9_000 });
    const last = (await t.driver.get<{ id: string; pos: number }>('SELECT action_id AS id, pos FROM audit_chain WHERE scope = ? ORDER BY pos DESC LIMIT 1', [ws.id]))!;
    const other = (await t.cuadra.workspaces.create({ name: 'Otro' })).value;
    const cases: Array<[string, string]> = [
      [`UPDATE audit_log SET at = '2020-01-01T00:00:00.000Z' WHERE id = '${last.id}'`, 'at'],
      [`UPDATE audit_log_changes SET old_value = '8999' WHERE action_id = '${last.id}'`, 'línea'],
      [`UPDATE audit_seals SET hash = '${'0'.repeat(32)}' WHERE action_id = '${last.id}'`, 'sello'],
      [`UPDATE audit_log SET workspace_id = '${other.id}' WHERE id = '${last.id}'`, 'espacio'],
      [`UPDATE audit_chain SET hash = '${'0'.repeat(64)}' WHERE action_id = '${last.id}'`, 'hash'],
    ];
    const tables = ['audit_log', 'audit_log_changes', 'audit_seals', 'audit_chain'];
    for (const [sql, what] of cases) {
      for (const x of tables) await t.driver.exec(`CREATE TABLE copia_${x} AS SELECT * FROM ${x}`);
      await tamper(t.driver, sql);
      const found = await problems();
      expect(found, what).toContainEqual({ code: 'chain_broken', pos: last.pos, actionId: last.id });
      expect((await verify()).ok).toBe(false);
      await tamper(t.driver, async (ex) => {
        await t.driver.exec('PRAGMA foreign_keys = OFF');
        for (const x of [...tables].reverse()) await ex.run(`DELETE FROM ${x}`);
        for (const x of tables) await ex.run(`INSERT INTO ${x} SELECT * FROM copia_${x}`);
        await t.driver.exec('PRAGMA foreign_keys = ON');
      });
      for (const x of tables) await t.driver.exec(`DROP TABLE copia_${x}`);
      expect((await verify()).ok, `deshecho ${what}`).toBe(true);
    }
  });

  it('un cambio señala su eslabón y no todos los que vienen detrás', async () => {
    const first = (await t.driver.get<{ id: string }>('SELECT action_id AS id FROM audit_chain WHERE scope = ? AND pos = 2', [ws.id]))!;
    for (let i = 0; i < 5; i++) await sale(100 + i);
    await tamper(t.driver, `UPDATE audit_log SET message = 'x' WHERE id = '${first.id}'`);
    expect(await problems()).toEqual([{ code: 'chain_broken', pos: 2, actionId: first.id }]);
  });

  it('chain_gap: quitar una acción de en medio', async () => {
    await sale();
    await tamper(t.driver, async (ex) => {
      const { id } = (await ex.get<{ id: string }>('SELECT action_id AS id FROM audit_chain WHERE scope = ? AND pos = 3', [ws.id]))!;
      for (const [table, column] of [['audit_seals', 'action_id'], ['audit_chain', 'action_id'], ['audit_log_changes', 'action_id'], ['audit_log', 'id']] as const) {
        await ex.run(`DELETE FROM ${table} WHERE ${column} = ?`, [id]);
      }
    });
    expect(await problems()).toContainEqual({ code: 'chain_gap', pos: 3 });
  });

  it('action_unchained: una acción escrita a mano en el historial', async () => {
    await tamper(t.driver, `INSERT INTO audit_log SELECT 'falsa', workspace_id, at, action, entity_type, entity_id, account_id, batch_id, message, params, meta FROM audit_log WHERE workspace_id = '${ws.id}' LIMIT 1`);
    expect(await problems()).toEqual([{ code: 'action_unchained', actionId: 'falsa' }]);
    await tamper(t.driver, `INSERT INTO audit_log SELECT 'falsa2', NULL, at, action, entity_type, entity_id, account_id, batch_id, message, params, meta FROM audit_log LIMIT 1`);
    expect(await codes(null)).toContain('action_unchained');
  });

  it('closing_drift: cifras retocadas, reapertura sin historial, cierre borrado o lo de dentro cambiado', async () => {
    const tx = await sale();
    const closing = (await t.cuadra.closings.close(ws.id, { throughDate: '2026-05-31' })).value;
    const drift = { code: 'closing_drift', closingId: closing.id, throughDate: '2026-05-31' };
    const row = (await t.driver.get<{ snapshot: string }>('SELECT snapshot FROM period_closings'))!;

    await tamper(t.driver, `UPDATE transactions SET amount_minor = 1 WHERE id = '${tx.id}'`);
    expect(await problems()).toContainEqual(drift);
    // Y aunque se retoque también el cierre para que salga la cuenta: la copia del historial no cuadra.
    const other = JSON.parse(row.snapshot) as { totals: { inMinor: number; netMinor: number }; accounts: Array<{ balanceMinor: number }> };
    other.totals.inMinor = 1;
    other.totals.netMinor = 1;
    other.accounts[0]!.balanceMinor = 500_001;
    await tamper(t.driver, (ex) => ex.run('UPDATE period_closings SET snapshot = ?', [JSON.stringify(other)]));
    expect(await problems()).toContainEqual(drift);
    await tamper(t.driver, (ex) => ex.run('UPDATE period_closings SET snapshot = ?', [row.snapshot]), `UPDATE transactions SET amount_minor = 12500 WHERE id = '${tx.id}'`);
    expect((await verify()).ok).toBe(true);

    await tamper(t.driver, "UPDATE period_closings SET reopened_at = '2026-06-01T00:00:00.000Z', reopen_reason = 'x'");
    expect(await problems()).toEqual([drift]);
    await tamper(t.driver, 'DELETE FROM period_closings');
    expect(await problems()).toContainEqual(drift);
  });

  it('count_changed: un arqueo retocado o borrado', async () => {
    const count = (await t.cuadra.cash.count({ accountId: caja.id, breakdown: [{ valueMinor: 200_000, quantity: 2 }] })).value;
    expect((await verify()).ok).toBe(true);
    for (const sql of ['UPDATE cash_counts SET counted_minor = 500000', "UPDATE cash_counts SET counted_minor = 400000, breakdown = '[[100000,4]]'", 'DELETE FROM cash_counts']) {
      await tamper(t.driver, sql);
      expect(await problems(), sql).toEqual([{ code: 'count_changed', cashCountId: count.id }]);
    }
  });

  it('invoice_changed: un documento emitido que se retocó, se borró o se anuló por fuera', async () => {
    const who = (await t.cuadra.contacts.create({ workspaceId: ws.id, name: 'Ana' })).value;
    const issue = async (kind: 'invoice' | 'quote' = 'invoice') => {
      const { id } = (await t.cuadra.invoices.create({ workspaceId: ws.id, kind, contactId: who.id, lines: [{ description: 'Trabajo', quantityMilli: 1500, unitPriceMinor: 333 }, { description: 'Pieza', unitPriceMinor: 200, discountMinor: 10 }] })).value;
      return (await t.cuadra.invoices.issue(id)).value;
    };
    const a = await issue();
    const b = await issue();
    const q = await issue('quote');
    const draft = (await t.cuadra.invoices.duplicate(a.id)).value;
    await t.cuadra.invoices.void(b.id, { reason: 'Se repitió' });
    await t.cuadra.invoices.discard(draft.id);
    expect(await verify()).toMatchObject({ ok: true, problems: [] });

    const changed = (i: typeof a) => ({ code: 'invoice_changed', invoiceId: i.id, kind: i.kind, number: i.number });
    // Cada cambio, y cómo se deshace: así se ve que lo que señala es ese y no el anterior.
    const cases: Array<[sql: string, undo: string, found: unknown]> = [
      [`UPDATE invoices SET notes = 'x' WHERE id = '${a.id}'`, `UPDATE invoices SET notes = '' WHERE id = '${a.id}'`, changed(a)],
      [`UPDATE invoices SET total_minor = total_minor + 1, subtotal_minor = subtotal_minor + 1 WHERE id = '${a.id}'`, `UPDATE invoices SET total_minor = total_minor - 1, subtotal_minor = subtotal_minor - 1 WHERE id = '${a.id}'`, changed(a)],
      [`UPDATE invoice_lines SET description = 'Otra cosa' WHERE invoice_id = '${q.id}' AND ord = 1`, `UPDATE invoice_lines SET description = 'Pieza' WHERE invoice_id = '${q.id}' AND ord = 1`, changed(q)],
      [`UPDATE invoices SET status = 'draft', number = NULL, issued_at = NULL WHERE id = '${a.id}'`, `UPDATE invoices SET status = 'issued', number = 1, issued_at = '${a.issuedAt!}' WHERE id = '${a.id}'`, changed(a)],
      [`UPDATE invoices SET status = 'voided', voided_at = '2026-06-15', void_reason = 'x' WHERE id = '${a.id}'`, `UPDATE invoices SET status = 'issued', voided_at = NULL, void_reason = NULL WHERE id = '${a.id}'`, changed(a)],
      [`UPDATE invoices SET void_reason = 'Otro motivo' WHERE id = '${b.id}'`, `UPDATE invoices SET void_reason = 'Se repitió' WHERE id = '${b.id}'`, changed(b)],
      [`UPDATE invoices SET status = 'issued', voided_at = NULL, void_reason = NULL WHERE id = '${b.id}'`, `UPDATE invoices SET status = 'voided', voided_at = '2026-06-15', void_reason = 'Se repitió' WHERE id = '${b.id}'`, changed(b)],
    ];
    for (const [sql, undo, found] of cases) {
      await tamper(t.driver, sql);
      expect(await problems(), sql).toEqual([found]);
      await tamper(t.driver, undo);
      expect(await problems(), undo).toEqual([]);
    }
    await tamper(t.driver, `DELETE FROM invoice_lines WHERE invoice_id = '${q.id}'`, `DELETE FROM invoices WHERE id = '${q.id}'`);
    expect(await problems()).toEqual([changed(q)]);
  });

  it('collection_changed: lo cobrado de una factura no es lo que dicen sus cobros, o vuelve a contar uno anulado', async () => {
    const who = (await t.cuadra.contacts.create({ workspaceId: ws.id, name: 'Ana' })).value;
    const issue = async (amountMinor: number) => {
      const { id } = (await t.cuadra.invoices.create({ workspaceId: ws.id, kind: 'invoice', contactId: who.id, lines: [{ description: 'Trabajo', unitPriceMinor: amountMinor }] })).value;
      return (await t.cuadra.invoices.issue(id)).value;
    };
    const collect = async (id: Id, amountMinor: number) => (await t.cuadra.invoices.collect(id, { accountId: caja.id, amountMinor })).value.payments.at(-1)!;
    const a = await issue(10_000);
    const b = await issue(5_000);
    const first = await collect(a.id, 4_000);
    const second = await collect(a.id, 6_000);
    const gone = await collect(b.id, 2_000);
    await t.cuadra.debts.voidEntry(gone.entryId);
    expect(await verify()).toMatchObject({ ok: true, problems: [] });

    const changed = (i: typeof a) => ({ code: 'collection_changed', invoiceId: i.id, number: i.number });
    const links = await t.driver.all<{ invoice_id: string; debt_entry_id: string; amount_minor: number; created_at: string }>('SELECT * FROM invoice_payments WHERE debt_entry_id = ?', [first.entryId]);
    const row = links[0]!;
    const back = `INSERT INTO invoice_payments VALUES ('${row.invoice_id}', '${row.debt_entry_id}', ${row.amount_minor}, '${row.created_at}')`;
    const stored = (await t.driver.get<{ m: number | null }>('SELECT amount_minor AS m FROM debt_entries WHERE id = ?', [first.entryId]))!.m;
    const cases: Array<[sql: string, undo: string, found: unknown]> = [
      [`UPDATE invoice_payments SET amount_minor = 1 WHERE debt_entry_id = '${first.entryId}'`, `UPDATE invoice_payments SET amount_minor = 4000 WHERE debt_entry_id = '${first.entryId}'`, changed(a)],
      [`DELETE FROM invoice_payments WHERE debt_entry_id = '${first.entryId}'`, back, changed(a)],
      [`UPDATE debt_entries SET voided_at = NULL WHERE id = '${gone.entryId}'`, `UPDATE debt_entries SET voided_at = '2026-06-15T00:00:00.000Z' WHERE id = '${gone.entryId}'`, changed(b)],
      [`UPDATE debt_entries SET voided_at = '2026-06-15T00:00:00.000Z' WHERE id = '${second.entryId}'`, `UPDATE debt_entries SET voided_at = NULL WHERE id = '${second.entryId}'`, changed(a)],
      [`UPDATE debt_entries SET amount_minor = 1 WHERE id = '${first.entryId}'`, `UPDATE debt_entries SET amount_minor = ${stored ?? 'NULL'} WHERE id = '${first.entryId}'`, changed(a)],
    ];
    for (const [sql, undo, found] of cases) {
      await tamper(t.driver, sql);
      expect(await problems(), sql).toEqual([found]);
      await tamper(t.driver, undo);
      expect(await problems(), undo).toEqual([]);
    }
  });

  it('cobros que la app cambia de sitio no parecen alterados', async () => {
    const who = (await t.cuadra.contacts.create({ workspaceId: ws.id, name: 'Ana' })).value;
    const issue = async () => {
      const { id } = (await t.cuadra.invoices.create({ workspaceId: ws.id, kind: 'invoice', contactId: who.id, lines: [{ description: 'Trabajo', unitPriceMinor: 10_000 }] })).value;
      return (await t.cuadra.invoices.issue(id)).value;
    };
    const a = await issue();
    const b = await issue();
    const paid = (await t.cuadra.invoices.collect(a.id, { accountId: caja.id, amountMinor: 4_000 })).value.payments[0]!;
    // A otra factura, a otra cuenta (solo y en bloque), a otro monto, y un cobro anulado y repuesto.
    await t.cuadra.invoices.applyPayment(paid.entryId, [{ invoiceId: b.id, amountMinor: 4_000 }]);
    const movementOf = async () => (await t.cuadra.invoices.get(b.id)).payments[0]!.transactionId!;
    await t.cuadra.transactions.moveToAccount(await movementOf(), banco.id);
    const bulk = await t.cuadra.bulk.move({ workspaceId: ws.id, select: { ids: [await movementOf()] }, change: { op: 'account', accountId: caja.id } });
    await t.cuadra.bulk.revert(bulk.auditActionId!);
    const moved = await movementOf();
    await t.cuadra.transactions.void(moved);
    await t.cuadra.transactions.restore(moved);
    await t.cuadra.transactions.update(await movementOf(), { amountMinor: 3_000 });
    const entry = (await t.cuadra.invoices.get(b.id)).payments[0]!.entryId;
    await t.cuadra.debts.voidEntry(entry);
    await t.cuadra.debts.restoreEntry(entry);
    const note = (await t.cuadra.invoices.creditNote(a.id)).value;
    await t.cuadra.invoices.issue(note.id);
    expect(await verify()).toMatchObject({ ok: true, problems: [] });
  });

  it('statement_changed: una conciliación terminada que se retocó, se vació, se reabrió o se borró por fuera', async () => {
    const R = t.cuadra.reconciliation;
    await sale(25_000);
    await sale(5_000);
    const text = 'Fecha,Descripción,Monto\n2026-06-10,VENTA,250.00\n2026-06-10,DEPOSITO,50.00';
    const v = (await R.start({ accountId: caja.id, source: { kind: 'text', text }, closingMinor: 1 })).value;
    const { id } = v.statement;
    await R.markBefore(id, v.statement.throughDate);
    const s = (await R.get(id)).lines.filter((l) => l.state === 'pending').map((l) => l.id);
    if (s.length > 0) await R.ignore(id, s, 'Ya está anotado');
    await R.update(id, { closingMinor: (await R.get(id)).reconciledMinor });
    expect(await problems()).toEqual([]); // abierta
    await R.finish(id);
    expect(await problems()).toEqual([]);
    const { blob: good } = await t.cuadra.backup.export({ scope: 'all' });
    const changed = [{ code: 'statement_changed', statementId: id }];
    for (const sql of [
      'UPDATE statements SET closing_minor = closing_minor + 1',
      "UPDATE statements SET status = 'open', done_at = NULL",
      "UPDATE statements SET status = 'discarded', done_at = NULL",
      'UPDATE statement_lines SET amount_minor = amount_minor + 1 WHERE ord = 1',
      "UPDATE statement_lines SET description = 'OTRA COSA' WHERE ord = 2",
      'DELETE FROM statement_items WHERE transaction_id = (SELECT MIN(transaction_id) FROM statement_items)',
    ]) {
      await tamper(t.driver, sql);
      expect(await problems(), sql).toEqual(changed);
      await t.cuadra.backup.restoreAll(good, { confirm: true });
      expect(await problems(), 'restaurar').toEqual([]);
    }
    // Reabrirla desde la app sí deja constancia; el espacio importado llega entero.
    await R.reopen(id);
    expect(await problems()).toEqual([]);
    await R.finish(id);
    const copy = (await t.cuadra.backup.importWorkspace((await t.cuadra.backup.export({ scope: 'all' })).blob, ws.id)).value.id;
    expect((await t.cuadra.integrity.verify(copy)).problems).toEqual([]);
    await tamper(t.driver, 'DELETE FROM statement_items', 'DELETE FROM statement_lines', 'DELETE FROM statements');
    expect(await problems()).toEqual(changed);
  });

  it('code_orphan: código retocado, borrado o sobre una cadena reescrita', async () => {
    const issue = async (title: string) =>
      (await t.cuadra.reports.issueCode(ws.id, await t.cuadra.reports.build(ws.id, t.cuadra.reports.preset('summary', { preset: 'all' })), title)).code;
    const a = await issue('Informe A');
    await tamper(t.driver, "UPDATE verification_codes SET title = 'Otro'");
    expect(await problems()).toEqual([{ code: 'code_orphan', verificationCode: a }]);
    await tamper(t.driver, 'DELETE FROM verification_codes');
    expect(await problems()).toEqual([{ code: 'code_orphan', verificationCode: a }]);
    const b = await issue('Informe B');
    await tamper(t.driver, `UPDATE audit_chain SET hash = '${'0'.repeat(64)}' WHERE pos = (SELECT chain_pos FROM verification_codes) AND scope = '${ws.id}'`);
    expect(await problems()).toContainEqual({ code: 'code_orphan', verificationCode: b });
  });

  it('borrar la cadena entera: arranca otra, pero los códigos emitidos la delatan', async () => {
    await sale();
    const { code } = (await t.cuadra.closings.close(ws.id, { throughDate: '2026-05-31' })).value;
    await tamper(t.driver, 'DELETE FROM audit_seals', 'DELETE FROM audit_chain');
    t.clock.setToday('2026-06-20');
    await t.cuadra.integrity.ensureSealed();
    const r = await verify();
    expect(r.problems).toEqual([{ code: 'code_orphan', verificationCode: code }]);
    expect(r.since?.slice(0, 10)).toBe('2026-06-20');
  });
});

describe('la app no blanquea un cambio hecho por fuera', () => {
  it('editar, anular o restaurar el movimiento alterado lo deja señalado', async () => {
    const tx = await sale();
    await tamper(t.driver, `UPDATE transactions SET amount_minor = 1 WHERE id = '${tx.id}'`);
    await t.cuadra.transactions.update(tx.id, { description: 'Venta corregida' });
    expect(await codes()).toEqual(['movement_changed']);
    await t.cuadra.transactions.void(tx.id);
    await t.cuadra.transactions.restore(tx.id);
    await t.cuadra.transactions.update(tx.id, { amountMinor: 700 });
    expect(await codes()).toEqual(['movement_changed']);
  });

  it('los impuestos cuentan: cambiarlos por fuera se nota, y editar después no lo tapa', async () => {
    const at = '2026-05-01T00:00:00.000Z';
    await t.driver.run("INSERT INTO taxes (id, workspace_id, name, kind, rate_bp, created_at, updated_at) VALUES ('x', ?, 'ITBIS', 'vat', 1800, ?, ?)", [ws.id, at, at]);
    const tx = await sale(11_800);
    const changed = [{ code: 'movement_changed', transactionId: tx.id, accountId: caja.id, seq: tx.seq }];
    await tamper(t.driver, `INSERT INTO transaction_taxes (transaction_id, tax_id, base_minor, amount_minor) VALUES ('${tx.id}', 'x', 10000, 1800)`);
    expect(await problems()).toEqual(changed);
    await t.cuadra.transactions.update(tx.id, { description: 'Venta del día' });
    expect(await problems()).toEqual(changed);
    await tamper(t.driver, `DELETE FROM transaction_taxes WHERE transaction_id = '${tx.id}'`);
    await t.cuadra.transactions.update(tx.id, { description: 'Venta' });
    expect(await problems()).toEqual([]);
  });

  it('un cambio con los triggers puestos no lo sella la acción siguiente', async () => {
    const tx = await sale();
    await t.driver.run('UPDATE transactions SET amount_minor = 1 WHERE id = ?', [tx.id]);
    await sale(300);
    expect(await problems()).toEqual([{ code: 'movement_changed', transactionId: tx.id, accountId: caja.id, seq: tx.seq }]);
  });

  it('filing_changed: lo presentado se retocó, se borró o se anuló sin dejar constancia', async () => {
    const deps = coreDeps(t);
    const row: FilingRecord = {
      id: 'envio', workspace_id: ws.id, obligation: '606', period: '2026-05', status: 'filed', filed_at: '2026-06-10',
      reference: 'OFV-1', content_hash: 'abc', voided_at: null, void_reason: null, figures: null, created_at: '2026-06-10T12:00:00.000Z',
    };
    const log = (ctx: UowCtx, action: 'file' | 'void', changes: Array<{ path: string; new: unknown }>) =>
      ctx.audit.record(ctx.tx, {
        workspaceId: ws.id, action, entityType: 'filing', entityId: row.id, accountId: null, batchId: null, message: `audit.filing.${action}`,
        params: {}, changes: changes.map((c) => ({ entityId: row.id, path: c.path, old: null, new: c.new })),
      });
    await mutate(deps, ws.id, 'filings.file', async (ctx) => {
      await ctx.tx.run(insertSql('filings'), recordValues('filings', row));
      ctx.touch('filings');
      await log(ctx, 'file', [{ path: '*', new: row }]);
    });
    const before = await verify();
    expect(before.ok).toBe(true);
    const changed = [{ code: 'filing_changed', filingId: row.id }];
    await tamper(t.driver, "UPDATE filings SET content_hash = 'otro'");
    expect(await problems()).toEqual(changed);
    await tamper(t.driver, "UPDATE filings SET content_hash = 'abc', voided_at = '2026-06-11T00:00:00.000Z'");
    expect(await problems()).toEqual(changed);
    await tamper(t.driver, 'UPDATE filings SET voided_at = NULL');
    expect((await verify()).fingerprint).toBe(before.fingerprint);
    await mutate(deps, ws.id, 'filings.void', async (ctx) => {
      await ctx.tx.run("UPDATE filings SET voided_at = '2026-06-12T00:00:00.000Z', void_reason = 'no era'");
      ctx.touch('filings');
      await log(ctx, 'void', [{ path: 'voided_at', new: '2026-06-12T00:00:00.000Z' }]);
    });
    expect(await problems()).toEqual([]);
    await tamper(t.driver, 'DELETE FROM filings');
    expect(await problems()).toEqual(changed);
  });

  it('dejar puesto el modo mantenimiento no apaga las protecciones de la app', async () => {
    await t.driver.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', '1', '')");
    await sale();
    expect((await verify()).ok).toBe(true);
    await expect(t.driver.run('DELETE FROM audit_chain')).rejects.toThrow('audit_append_only');
  });
});

describe('huella', () => {
  it('igual tras restaurar un respaldo; distinta si cambia algo del libro', async () => {
    const tx = await sale();
    const before = (await verify()).fingerprint;
    expect(before).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    const backup = await t.cuadra.backup.export({ scope: 'all' });
    await t.cuadra.transactions.update(tx.id, { amountMinor: 1 });
    expect((await verify()).fingerprint).not.toBe(before);
    await t.cuadra.backup.restoreAll(backup.blob, { confirm: true });
    const after = await verify();
    expect(after).toMatchObject({ ok: true, fingerprint: before });

    const second = await createTestCuadra({ seed: 9 });
    await second.cuadra.backup.restoreAll(backup.blob, { confirm: true });
    expect((await second.cuadra.integrity.verify(ws.id)).fingerprint).toBe(before);
    await second.driver.close();
  });

  it('un comprobante cambia la huella; una pregunta del contador, no', async () => {
    const tx = await sale();
    const before = (await verify()).fingerprint;
    const at = '2026-06-15T12:00:00.000Z';
    await t.driver.run("INSERT INTO questions (id, workspace_id, text, asked_at) VALUES ('q', ?, '¿De qué fue?', ?)", [ws.id, at]);
    await t.driver.run("INSERT INTO question_items (question_id, transaction_id) VALUES ('q', ?)", [tx.id]);
    expect((await verify()).fingerprint).toBe(before);
    await t.driver.run(
      "INSERT INTO vouchers (id, workspace_id, side, number, doc_date, report_month, created_at, updated_at) VALUES ('v', ?, 'issued', 'B0100000001', '2026-05-10', '2026-05', ?, ?)",
      [ws.id, at, at],
    );
    const withVoucher = (await verify()).fingerprint;
    expect(withVoucher).not.toBe(before);
    await t.driver.run("INSERT INTO voucher_links (id, voucher_id, transaction_id, created_at) VALUES ('l', 'v', ?, ?)", [tx.id, at]);
    expect((await verify()).fingerprint).not.toBe(withVoucher);
    expect((await verify()).ok).toBe(true);
  });

  it('no cambia por el color de una cuenta ni por emitir un código', async () => {
    const before = (await verify()).fingerprint;
    await t.cuadra.accounts.update(caja.id, { color: 'teal' });
    await t.cuadra.reports.issueCode(ws.id, await t.cuadra.reports.build(ws.id, t.cuadra.reports.preset('summary', { preset: 'all' })), 'Informe');
    expect((await verify()).fingerprint).toBe(before);
    await t.cuadra.accounts.update(caja.id, { name: 'Caja chica' });
    expect((await verify()).fingerprint).not.toBe(before);
  });
});

describe('coste', () => {
  it('ningún lote ordena el libro entero', async () => {
    const seen = new Set<string>();
    const watch = (ex: SqlExecutor) => {
      for (const m of ['all', 'get'] as const) {
        const original = ex[m].bind(ex) as (sql: string, params?: never) => Promise<never>;
        ex[m] = ((sql: string, params?: never) => {
          if (/LIMIT \d{3,}/.test(sql)) seen.add(sql);
          return original(sql, params);
        }) as never;
      }
    };
    const transaction = t.driver.transaction.bind(t.driver);
    watch(t.driver);
    t.driver.transaction = ((fn: (tx: SqlExecutor) => Promise<unknown>) => transaction((tx) => (watch(tx), fn(tx)))) as typeof t.driver.transaction;
    await tamper(t.driver, 'DELETE FROM audit_seals', 'DELETE FROM audit_chain');
    await t.cuadra.integrity.ensureSealed();
    await verify();
    expect(seen.size).toBeGreaterThanOrEqual(6);
    for (const sql of [...seen]) {
      const nulls = Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => null);
      const plan = await t.driver.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, nulls);
      expect(plan.map((p) => p.detail).join('; '), sql).not.toContain('TEMP B-TREE');
    }
  });
});

describe('muestra de problemas', () => {
  it('se reparte entre los tipos y cuenta el total', () => {
    const sink = new ProblemSink();
    for (let i = 0; i < 1_000; i++) sink.add({ code: 'movement_changed', transactionId: `${i}`, accountId: 'a', seq: i });
    sink.add({ code: 'chain_gap', pos: 7 });
    sink.addRange(1, 1_000_000_000, (seq) => ({ code: 'seq_gap', accountId: 'a', seq }));
    expect(sink.count).toBe(1_000_001_001);
    expect(sink.sample()).toHaveLength(MAX_PROBLEMS);
    expect(sink.sample()).toContainEqual({ code: 'chain_gap', pos: 7 });
  });
});
