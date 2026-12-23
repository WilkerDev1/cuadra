// Dos equipos de verdad, cada uno con su base: el del cliente, que lleva su libro, y el de su contador. Ayudas de
// PRUEBA para services/reviews.ts y services/questions.ts.
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Cuadra } from '../index';
import type { FieldValue, FieldValues, Id, IntegrityReport } from '../types';

const DOP = { code: 'DOP', minorDigits: 2 } as const;

export interface TwoBooks {
  /** El cliente. */
  client: TestCuadra;
  /** Su contador. */
  office: TestCuadra;
  ws: Id;
  bank: Id;
  cash: Id;
  category: Id;
  contact: Id;
  /** etiqueta → opción. */
  o: Record<string, Id>;
  /** Movimientos del cliente, por nombre. */
  tx: Record<'luz' | 'agua' | 'venta' | 'raro' | 'mayo', Id>;
  opt(label: string): FieldValue;
  cat(label: string): FieldValues;
  /** El libro del cliente tal como lo manda. */
  book(opts?: { password?: string }): Promise<string>;
  /** El contador abre lo que hay ahora en el libro del cliente. */
  send(): ReturnType<Cuadra['reviews']['openBook']>;
  /** El contador devuelve y el cliente lo lee. */
  giveBack(): ReturnType<Cuadra['reviews']['read']>;
  labelOf(who: TestCuadra, id: Id): Promise<string | null>;
  verify(who: TestCuadra): Promise<IntegrityReport>;
  close(): Promise<void>;
}

export async function twoBooks(): Promise<TwoBooks> {
  const client = await createTestCuadra({ seed: 1 });
  const office = await createTestCuadra({ seed: 2 });
  const c = client.cuadra;
  const ws = (await c.workspaces.create({ name: 'Colmado Ejemplo', currency: DOP })).value.id;
  const bank = (await c.accounts.create({ workspaceId: ws, name: 'Banco', type: 'bank', opening: { amountMinor: 1_000_000, date: '2026-04-01', direction: 'in' } })).value.id;
  const cash = (await c.accounts.create({ workspaceId: ws, name: 'Caja', type: 'cash' })).value.id;
  const cat = (await c.fields.create({
    workspaceId: ws, label: 'Categoría', type: 'list', role: 'category',
    options: [{ label: 'Luz', appliesTo: 'out' }, { label: 'Agua', appliesTo: 'out' }, { label: 'Ventas', appliesTo: 'in' }, { label: 'Varios' }],
  })).value;
  const who = (await c.fields.create({ workspaceId: ws, label: 'Contacto', type: 'list', role: 'contact', options: [{ label: 'Edesur' }, { label: 'Ana' }] })).value;
  const o = Object.fromEntries([...cat.options, ...who.options].map((x) => [x.label, x.id]));
  const opt = (label: string): FieldValue => ({ type: 'list', optionId: o[label]! });
  const catOf = (label: string): FieldValues => ({ [cat.id]: opt(label) });
  const add = async (kind: 'income' | 'expense', amountMinor: number, date: string, description: string, values: FieldValues = {}) =>
    (await c.transactions.create({ accountId: bank, kind, amountMinor, date, description, values })).value.id;
  const tx = {
    luz: await add('expense', 320_000, '2026-06-03', 'Pago Edesur', catOf('Varios')),
    agua: await add('expense', 45_000, '2026-06-04', 'CAASD'),
    venta: await add('income', 1_250_000, '2026-06-05', 'Venta del día', catOf('Ventas')),
    raro: await add('expense', 450_000, '2026-06-06', 'Transferencia J. P.'),
    mayo: await add('expense', 90_000, '2026-05-12', 'Gasoil', catOf('Varios')),
  };
  const books: TwoBooks = {
    client, office, ws, bank, cash, category: cat.id, contact: who.id, o, tx, opt, cat: catOf,
    book: async (opts = {}) => (await c.backup.export({ scope: 'workspace', workspaceId: ws, ...opts })).text,
    send: async () => office.cuadra.reviews.openBook(await books.book()),
    async giveBack() {
      const { text } = await office.cuadra.reviews.export(ws, { from: 'Ana Contadora', period: '2026-06' });
      return c.reviews.read(text);
    },
    async labelOf(w, id) {
      const v = (await w.cuadra.transactions.get(id)).values[cat.id];
      if (v?.type !== 'list') return null;
      const fields = await w.cuadra.fields.list(ws, { includeInactive: true });
      return fields.flatMap((f) => f.options).find((x) => x.id === v.optionId)?.label ?? '?';
    },
    verify: (w) => w.cuadra.integrity.verify(ws),
    async close() {
      await client.driver.close();
      await office.driver.close();
    },
  };
  return books;
}
