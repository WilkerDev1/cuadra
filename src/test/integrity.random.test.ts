// Propiedad: haga lo que haga la app, el libro verifica; toque lo que toque alguien por fuera, deja de verificar.
// Operaciones aleatorias deterministas con cierres, reaperturas, arqueos, señales y códigos de por medio.
import { describe, expect, it } from 'vitest';
import { DomainError, isDomainError } from '../core/errors';
import { addDays } from '../core/dates';
import type { Id, IsoDate } from '../core/types';
import { createTestCuadra, type TestCuadra } from './harness';
import { prng } from './prng';
import { tamper } from './tamper';

/** Lo que la app puede contestar que no a una operación al azar; cualquier otro error es un fallo. */
const EXPECTED = ['period_closed', 'closing_date_invalid', 'closing_not_latest', 'closing_already_reopened', 'already_voided', 'not_voided', 'merge_same_option', 'option_inactive', 'not_found', 'debt_settled', 'debt_not_settled', 'debt_has_balance', 'debt_side_mismatch', 'debt_transaction_linked', 'account_change_forbidden', 'transfer_same_account', 'movement_reconciled', 'invalid_date'] as const;

async function history(seed: number, steps: number, check: (h: TestCuadra, ws: Id, step: number) => Promise<void>) {
  const h = await createTestCuadra({ seed, today: '2026-01-10' });
  const c = h.cuadra;
  const rng = prng(seed);
  const ws = (await c.workspaces.create({ name: `Azar ${seed}` })).value.id;
  const accounts: Id[] = [];
  for (const name of ['Caja', 'Banco', 'Ahorro']) {
    accounts.push((await c.accounts.create({ workspaceId: ws, name, opening: { amountMinor: 100_000, direction: 'in', date: '2025-12-31' } })).value.id);
  }
  const cat = (await c.fields.create({ workspaceId: ws, label: 'Categoría', type: 'list', role: 'category', options: ['A', 'B', 'C', 'D'].map((label) => ({ label })) })).value;
  const weight = (await c.fields.create({ workspaceId: ws, label: 'Peso', type: 'number' })).value;
  const txs: Id[] = [];
  const batches: Id[] = [];
  const closings: Id[] = [];
  const statements: Id[] = [];
  const debts: Id[] = [];
  const refused = new Map<string, number>();
  const done = new Map<string, number>();
  const date = (): IsoDate => addDays(h.clock.today(), -rng.int(0, 70));
  const amount = () => rng.int(1, 90_000);
  const values = () => ({
    [cat.id]: { type: 'list' as const, optionId: rng.pick(cat.options).id },
    ...(rng.chance(0.5) ? { [weight.id]: { type: 'number' as const, value: rng.next() * 1_000 } } : {}),
  });

  /** A mano: se marca todo hasta una fecha y se termina con lo que suma. */
  const reconcile = async (accountId: Id, throughDate: IsoDate, finish: boolean) => {
    const open = await c.reconciliation.current(accountId);
    const { id } = (open ?? (await c.reconciliation.start({ accountId, closingMinor: 0, throughDate })).value).statement;
    const { reconciledMinor } = (await c.reconciliation.markBefore(id)).value;
    await c.reconciliation.update(id, { closingMinor: reconciledMinor });
    if (finish) statements.push((await c.reconciliation.finish(id)).value.statement.id);
  };

  const operations: Array<[number, string, () => Promise<unknown>]> = [
    [30, 'crear', async () => txs.push((await c.transactions.create({ accountId: rng.pick(accounts), kind: rng.chance(0.6) ? 'income' : 'expense', amountMinor: amount(), date: date(), description: `M${rng.int(1, 9)}`, values: rng.chance(0.7) ? values() : {} })).value.id)],
    [8, 'transferir', async () => txs.push((await c.transactions.createTransfer({ fromAccountId: accounts[0]!, toAccountId: rng.pick(accounts.slice(1)), amountMinor: amount(), date: date(), description: 'Traspaso' })).value.in.id)],
    [14, 'editar', () => c.transactions.update(rng.pick(txs), rng.chance(0.6) ? { amountMinor: amount() } : rng.chance(0.5) ? { date: date() } : { notes: `nota ${rng.int(1, 99)}` })],
    [9, 'anular', () => c.transactions.void(rng.pick(txs), 'azar')],
    [5, 'restaurar', () => c.transactions.restore(rng.pick(txs))],
    [4, 'pasar de cuenta', async () => txs.push((await c.transactions.moveToAccount(rng.pick(txs), rng.pick(accounts))).value.id)],
    [2, 'motivo', () => c.transactions.setVoidReason(rng.pick(txs), `motivo ${rng.int(1, 9)}`)],
    [3, 'deuda', async () => debts.push((await c.debts.create({ workspaceId: ws, side: rng.chance(0.5) ? 'owe' : 'owed', name: `D${rng.int(1, 9)}`, initial: { amountMinor: amount(), date: date() } })).value.id)],
    [8, 'abonar', async () => debts.length > 0 && (rng.chance(0.5) ? c.debts.addPayment(rng.pick(debts), { transactionId: rng.pick(txs) }) : c.debts.addPayment(rng.pick(debts), { accountId: rng.pick(accounts), amountMinor: amount(), date: date() }))],
    [4, 'cerrar deuda', async () => debts.length > 0 && c.debts.settle(rng.pick(debts), rng.chance(0.6) ? 'paid' : 'forgiven')],
    [2, 'reabrir deuda', async () => debts.length > 0 && c.debts.reopen(rng.pick(debts))],
    [7, 'lote', async () => {
      const r = await c.batches.capture({ workspaceId: ws, accountId: rng.pick(accounts), kind: 'expense', date: date(), controlTotalMinor: null, rows: Array.from({ length: rng.int(1, 5) }, () => ({ amount: amount(), description: 'fila', values: values() })) });
      if (r.status === 'saved') batches.push(r.batchId);
    }],
    [3, 'anular lote', async () => batches.length > 0 && c.batches.void(rng.pick(batches), 'azar')],
    [3, 'restaurar lote', async () => batches.length > 0 && c.batches.restore(rng.pick(batches))],
    [1, 'fusionar', () => c.fields.mergeOptions(rng.pick(cat.options).id, cat.options[0]!.id)],
    [5, 'arqueo', async () => {
      const accountId = rng.pick(accounts);
      const { expectedMinor } = await c.cash.expected(accountId);
      return c.cash.count({ accountId, countedMinor: Math.max(0, expectedMinor + rng.int(-5_000, 5_000)), ...(rng.chance(0.5) ? { adjustment: {} } : {}) });
    }],
    [4, 'cerrar', async () => {
      const closing = (await c.closings.close(ws, { throughDate: addDays(h.clock.today(), -rng.int(10, 60)) })).value;
      closings.push(closing.id);
      expect(await c.integrity.verifyCode(closing.code!)).toMatchObject({ status: 'match' });
    }],
    [4, 'reabrir', async () => {
      const last = await c.closings.current(ws);
      if (last === null) throw new DomainError('not_found');
      await c.closings.reopen(rng.chance(0.3) ? rng.pick(closings) : last.id, 'azar');
    }],
    [4, 'conciliar', () => reconcile(rng.pick(accounts), addDays(h.clock.today(), -rng.int(5, 40)), rng.chance(0.8))],
    [2, 'reabrir conciliación', async () => {
      const id = statements.pop();
      if (id === undefined) return;
      try {
        await c.reconciliation.reopen(id);
      } catch (e) {
        if (!isDomainError(e, 'statement_open') && !isDomainError(e, 'statement_done')) throw e;
      }
    }],
    [3, 'señal', async () => {
      const list = await c.signals.list(ws);
      if (list.length > 0) await c.signals.review(rng.pick(list).key, 'vista');
    }],
    [3, 'código', async () => {
      const doc = await c.reports.build(ws, c.reports.preset('summary', { preset: 'last_month' }));
      const { code } = await c.reports.issueCode(ws, doc, 'Mes');
      expect(await c.integrity.verifyCode(code)).toMatchObject({ status: 'match' });
    }],
    [3, 'días', async () => h.clock.advance(rng.int(1, 9) * 86_400_000)],
  ];
  const total = operations.reduce((sum, [w]) => sum + w, 0);
  await operations[0]![2]();
  for (let i = 0; i < steps; i++) {
    let r = rng.next() * total;
    const [, name, run] = operations.find(([w]) => (r -= w) < 0) ?? operations[0]!;
    try {
      await run();
      done.set(name, (done.get(name) ?? 0) + 1);
    } catch (e) {
      const code = EXPECTED.find((x) => isDomainError(e, x));
      if (code === undefined) throw e;
      refused.set(code, (refused.get(code) ?? 0) + 1);
      // El rechazo sale del servicio, con la fecha para explicarlo, y no del trigger de debajo.
      if (isDomainError(e, 'period_closed')) expect(e.details?.['throughDate'], name).toMatch(/^2/);
    }
    if (i % 60 === 59) await check(h, ws, i);
  }
  await reconcile(accounts[0]!, h.clock.today(), true); // que quede al menos una terminada
  return { h, ws, rng, done, refused };
}

const intact = async (h: TestCuadra, ws: Id, step: number) => {
  const r = await h.cuadra.integrity.verify(ws);
  expect(r.problems, `paso ${step}`).toEqual([]);
};

describe('propiedad del libro', () => {
  for (const seed of [11, 2027]) {
    it(`semilla ${seed}: la app nunca rompe la cadena y cualquier cambio por fuera se nota`, async () => {
      const { h, ws, rng, done, refused } = await history(seed, 300, intact);
      try {
        await intact(h, ws, -1);
        for (const name of ['editar', 'anular', 'lote', 'arqueo', 'cerrar', 'reabrir', 'conciliar', 'código']) expect(done.get(name) ?? 0, name).toBeGreaterThan(0);
        expect(refused.get('period_closed') ?? 0).toBeGreaterThan(0);
        expect(refused.get('movement_reconciled') ?? 0).toBeGreaterThan(0);
        const { fingerprint } = await h.cuadra.integrity.verify(ws);

        // Respaldo y vuelta: mismo libro, misma huella.
        const { text } = await h.cuadra.backup.export({ scope: 'all' });
        await h.cuadra.backup.restoreAll(text, { confirm: true });
        expect(await h.cuadra.integrity.verify(ws)).toMatchObject({ ok: true, fingerprint });

        // Una celda al azar de lo que está protegido, cada vez sobre el libro bueno.
        const cells: Array<[table: string, column: string, sql: string]> = [
          ['transactions', 'amount_minor', 'amount_minor + 1'],
          ['transactions', 'date', "CASE date WHEN '2026-01-01' THEN '2026-01-02' ELSE '2026-01-01' END"],
          ['transactions', 'description', "description || '.'"],
          ['transactions', 'recorded_at', "'2020-01-01T00:00:00.000Z'"],
          ['transaction_field_values', 'value_number', 'value_number + 0.000001'],
          ['audit_log', 'params', "'{}'"],
          ['audit_log', 'at', "'2020-01-01T00:00:00.000Z'"],
          ['audit_log_changes', 'new_value', "'0.5'"],
          ['audit_chain', 'prev_hash', "'x'"],
          ['audit_seals', 'hash', "substr(hash, 2) || CASE substr(hash, 1, 1) WHEN '0' THEN '1' ELSE '0' END"],
          ['cash_counts', 'counted_minor', 'counted_minor + 1'],
          ['statements', 'closing_minor', 'closing_minor + 1'],
          ['period_closings', 'through_date', "date(through_date, '+1 day')"],
          ['verification_codes', 'title', "title || '.'"],
        ];
        for (const [table, column, expression] of cells) {
          const scope = ['audit_log', 'transactions', 'cash_counts', 'statements', 'period_closings', 'verification_codes'].includes(table) ? `workspace_id = '${ws}'` : '1 = 1';
          const where = table === 'statements' ? `${scope} AND status = 'done'` : column === 'value_number' ? 'value_number IS NOT NULL' : column === 'params' ? `${scope} AND params <> '{}'` : table === 'audit_chain' ? `scope = '${ws}'` : scope;
          const n = Number((await h.driver.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`))!.n);
          expect(n, table).toBeGreaterThan(0);
          const key = table === 'transaction_field_values' ? 'transaction_id, field_id' : table === 'audit_log_changes' ? 'action_id, ord' : table === 'audit_seals' ? 'transaction_id, action_id' : table === 'audit_chain' ? 'action_id' : 'id';
          await tamper(h.driver, `UPDATE ${table} SET ${column} = ${expression} WHERE (${key}) = (SELECT ${key} FROM ${table} WHERE ${where} ORDER BY ${key} LIMIT 1 OFFSET ${rng.int(0, n - 1)})`);
          expect((await h.cuadra.integrity.verify(ws)).ok, `${table}.${column}`).toBe(false);
          await h.cuadra.backup.restoreAll(text, { confirm: true });
        }
        await intact(h, ws, -2);
      } finally {
        await h.driver.close();
      }
    }, 60_000);
  }
});
