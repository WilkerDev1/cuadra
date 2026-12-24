// El despacho de ejemplo (impuestos, facturas, libros, deudas, fijos) con tres años de movimientos encima: 50 000 más, cada
// uno con su línea en el historial. Para medir.
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { prng } from '../../test/prng';
import { addDays } from '../dates';
import type { SqlValue } from '../ports';
import { insertSql, recordValues, toJson } from '../sql/rows';
import { buildSearchText } from '../text';
import type { Id } from '../types';
import { QUESTIONS_TODAY } from './questions.testkit';
import type { AgentSession } from './session';
import { strictSession } from './session.testkit';

export const BIG = 50_000;
const DAYS = 3 * 365;

export async function bigBook(): Promise<{ t: TestCuadra; ws: Id; session: AgentSession }> {
  const t = await createTestCuadra({ today: QUESTIONS_TODAY });
  const ws = (await t.cuadra.demo.seed('despacho')).value.workspace.id;
  // Todo encendido y con algo dentro: presupuesto, metas y suscripciones también cuentan.
  await t.cuadra.settings.setWs(ws, 'modules', Object.fromEntries(['invoices', 'taxes', 'books', 'budget', 'goals', 'subscriptions', 'small_spend', 'san'].map((m) => [m, true])));
  const accounts = (await t.cuadra.accounts.list(ws)).filter((a) => a.heldFor === undefined && a.type !== 'card').map((a) => a.id);
  const fields = await t.cuadra.fields.list(ws);
  const [category, contact] = [fields.find((f) => f.role === 'category')!, fields.find((f) => f.role === 'contact')!];
  const vat = (await t.cuadra.taxes.list(ws)).find((x) => x.kind === 'vat')!.id;
  const usable = (dir: 'in' | 'out') => category.options.filter((o) => o.active && (o.appliesTo === dir || o.appliesTo === 'both')).map((o) => o.id);
  const [ins, outs, people] = [usable('in'), usable('out'), contact.options.map((o) => o.id)];
  await t.cuadra.budgets.set(ws, { optionId: outs[0]!, direction: 'out', amountMinor: 5_000_000, fromMonth: '2026-06' }).catch(() => undefined);
  await t.cuadra.goals.create({ workspaceId: ws, accountId: accounts[0]!, name: 'Equipo nuevo', targetMinor: 900_000 });

  const rng = prng(50);
  const seq = new Map((await t.driver.all<{ id: Id; next_seq: number }>('SELECT id, next_seq FROM accounts')).map((r) => [r.id, Number(r.next_seq)]));
  const rows: SqlValue[][] = [];
  const values: SqlValue[][] = [];
  const taxes: SqlValue[][] = [];
  const audit: SqlValue[][] = [];
  const changes: SqlValue[][] = [];
  while (rows.length < BIG) {
    const [id, account, income] = [t.ids.next(), rng.pick(accounts), rng.chance(0.5)];
    const amount = rng.int(100, 300_000);
    const date = addDays(QUESTIONS_TODAY, -rng.int(0, DAYS));
    const at = `${date}T15:00:00.000Z`;
    const description = `${income ? 'Cobro' : 'Compra'} de ${rng.pick(['café', 'papel', 'gasolina', 'asesoría', 'almuerzo'])} ${rng.int(1, 9_000)}`;
    const n = seq.get(account)!;
    seq.set(account, n + 1);
    rows.push(recordValues('transactions', {
      id, workspace_id: ws, account_id: account, seq: n, kind: income ? 'income' : 'expense', direction: income ? 'in' : 'out', amount_minor: amount, date, description, notes: '', search_text: buildSearchText(description, ''),
      status: 'active', void_reason: null, voided_at: null, voided_with_batch: 0, batch_id: null, transfer_group_id: null, recorded_at: at, updated_at: at,
    } as never));
    const list = (field: Id, option: Id) => values.push(recordValues('transaction_field_values', { transaction_id: id, field_id: field, value_option_id: option } as never));
    if (rng.chance(0.95)) list(category.id, rng.pick(income ? ins : outs));
    if (rng.chance(0.5)) list(contact.id, rng.pick(people));
    if (rng.chance(0.3)) taxes.push([id, vat, amount, Math.floor((amount * 18) / 118)]);
    const action = t.ids.next();
    audit.push(recordValues('audit_log', { id: action, workspace_id: ws, at, action: 'create', entity_type: 'transaction', entity_id: id, account_id: account, batch_id: null, message: 'audit.tx.create', params: toJson({ seq: n, amountMinor: amount, description, date }), meta: null } as never));
    changes.push(recordValues('audit_log_changes', { action_id: action, ord: 0, entity_id: id, path: '*', old_value: null, new_value: toJson({ accountId: account, seq: n, amountMinor: amount, date, description, notes: '', status: 'active' }) } as never));
  }
  await t.driver.transaction(async (tx) => {
    await tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', ?)", ['2026-06-15T12:00:00.000Z']);
    await tx.runMany(insertSql('transactions'), rows);
    await tx.runMany(insertSql('transaction_field_values'), values);
    await tx.runMany(insertSql('transaction_taxes'), taxes);
    await tx.runMany(insertSql('audit_log'), audit);
    await tx.runMany(insertSql('audit_log_changes'), changes);
    for (const [id, next] of seq) await tx.run('UPDATE accounts SET next_seq = ? WHERE id = ?', [next, id]);
    await tx.run("DELETE FROM settings WHERE scope_id = '' AND key = 'sys.maintenance'");
  });
  return { t, ws, session: strictSession(t, () => [ws]) };
}
