// Libro sintético para medir: un espacio con N movimientos repartidos en tres años hasta hoy, con categorías,
// contactos, transferencias, anulados e historial. Determinista (misma semilla → mismo libro) y ficticio.
import type { Cuadra, Id, SqlDriver, SqlValue } from '../../src/core';
import { addDays } from '../../src/core/dates';
import { insertSql, recordValues, toJson } from '../../src/core/sql/rows';
import { buildSearchText } from '../../src/core/text';

export interface BenchBook {
  ws: Id;
  accounts: Id[];
  category: Id;
  categoryOptions: Id[];
  today: string;
  count: number;
}

const DAYS = 3 * 365;
const SUBJECTS = ['café', 'arroz', 'detergente', 'refrescos', 'pan', 'gas', 'luz', 'internet', 'transporte', 'papelería', 'víveres', 'reparación'];
const CATEGORIES = ['Ventas', 'Compras', 'Servicios', 'Nómina', 'Alquiler', 'Impuestos', 'Transporte', 'Publicidad', 'Mantenimiento', 'Comisiones', 'Donaciones', 'Otros'];

/** mulberry32: basta para repartir datos de prueba. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Crea la estructura con los servicios y los movimientos con SQL directo (en modo mantenimiento). */
export async function seedBook(cuadra: Cuadra, driver: SqlDriver, ids: { next(): string }, opts: { count: number; today: string }): Promise<BenchBook> {
  const { count, today } = opts;
  const ws = (await cuadra.workspaces.create({ name: 'Libro de medición' })).value.id;
  const accounts: Id[] = [];
  for (const name of ['Caja', 'Banco', 'Ahorro', 'Tarjeta', 'Billetera']) {
    accounts.push((await cuadra.accounts.create({ workspaceId: ws, name })).value.id);
  }
  const listField = async (label: string, role: 'category' | 'contact', options: string[]) =>
    (await cuadra.fields.create({ workspaceId: ws, label, type: 'list', role, options: options.map((o) => ({ label: o })) })).value;
  const category = await listField('Categoría', 'category', CATEGORIES);
  const contact = await listField('Contacto', 'contact', Array.from({ length: 200 }, (_, i) => `Contacto ${i + 1}`));
  const cats = category.options.map((o) => o.id);
  const contacts = contact.options.map((o) => o.id);

  const rnd = prng(20261222);
  const int = (n: number) => Math.floor(rnd() * n);
  const seq = new Map(accounts.map((a) => [a, 0]));
  const tx: SqlValue[][] = [];
  const values: SqlValue[][] = [];
  const audit: SqlValue[][] = [];
  const changes: SqlValue[][] = [];
  const first = addDays(today, -(DAYS - 1));

  const push = (account: Id, kind: string, direction: string, amount: number, date: string, description: string, notes: string, group: Id | null, voided: boolean) => {
    const id = ids.next();
    const n = (seq.get(account) ?? 0) + 1;
    seq.set(account, n);
    const at = `${date}T15:00:00.000Z`;
    tx.push(
      recordValues('transactions', {
        id, workspace_id: ws, account_id: account, seq: n, kind, direction, amount_minor: amount, date, description, notes,
        search_text: buildSearchText(description, notes), status: voided ? 'voided' : 'active', void_reason: null,
        voided_at: voided ? at : null, voided_with_batch: 0, batch_id: null, transfer_group_id: group, recorded_at: at, updated_at: at,
      } as never),
    );
    return { id, at, n };
  };

  for (const a of accounts) push(a, 'opening', 'in', 5_000_000, first, 'Saldo inicial', '', null, false);
  while (tx.length < count) {
    const date = addDays(first, Math.floor((tx.length / count) * DAYS));
    const account = accounts[int(accounts.length)]!;
    const r = rnd();
    if (r < 0.04 && tx.length + 2 <= count) {
      const others = accounts.filter((x) => x !== account);
      const group = ids.next();
      const amount = 1_000 + int(500_000);
      push(account, 'transfer', 'out', amount, date, 'Transferencia', '', group, false);
      push(others[int(others.length)]!, 'transfer', 'in', amount, date, 'Transferencia', '', group, false);
      continue;
    }
    const income = r < 0.52;
    const description = `${income ? 'Venta' : 'Compra'} de ${SUBJECTS[int(SUBJECTS.length)]} ${1 + int(9_000)}`;
    const notes = rnd() < 0.2 ? `Factura B02-${int(1_000_000)}` : '';
    const amount = 100 + int(300_000);
    const row = push(account, income ? 'income' : 'expense', income ? 'in' : 'out', amount, date, description, notes, null, rnd() < 0.02);
    values.push(recordValues('transaction_field_values', { transaction_id: row.id, field_id: category.id, value_option_id: cats[int(cats.length)]! } as never));
    if (rnd() < 0.5) {
      values.push(recordValues('transaction_field_values', { transaction_id: row.id, field_id: contact.id, value_option_id: contacts[int(contacts.length)]! } as never));
    }
    // Cuatro de cada diez se anotaron a mano: cada uno dejó su acción y su instantánea en el historial.
    if (rnd() < 0.4) {
      const action = ids.next();
      audit.push(
        recordValues('audit_log', {
          id: action, workspace_id: ws, at: row.at, action: 'create', entity_type: 'transaction', entity_id: row.id, account_id: account,
          batch_id: null, message: 'audit.tx.create', params: toJson({ seq: row.n, amountMinor: amount, description, date }), meta: null,
        } as never),
      );
      changes.push(
        recordValues('audit_log_changes', {
          action_id: action, ord: 0, entity_id: row.id, path: '*', old_value: null,
          new_value: toJson({ accountId: account, seq: row.n, amountMinor: amount, date, description, notes, status: 'active' }),
        } as never),
      );
    }
  }

  await driver.transaction(async (t) => {
    const now = new Date().toISOString();
    await t.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', ?)", [now]);
    await t.runMany(insertSql('transactions'), tx);
    await t.runMany(insertSql('transaction_field_values'), values);
    await t.runMany(insertSql('audit_log'), audit);
    await t.runMany(insertSql('audit_log_changes'), changes);
    for (const [a, n] of seq) await t.run('UPDATE accounts SET next_seq = ? WHERE id = ?', [n + 1, a]);
    await t.run("DELETE FROM settings WHERE scope_id = '' AND key = 'sys.maintenance'");
  });
  return { ws, accounts, category: category.id, categoryOptions: cats, today, count: tx.length };
}
