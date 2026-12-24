// Libros al azar con todo lo raro, para comparar la forma vieja de una consulta con la nueva: anulados, transferencias,
// saldos iniciales, compras divididas, abonos a deudas, sin categoría ni persona, categorías fusionadas y
// desactivadas, fechas y horas repetidas (decide el id), conceptos que solo cambian en mayúsculas o tildes, otro libro
// en otra moneda y uno archivado. Las filas van por SQL y sin disparadores, como al restaurar.
import { addDays } from '../core/dates';
import type { SqlExecutor, SqlValue } from '../core/ports';
import { insertSql, recordValues } from '../core/sql/rows';
import { buildSearchText } from '../core/text';
import type { Id, IsoDate } from '../core/types';
import { createTestCuadra, type TestCuadra } from './harness';
import { prng } from './prng';

export interface RandomBook extends TestCuadra {
  /** El libro principal y uno en dólares. */
  ws: Id;
  other: Id;
  archived: Id;
  accounts: Id[];
  categoryField: Id;
  contactField: Id;
  categories: Id[];
  contacts: Id[];
  taxes: Id[];
}

const WORDS = ['Café', 'café', 'CAFÉ', 'Cafe', 'Compra de papel', 'compra de PAPEL', 'Pago de luz', 'Luz 4532', 'Luz 8871', 'Alquiler', 'Gasolina', 'Gasolina ', 'Almuerzo', 'Asesoría', 'ASESORIA', 'Nómina', 'Ñame', 'ñame', '100%', 'a_b', 'comision banco', 'Comisión banco'];
const START: IsoDate = '2026-01-01';

export async function randomBook(opts: { seed: number; movements?: number; /** Parte de conceptos que no se repiten. */ unique?: number; days?: number }): Promise<RandomBook> {
  const { seed, movements = 400, unique = 0.3, days = 40 } = opts;
  const rng = prng(seed);
  const t = await createTestCuadra({ seed, today: addDays(START, days) });
  const c = t.cuadra;
  const space = async (name: string, code: string) => (await c.workspaces.create({ name, currency: { code, minorDigits: 2 } })).value.id;
  const [ws, other, archived] = [await space(`Libro ${seed}`, 'DOP'), await space('En dólares', 'USD'), await space('Viejo', 'DOP')];
  const taxes = [
    (await c.taxes.create({ workspaceId: ws, name: 'ITBIS', kind: 'vat', rateBp: 1800 })).value.id,
    (await c.taxes.create({ workspaceId: ws, name: 'ITBIS reducido', kind: 'vat', rateBp: 1600 })).value.id,
    (await c.taxes.create({ workspaceId: ws, name: 'Retención', kind: 'withholding', rateBp: 1000 })).value.id,
  ];

  const structure = async (space: Id) => {
    const accounts: Id[] = [];
    for (const [name, type] of [['Caja', 'cash'], ['Banco', 'bank'], ['Ahorro', 'savings'], ['Guardada', 'cash']] as const) {
      accounts.push((await c.accounts.create({ workspaceId: space, name, type })).value.id);
    }
    const category = (await c.fields.create({ workspaceId: space, label: 'Categoría', type: 'list', role: 'category', options: ['Ventas', 'Compras', 'Luz', 'Alquiler', 'Nómina', 'Vieja', 'Fusionada'].map((label) => ({ label })) })).value;
    const contact = (await c.fields.create({ workspaceId: space, label: 'Persona', type: 'list', role: 'contact', options: ['Ana', 'Beto', 'Caro', 'Dani', 'Ana María'].map((label) => ({ label })) })).value;
    const text = (await c.fields.create({ workspaceId: space, label: 'Referencia', type: 'text', role: 'reference' })).value;
    return { accounts, category, contact, text };
  };
  const books = [{ ws, ...(await structure(ws)), weight: 0.85 }, { ws: other, ...(await structure(other)), weight: 0.1 }, { ws: archived, ...(await structure(archived)), weight: 0.05 }];

  const at = () => `2026-01-0${rng.int(1, 3)}T1${rng.int(0, 2)}:00:00.000Z`;
  const date = () => addDays(START, rng.int(0, days + 5));
  const concept = () => (rng.chance(unique) ? `Compra ${rng.pick(['de café', 'de papel', 'rara', 'de luz'])} ${rng.int(1, 100_000)}` : rng.pick(WORDS));

  await t.driver.transaction(async (tx) => {
    await tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', '')");
    const seq = new Map<Id, number>();
    const put = async (book: (typeof books)[number], account: Id, row: { kind: string; direction: string; date: IsoDate; description: string; status?: string; group?: Id; recordedAt?: string }) => {
      const id = t.ids.next();
      const n = (seq.get(account) ?? 0) + 1;
      seq.set(account, n);
      const stamp = row.recordedAt ?? at();
      const voided = row.status === 'voided';
      await tx.run(insertSql('transactions'), recordValues('transactions', {
        id, workspace_id: book.ws, account_id: account, seq: n, kind: row.kind, direction: row.direction, amount_minor: rng.chance(0.03) ? 0 : rng.pick([100, 2500, 2500, 99_999, rng.int(1, 500_000)]),
        date: row.date, description: row.description, notes: '', search_text: buildSearchText(row.description, ''), status: voided ? 'voided' : 'active',
        void_reason: null, voided_at: voided ? stamp : null, voided_with_batch: 0, batch_id: null, transfer_group_id: row.group ?? null, recorded_at: stamp, updated_at: stamp,
      } as never));
      return id;
    };
    const extras = async (book: (typeof books)[number], id: Id, direction: string) => {
      const value = (field: Id, column: 'value_option_id' | 'value_text', v: SqlValue) => tx.run(`INSERT INTO transaction_field_values (transaction_id, field_id, ${column}) VALUES (?, ?, ?)`, [id, field, v]);
      if (rng.chance(0.75)) await value(book.category.id, 'value_option_id', rng.pick(book.category.options).id);
      if (rng.chance(0.45)) await value(book.contact.id, 'value_option_id', rng.pick(book.contact.options).id);
      if (rng.chance(0.15)) await value(book.text.id, 'value_text', rng.chance(0.5) ? 'B0100000012' : `F-${rng.int(1, 99)}`);
      if (book.ws === ws && rng.chance(0.35)) {
        for (const tax of new Set([rng.pick(taxes), ...(rng.chance(0.2) ? [rng.pick(taxes)] : [])])) {
          await tx.run('INSERT INTO transaction_taxes (transaction_id, tax_id, base_minor, amount_minor) VALUES (?, ?, 100, 18)', [id, tax]);
        }
      }
      return direction;
    };
    const debt = t.ids.next();
    await tx.run("INSERT INTO debts (id, workspace_id, side, name, created_at, updated_at) VALUES (?, ?, 'owe', 'Proveedor', '', '')", [debt, ws]);

    for (let n = 0; n < movements; n++) {
      const roll = rng.next();
      const book = roll < books[0]!.weight ? books[0]! : roll < books[0]!.weight + books[1]!.weight ? books[1]! : books[2]!;
      const account = rng.pick(book.accounts);
      const income = rng.chance(0.4);
      const base = { date: date(), description: concept(), status: rng.chance(0.08) ? 'voided' : 'active' };
      const shape = rng.next();
      if (shape < 0.06) {
        const group = t.ids.next();
        const to = rng.pick(book.accounts.filter((a) => a !== account));
        await put(book, account, { ...base, kind: 'transfer', direction: 'out', group });
        await put(book, to, { ...base, kind: 'transfer', direction: 'in', group });
      } else if (shape < 0.12) {
        const group = t.ids.next();
        const stamp = at();
        for (let part = 0; part < rng.int(2, 3); part++) {
          const id = await put(book, account, { ...base, status: 'active', kind: income ? 'income' : 'expense', direction: income ? 'in' : 'out', recordedAt: stamp });
          await extras(book, id, income ? 'in' : 'out');
          await tx.run('INSERT INTO transaction_groups (transaction_id, group_id, created_at) VALUES (?, ?, ?)', [id, group, stamp]);
        }
      } else {
        const kind = shape < 0.13 ? 'opening' : income ? 'income' : 'expense';
        const opening = kind === 'opening' && !(await tx.get("SELECT 1 FROM transactions WHERE account_id = ? AND kind = 'opening'", [account]));
        const id = await put(book, account, { ...base, kind: opening ? 'opening' : income ? 'income' : 'expense', direction: income ? 'in' : 'out' });
        await extras(book, id, income ? 'in' : 'out');
        if (book.ws === ws && !income && !opening && rng.chance(0.05)) {
          await tx.run("INSERT INTO debt_entries (id, debt_id, kind, date, note, transaction_id, voided_at, created_at) VALUES (?, ?, 'payment', ?, '', ?, ?, '')", [t.ids.next(), debt, base.date, id, rng.chance(0.2) ? 'x' : null]);
        }
      }
    }
    for (const book of books) {
      const [kept, gone, merged] = [book.category.options[0]!.id, book.category.options[5]!.id, book.category.options[6]!.id];
      await tx.run("UPDATE field_options SET deactivated_at = 'x' WHERE id = ?", [gone]);
      await tx.run("UPDATE field_options SET deactivated_at = 'x', merged_into_id = ? WHERE id = ?", [kept, merged]);
      await tx.run("UPDATE field_options SET deactivated_at = 'x', merged_into_id = ? WHERE id = ?", [book.contact.options[0]!.id, book.contact.options[4]!.id]);
      await tx.run("UPDATE accounts SET archived_at = 'x' WHERE id = ?", [book.accounts[3]!]);
      for (const [account, next] of seq) await tx.run('UPDATE accounts SET next_seq = ? WHERE id = ?', [next + 1, account]);
    }
    for (const option of books[0]!.category.options.slice(0, 3)) {
      for (const direction of ['in', 'out']) if (rng.chance(0.5)) await tx.run('INSERT INTO option_taxes (option_id, direction, tax_id) VALUES (?, ?, ?)', [option.id, direction, rng.pick(taxes)]);
    }
    await tx.run("UPDATE workspaces SET archived_at = 'x' WHERE id = ?", [archived]);
    await tx.run("DELETE FROM settings WHERE scope_id = '' AND key = 'sys.maintenance'");
  });
  const main = books[0]!;
  return {
    ...t, ws, other, archived, accounts: main.accounts, categoryField: main.category.id, contactField: main.contact.id,
    categories: main.category.options.map((o) => o.id), contacts: main.contact.options.map((o) => o.id), taxes,
  };
}

/** Para las consultas de referencia que necesitan leer directamente. */
export type Reader = Pick<SqlExecutor, 'all' | 'get'>;
