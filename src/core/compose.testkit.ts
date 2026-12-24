// Ayudas de PRUEBA para componer y deshacer: un libro con de todo y cinco pedidos que mezclan servicios. Personas, RNC y
// comprobantes inventados.
import type { ComposedCuadra } from './index';
import type { SqlDriver } from './ports';
import type { Actor, FieldValues, Id } from './types';
import { fiscalKit, ncf, type FiscalKit } from '../test/fiscalKit';

export const CLAUDE: Actor = { via: 'assistant', client: 'Claude', model: 'modelo-de-prueba' };
export const JPG = (n: number): Uint8Array => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, n, 0xff, 0xd9]);

export interface ComposeKit extends FiscalKit {
  debt: Id;
  rent: Id;
  friend: Id;
  supplier: Id;
  statement: Id;
  line: Id;
}

export async function composeKit(): Promise<ComposeKit> {
  const k = await fiscalKit();
  const c = k.cuadra;
  await c.transactions.setOpening(k.acc['banco']!, { amountMinor: 50_000_000, direction: 'in', date: '2026-01-01' });
  await c.transactions.setOpening(k.acc['caja']!, { amountMinor: 5_000_000, direction: 'in', date: '2026-01-01' });
  const supplier = await k.contact('Suplidora del Valle');
  const friend = await k.contact('Yudelka Ejemplo');
  const debt = (await c.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: supplier, amountMinor: 1_180_000, date: '2026-06-01', note: 'Mercancía a crédito' })).value.debt.id;
  const rent = (await c.schedules.create({
    workspaceId: k.ws, kind: 'expense', accountId: k.acc['banco']!, amountMinor: 1_500_000, description: 'Alquiler del local',
    values: { [k.categoryField]: { type: 'list', optionId: k.cat['alquiler']! } }, rule: { freq: 'month', every: 1, days: [5], startDate: '2026-06-05' },
  })).value.id;
  const start = await c.reconciliation.start({
    accountId: k.acc['banco']!, source: { kind: 'text', text: 'Fecha,Descripción,Débito,Crédito,Balance\n2026-06-12,COMISION MENSUAL,175.00,,499825.00' },
  });
  return { ...k, debt, rent, friend, supplier, statement: start.value.statement.id, line: start.value.lines[0]!.id };
}

const list = (optionId: Id) => ({ type: 'list' as const, optionId });

export type Operation = (c: ComposedCuadra, k: ComposeKit) => Promise<unknown>;
export const OPERATIONS: Readonly<Record<string, Operation>> = {
  'persona nueva, gasto, foto y comprobante': async (c, k) => {
    const person = (await c.contacts.create({ workspaceId: k.ws, name: 'Ferretería Los Primos', phone: '809-555-0101' })).value;
    const values: FieldValues = { [k.categoryField]: list(k.cat['mercancia']!), [k.field.contact]: list(person.id) };
    const spent = (await c.transactions.create({ accountId: k.acc['caja']!, kind: 'expense', amountMinor: 236_000, date: '2026-06-20', description: 'Pintura y brochas', values, taxes: [{ taxId: k.tax['itbis_18']! }] })).value;
    await c.attachments.add(spent.id, [{ name: 'recibo.jpg', bytes: JPG(1) }]);
    await c.vouchers.attach({ transactionId: spent.id }, { number: ncf('B01', 77), contactId: person.id });
  },
  'compra dividida y cuenta a medias': async (c, k) => {
    await c.transactions.createSplit({
      accountId: k.acc['banco']!, kind: 'expense', amountMinor: 450_000, date: '2026-06-21', description: 'Supermercado',
      parts: [{ amountMinor: 300_000, values: { [k.categoryField]: list(k.cat['mercancia']!) } }, { amountMinor: 150_000, values: { [k.categoryField]: list(k.cat['electricidad']!) } }],
    });
    await c.share.split({ workspaceId: k.ws, amountMinor: 240_000, date: '2026-06-21', description: 'Almuerzo', paidBy: 'me', accountId: k.acc['caja']!, others: [{ contactId: k.friend, amountMinor: 120_000 }] });
  },
  'abono a una deuda con retención': async (c, k) => {
    await c.debts.addPayment(k.debt, { accountId: k.acc['banco']!, amountMinor: 1_126_000, date: '2026-06-22', taxes: [{ taxId: k.tax['itbis_18']! }, { taxId: k.tax['ret_itbis_30']! }] });
    await c.contacts.update(k.supplier, { phone: '809-555-0142', notes: 'Se le retiene el 30 %' });
  },
  'un fijo registrado y otro nuevo': async (c, k) => {
    await c.schedules.post(k.rent, '2026-06-05', { amountMinor: 1_520_000 });
    await c.schedules.create({ workspaceId: k.ws, kind: 'expense', accountId: k.acc['banco']!, amountMinor: 200_000, description: 'Internet', rule: { freq: 'month', every: 1, days: [15], startDate: '2026-07-15' } });
  },
  'una línea del banco y un cambio a varios': async (c, k) => {
    await c.reconciliation.record(k.statement, [{ lineId: k.line, as: 'movement', values: { [k.categoryField]: list(k.cat['electricidad']!) } }]);
    await c.bulk.reclassify({ workspaceId: k.ws, select: { filter: { accountIds: [k.acc['banco']!], kinds: ['expense'] } }, set: { [k.categoryField]: list(k.cat['alquiler']!) } });
  },
};

/** La base entera, tabla por tabla. */
export async function dump(driver: SqlDriver): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const { name } of await driver.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")) {
    out[name] = await driver.all(`SELECT * FROM "${name}"`);
  }
  return out;
}

/** Lo que no es dinero y queda dicho para siempre: la hora, cuántos anulados hay, y lo archivado o retirado. */
const TRACES = new Set(['generatedAt', 'updatedAt', 'recordedAt', 'voidedCount']);
const gone = (x: unknown): boolean => typeof x === 'object' && x !== null && ((x as { active?: boolean }).active === false || ((x as { archivedAt?: string | null }).archivedAt ?? null) !== null);
const withoutTraces = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (key, v: unknown) => (TRACES.has(key) ? undefined : Array.isArray(v) ? v.filter((x) => !gone(x)) : v)));

/** Lo que la persona ve de su dinero: saldos, deudas, informe, libros e impuestos del mes. */
export async function money(k: ComposeKit): Promise<unknown> {
  const c = k.cuadra;
  const range = { from: '2026-06-01', to: '2026-06-30' };
  return withoutTraces({
    accounts: (await c.accounts.list(k.ws)).map((a) => [a.name, a.balanceMinor]),
    total: (await c.queries.balances(k.ws)).totalMinor,
    debts: (await c.debts.list(k.ws)).map((d) => [d.id, d.balanceMinor]),
    totals: await c.debts.totals(k.ws),
    report: await c.reports.build(k.ws, c.reports.preset('detailed', range)),
    trial: await c.books.trialBalance(k.ws, range),
    taxes: await c.taxes.position(k.ws, '2026-06'),
    agenda: await c.schedules.agenda(k.ws, range),
  });
}
