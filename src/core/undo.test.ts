import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import auditWords from '../i18n/es/audit';
import type { ColumnMapping, ComposedCuadra, FieldValue, Id } from './index';
import { CLAUDE, composeKit, dump, JPG, money, OPERATIONS, type ComposeKit } from './compose.testkit';
import { codeOf } from './services/movements.testkit';
import { INVERSES, undoOutlook } from './undo';
import { ncf } from '../test/fiscalKit';

let k: ComposeKit;
beforeEach(async () => {
  k = await composeKit();
});
afterEach(() => k.driver.close());

const save = async <T>(fn: (c: ComposedCuadra) => Promise<T>) => {
  const r = await k.cuadra.compose(CLAUDE, fn, { workspaceId: k.ws, mode: 'commit', expect: null });
  if (r.status !== 'committed') throw new Error(r.status);
  return r;
};
/** Los mensajes que alguna prueba ya deshizo de verdad. */
const proven = new Set<string>();
const undo = async (group: Id) => {
  const r = await k.cuadra.undo.group(null, k.ws, group);
  for (const e of (await k.cuadra.audit.list(k.ws, { group, limit: 500 })).items) proven.add(e.message);
  return r;
};
const clean = async () => expect(await k.cuadra.integrity.verify(k.ws)).toMatchObject({ ok: true, problems: [] });
const list = (optionId: Id): FieldValue => ({ type: 'list', optionId });
const spend = (c: ComposedCuadra | ComposeKit['cuadra'], amountMinor = 10_000, description = 'Hielo') =>
  c.transactions.create({ accountId: k.acc['caja']!, kind: 'expense', amountMinor, date: '2026-06-20', description, values: { [k.categoryField]: list(k.cat['mercancia']!) } });

describe('registro de inversas', () => {
  it('cada mensaje del historial tiene su vuelta atrás o el motivo de no tenerla', () => {
    expect(Object.keys(INVERSES).sort()).toEqual(Object.keys(auditWords).filter((m) => m.startsWith('audit.')).sort());
  });
  it('dice antes de aceptar qué pasará al deshacer', () => {
    const of = (...messages: string[]) => undoOutlook(messages.map((message) => ({ message })));
    expect(of('audit.tx.create', 'audit.contact.create')).toEqual({ can: true, why: null, leaves: [] });
    expect(of('audit.account.create', 'audit.tx.create', 'audit.cash.adjusted')).toEqual({ can: true, why: null, leaves: ['archived', 'count'] });
    expect(of('audit.tx.create', 'audit.closing.close')).toMatchObject({ can: false, why: 'person' });
    expect(undoOutlook([{ message: 'audit.tx.void', undoes: 'x' }])).toMatchObject({ can: false, why: 'undo' });
    expect(of()).toMatchObject({ can: false });
  });
});

/** Un fijo mensual de la cuenta del banco. */
const month = (startDate: string, more: object = {}) => ({ workspaceId: k.ws, kind: 'expense' as const, accountId: k.acc['banco']!, amountMinor: 5_000, description: 'Luz', rule: { freq: 'month' as const, every: 1, days: [Number(startDate.slice(8))], startDate }, ...more });

describe('deshacer un grupo', () => {
  it.each(Object.entries(OPERATIONS))('%s: vuelven los saldos y los informes', async (_, op) => {
    const before = await money(k);
    const done = await save((c) => op(c, k));
    await clean();
    expect(await money(k)).not.toEqual(before);
    k.clock.advance(60_000);
    const r = await undo(done.group);
    expect(r.status).toBe('undone');
    expect(await money(k)).toEqual(before);
    await clean();
    if (r.status !== 'undone') return;
    expect(r.entries.every((e) => e.undoes === done.group)).toBe(true);
    // Dos veces es una.
    const tables = await dump(k.driver);
    expect((await undo(done.group)).status).toBe('already');
    expect(await dump(k.driver)).toEqual(tables);
    expect((await k.cuadra.audit.list(k.ws, { group: done.group })).items.every((e) => e.reverted === 'all')).toBe(true);
  });

  /** Lo que ya había puesto y cobrado va en el trato, no en movimientos: al quitarlo no queda nada que dar por perdido. */
  it.each<[string, number]>([['antes de mi mano', 2], ['con mi mano ya cobrada', 5]])('un san que ya iba andando, %s: se quita entero, y abrirlo lo devuelve como estaba', async (_name, priorRounds) => {
    const before = await money(k);
    const done = await save((c) => c.sans.create({ workspaceId: k.ws, name: 'San viejo', quotaMinor: 1_000, numbers: 8, mine: [3], freq: 'week', startDate: '2026-05-05', priorRounds, accountId: k.acc['caja']! }));
    const id = done.value.value.id;
    const was = noStamps(await k.cuadra.sans.get(id));
    k.clock.advance(60_000);
    expect((await undo(done.group)).status).toBe('undone');
    expect(await money(k)).toEqual(before);
    expect(await k.cuadra.sans.list(k.ws)).toEqual([]);
    await clean();
    k.clock.advance(60_000);
    const opened = await save((c) => c.sans.reopen(id));
    expect(noStamps(await k.cuadra.sans.get(id))).toEqual(was);
    await clean();
    // Y deshacer el abrirlo lo vuelve a dejar quitado, sin inventar ningún gasto.
    k.clock.advance(60_000);
    expect((await undo(opened.group)).status).toBe('undone');
    expect(await money(k)).toEqual(before);
    expect(await k.cuadra.sans.list(k.ws)).toEqual([]);
    await clean();
  });

  /** Lo que ya estaba y se cambia. `state`: lo que tiene que volver. */
  const CHANGES: Record<string, { op: (c: ComposedCuadra, id: Id) => Promise<unknown>; state?: (id: Id) => Promise<unknown> }> = {
    'corregir un gasto con ITBIS': {
      op: (c, id) => c.transactions.update(id, { amountMinor: 20_000, date: '2026-06-22', description: 'Otra cosa', notes: 'n', values: { [k.categoryField]: null, [k.field.contact]: list(k.friend) }, taxes: [{ taxId: k.tax['itbis_18']! }] }),
    },
    'quitarlo, y volverlo a poner': {
      op: async (c, id) => {
        await c.transactions.void(id, 'Repetido');
        await c.transactions.restore(id);
        await c.transactions.void(id, 'Repetido de verdad');
      },
    },
    'repartirlo': { op: (c, id) => c.transactions.split(id, { parts: [{ amountMinor: 6_000 }, { amountMinor: 4_000, values: { [k.categoryField]: list(k.cat['alquiler']!) } }] }) },
    'repartirlo y volverlo a repartir': {
      op: async (c, id) => {
        const { parts } = (await c.transactions.split(id, { parts: [{ amountMinor: 6_000 }, { amountMinor: 4_000 }] })).value;
        await c.transactions.split(id, { amountMinor: 12_000, parts: [{ id: parts[1]!.id, amountMinor: 5_000 }, { id, amountMinor: 3_000 }, { amountMinor: 4_000, notes: 'nueva' }] });
        await c.transactions.unsplit(id);
      },
    },
    'foto y comprobante': {
      op: async (c, id) => {
        const [photo] = (await c.attachments.add(id, [{ name: 'a.jpg', bytes: JPG(2) }])).value;
        await c.attachments.remove(photo!.id);
        await c.attachments.restore(photo!.id);
        const v = (await c.vouchers.attach({ transactionId: id }, { number: ncf('B01', 90) })).value;
        await c.vouchers.update(v.id, { tipMinor: 100, contactId: k.supplier, extra: { taxId: '101010632' } as never });
      },
      state: async (id) => [await k.cuadra.attachments.list(id), (await k.cuadra.vouchers.list(k.ws, { target: { transactionId: id } })).length],
    },
    'la ficha, con su RNC y su nombre': {
      op: (c) => c.contacts.update(k.supplier, { name: 'Suplidora Nueva', taxId: '101010632', phone: '1', creditDays: 30 }),
      state: async () => {
        const { name, taxId, phone, creditDays } = await k.cuadra.contacts.get(k.supplier);
        return { name, taxId, phone, creditDays, debts: (await k.cuadra.debts.list(k.ws)).map((d) => d.name) };
      },
    },
    'categorías, campos y vistas': {
      op: async (c) => {
        const option = (await c.fields.addOption(k.categoryField, { label: 'Papelería' })).value;
        await c.fields.updateOption(option.id, { label: 'Papel' });
        await c.fields.updateOption(k.cat['alquiler']!, { label: 'Local' });
        const field = (await c.fields.create({ workspaceId: k.ws, label: 'Obra', type: 'text' })).value;
        await c.fields.update(field.id, { showInList: true });
        const [view] = await c.views.list(k.ws, 'filter');
        await c.views.update(view!.id, { name: 'Otra' });
        await c.views.duplicate(view!.id, 'Copia');
        await c.views.remove(view!.id);
      },
      state: async () => [(await k.cuadra.fields.list(k.ws)).map((f) => [f.label, f.options.filter((o) => o.active).map((o) => o.label)]), (await k.cuadra.views.list(k.ws, 'filter')).map((v) => v.name).sort()],
    },
    'una cuenta nueva con dinero, y una transferencia a ella': {
      op: async (c) => {
        const a = (await c.accounts.create({ workspaceId: k.ws, name: 'Alcancía', opening: { amountMinor: 5_000, direction: 'in', date: '2026-06-01' } })).value;
        await c.transactions.createTransfer({ fromAccountId: k.acc['caja']!, toAccountId: a.id, amountMinor: 700, date: '2026-06-20', description: 'x' });
        await c.accounts.update(a.id, { name: 'Hucha' });
      },
    },
    'presupuesto y metas': {
      op: async (c) => {
        await c.budgets.set(k.ws, { optionId: k.cat['mercancia']!, amountMinor: 900_000 });
        await c.budgets.setMany(k.ws, { items: [{ optionId: k.cat['mercancia']!, amountMinor: 800_000 }, { optionId: k.cat['alquiler']!, amountMinor: 100 }] });
        const goal = (await c.goals.create({ workspaceId: k.ws, accountId: k.acc['caja']!, name: 'Nevera', targetMinor: 90_000, initialMinor: 1_000 })).value;
        await c.goals.put(goal.id, { amountMinor: 5_000 });
        await c.goals.take(goal.id, { amountMinor: 2_000 });
        await c.goals.update(goal.id, { name: 'Freezer' });
      },
      state: async () => [(await k.cuadra.budgets.month(k.ws)).out, (await k.cuadra.goals.list(k.ws)).length],
    },
    'fijos y suscripciones': {
      op: async (c) => {
        await c.schedules.update(k.rent, { amountMinor: 1_600_000, description: 'Local', rule: { days: [10] } });
        await c.schedules.pause(k.rent);
        await c.subscriptions.create({ workspaceId: k.ws, accountId: k.acc['banco']!, amountMinor: 50_000, description: 'Música', rule: { freq: 'month', every: 1, days: [20], startDate: '2026-07-20' } });
      },
      state: async () => (await k.cuadra.schedules.list(k.ws)).map(({ updatedAt: _, ...s }) => s),
    },
    'omitir una fecha': { op: (c) => c.schedules.skip(k.rent, '2026-06-05') },
    'una deuda: cambiarla y perdonarla': {
      op: async (c) => {
        await c.debts.update(k.debt, { notes: 'x', dueDate: '2026-08-01' });
        await c.debts.settle(k.debt, 'forgiven');
      },
      state: async () => (await k.cuadra.debts.get(k.debt)).dueDate,
    },
    'un fiado sin dinero y uno nuevo': {
      op: async (c) => {
        await c.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: k.supplier, amountMinor: 500, date: '2026-06-20' });
        await c.debts.chargeContact({ workspaceId: k.ws, side: 'owed', contactId: k.friend, amountMinor: 900, date: '2026-06-20' });
      },
    },
    'una captura de varias filas': {
      op: (c) => c.batches.capture({ workspaceId: k.ws, accountId: k.acc['caja']!, kind: 'expense', date: '2026-06-20', rows: [{ amount: '10', description: 'a' }, { amount: '20', description: 'b' }] as never }),
    },
    'un san, con su cuota': {
      op: async (c) => {
        const san = (await c.sans.create({ workspaceId: k.ws, name: 'San de prueba', quotaMinor: 1_000, numbers: 4, mine: [2], freq: 'week', startDate: '2026-06-20', accountId: k.acc['caja']!, priorRounds: 0 })).value;
        await c.sans.put(san.id, { date: '2026-06-20' });
      },
      state: async () => (await k.cuadra.sans.list(k.ws)).length,
    },
    'un borrador de factura': {
      op: async (c) => {
        const invoice = (await c.invoices.create({ workspaceId: k.ws, contactId: k.friend, lines: [{ description: 'Trabajo', unitPriceMinor: 100 }] })).value;
        await c.invoices.update(invoice.id, { issueDate: '2026-06-18', lines: [{ description: 'Otro', unitPriceMinor: 300 }] });
      },
      state: async () => (await k.cuadra.invoices.list(k.ws)).items.length,
    },
    'el saldo inicial': { op: (c) => c.transactions.setOpening(k.acc['caja']!, { amountMinor: 7_000, direction: 'out', date: '2026-02-01' }) },
    'preguntar por un movimiento': {
      op: (c, id) => c.questions.ask({ workspaceId: k.ws, transactionIds: [id], text: '¿Qué es?' }),
      state: () => k.cuadra.questions.counts(k.ws),
    },
  };
  /** Los mismos, con algo hecho antes por la persona: `given` lo hace y su resultado llega a `op`. */
  interface Case<T> { given: (c: ComposeKit['cuadra']) => Promise<T>; op: (c: ComposedCuadra, x: T) => Promise<unknown>; state?: (x: T) => Promise<unknown> }
  const kase = <T>(x: Case<T>): Case<unknown> => x as Case<unknown>;
  const out = (c: ComposedCuadra | ComposeKit['cuadra'], amountMinor = 500) =>
    c.transactions.createTransfer({ fromAccountId: k.acc['banco']!, toAccountId: k.acc['caja']!, amountMinor, date: '2026-06-20', description: 'A la caja' });
  const noStamps = (x: unknown) => JSON.parse(JSON.stringify(x, (key, v: unknown) => (key === 'updatedAt' || key === 'endedAt' ? undefined : v))) as unknown;
  const bill = (contactId: Id, unitPriceMinor = 100_000) => ({ workspaceId: k.ws, contactId, issueDate: '2026-06-10', lines: [{ description: 'Trabajo', unitPriceMinor }] });
  const san = { name: 'San de prueba', quotaMinor: 1_000, numbers: 4, mine: [1], freq: 'week' as const, startDate: '2026-06-06' };
  /** Qué comprobante respalda cada movimiento. */
  const holding = (...ids: Id[]) => Promise.all(ids.map(async (id) => (await k.cuadra.vouchers.list(k.ws, { target: { transactionId: id } })).map((x) => [x.id, x.number])));
  /** Dos pagos, cada uno con su copia del mismo papel. */
  const sharedNumber = async (c: ComposeKit['cuadra']) => {
    const [a, b] = [(await spend(c)).value.id, (await spend(c, 20_000, 'Agua')).value.id];
    const v = (await c.vouchers.attach({ transactionId: a }, { number: ncf('B01', 92) })).value.id;
    await c.vouchers.attach({ transactionId: b }, { number: ncf('B01', 92) });
    return { a, b, v };
  };
  const CASES: Record<string, Case<unknown>> = {
    'transferencias': kase({
      given: async (c) => (await out(c)).value.out.id,
      op: async (c, id) => {
        await c.transactions.update(id, { amountMinor: 900, notes: 'x', date: '2026-06-21' });
        await c.transactions.void(id);
        await c.transactions.setVoidReason(id, 'Repetida');
        await c.transactions.restore(id);
      },
      state: async (id) => noStamps(await k.cuadra.transactions.get(id)),
    }),
    'una compra dividida': kase({
      given: async (c) => (await c.transactions.createSplit({ accountId: k.acc['caja']!, kind: 'expense', amountMinor: 900, date: '2026-06-20', description: 'Súper', parts: [{ amountMinor: 400, notes: 'a' }, { amountMinor: 500 }] })).value.parts.map((p) => p.id),
      op: async (c, [a, b]) => {
        await c.transactions.update(b!, { date: '2026-06-18', description: 'Otra', notes: 'b' });
        await c.transactions.void(a!);
        await c.transactions.restore(b!);
      },
      state: async ([a]) => (await k.cuadra.transactions.splitOf(a!))!.parts.map((p) => noStamps(p)),
    }),
    'el saldo inicial, quitado y puesto': kase({
      given: async (c) => {
        const account = (await c.accounts.create({ workspaceId: k.ws, name: 'Vacía' })).value.id;
        const opening = (await c.transactions.setOpening(k.acc['caja']!, { amountMinor: 5_000_000, direction: 'in', date: '2026-01-02' })).value.id;
        return { account, opening };
      },
      op: async (c, { account, opening }) => {
        await c.transactions.void(opening);
        await c.transactions.restore(opening);
        await c.transactions.setOpening(account, { amountMinor: 9, direction: 'in', date: '2026-01-02' });
      },
    }),
    'con el 0.20 % y a medias, pagado por otro': kase({
      given: async () => null,
      op: async (c) => {
        await c.transferTax.pay({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 100_000, date: '2026-06-20', description: 'Pago' }, { description: 'Impuesto' });
        await c.share.split({ workspaceId: k.ws, amountMinor: 1_000, date: '2026-06-20', description: 'Cine', paidBy: { contactId: k.friend }, mineMinor: 500 });
      },
    }),
    'cambios a varios': kase({
      given: async (c) => [(await spend(c)).value.id, (await spend(c, 20_000, 'Agua')).value.id],
      op: async (c, ids) => {
        const select = { ids };
        await c.bulk.move({ workspaceId: k.ws, select, change: { op: 'date', date: '2026-06-11' } });
        await c.bulk.move({ workspaceId: k.ws, select, change: { op: 'taxes', taxIds: [k.tax['itbis_18']!] } });
        await c.bulk.move({ workspaceId: k.ws, select, change: { op: 'void', reason: 'x' } });
      },
      state: async (ids) => Promise.all(ids.map(async (id) => noStamps(await k.cuadra.transactions.get(id)))),
    }),
    'un lote, anulado y restaurado': kase({
      given: async (c) => {
        const r = await c.batches.capture({ workspaceId: k.ws, accountId: k.acc['caja']!, kind: 'expense', date: '2026-06-20', rows: [{ amount: '10', description: 'a' }, { amount: '20', description: 'b' }] as never });
        return (r as unknown as { batchId: Id }).batchId;
      },
      op: async (c, id) => {
        await c.batches.void(id);
        await c.batches.restore(id);
        // Así lo decían las versiones de antes.
        await c.transactions.createMany({
          workspaceId: k.ws, batch: { source: 'import', accountId: null, label: '' }, audit: { action: 'import', message: 'audit.batch.import' },
          drafts: [{ accountId: k.acc['caja']!, kind: 'expense', amountMinor: 5, date: '2026-06-20', description: 'x' }],
        });
      },
    }),
    'traer un archivo, con una opción nueva': kase({
      given: async () => null,
      op: async (c) => {
        const text = 'Fecha,Descripción,Entrada,Salida,Categoría\n2026-06-20,Tornillos,,150.00,Tornillería\n2026-06-21,Venta,90.00,,';
        const table = c.importCsv.parse(text);
        const preview = await c.importCsv.preview(k.ws, k.acc['caja']!, table, c.importCsv.suggestMapping(table, await c.fields.list(k.ws)) as ColumnMapping);
        await c.importCsv.commit(k.ws, k.acc['caja']!, preview, { include: preview.rows.map((r) => r.index), fileName: 'x.csv' });
      },
      state: async () => (await k.cuadra.fields.list(k.ws)).flatMap((f) => f.options.filter((o) => o.active).map((o) => o.label)),
    }),
    'comprobantes de dos pagos': kase({
      given: async (c) => {
        const [a, b, d] = [(await spend(c)).value.id, (await spend(c, 20_000, 'Agua')).value.id, (await spend(c, 30_000, 'Pan')).value.id];
        const v = (await c.vouchers.attach({ transactionId: a }, { number: ncf('B01', 91) })).value.id;
        return { a, b, d, v };
      },
      op: async (c, { b, v, a, d }) => {
        await c.vouchers.link(v, { transactionId: b });
        await c.vouchers.unlink(v, { transactionId: a });
        await c.vouchers.attach({ transactionId: d }, { number: null });
      },
      state: async ({ a, b, d }) => holding(a, b, d),
    }),
    'enlazar quitando la copia que el otro pago tenía': kase({
      given: async (c) => sharedNumber(c),
      op: (c, { b, v }) => c.vouchers.link(v, { transactionId: b }),
      state: async ({ a, b }) => holding(a, b),
    }),
    'separar un comprobante compartido': kase({
      given: async (c) => {
        const x = await sharedNumber(c);
        await c.vouchers.link(x.v, { transactionId: x.b });
        return x;
      },
      op: (c, { a, v }) => c.vouchers.unlink(v, { transactionId: a }),
      state: async ({ a, b }) => holding(a, b),
    }),
    'opciones, campos, cuentas y vistas que se quitan y vuelven': kase({
      given: async (c) => ({
        field: (await c.fields.create({ workspaceId: k.ws, label: 'Obra', type: 'text' })).value.id,
        account: (await c.accounts.create({ workspaceId: k.ws, name: 'Vacía' })).value.id,
      }),
      op: async (c, { field, account }) => {
        await c.fields.updateOption(k.cat['alquiler']!, { color: '#123456' });
        await c.fields.deactivateOption(k.cat['alquiler']!);
        await c.fields.reactivateOption(k.cat['alquiler']!);
        await c.fields.update(field, { label: 'Proyecto' });
        await c.fields.deactivate(field);
        await c.fields.reactivate(field);
        await c.accounts.update(account, { color: '#123456' });
        await c.accounts.archive(account);
        await c.accounts.unarchive(account);
        const view = (await c.views.save({ workspaceId: k.ws, name: 'Mía', recipe: (await c.views.list(k.ws, 'filter'))[0]!.recipe })).value;
        await c.views.remove(view.id);
        await c.views.restore(view.id);
      },
      state: async () => [noStamps(await k.cuadra.fields.list(k.ws)), noStamps(await k.cuadra.accounts.list(k.ws)), (await k.cuadra.views.list(k.ws, 'filter')).length],
    }),
    'deudas con movimientos que ya estaban': kase({
      given: async (c) => {
        const pay = (await c.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 500, date: '2026-06-20', description: 'Abono' })).value.id;
        const lent = (await c.transactions.create({ accountId: k.acc['banco']!, kind: 'income', amountMinor: 700, date: '2026-06-20', description: 'Préstamo' })).value.id;
        const paid = (await c.debts.create({ workspaceId: k.ws, side: 'owe', name: 'Vieja' })).value.id;
        await c.debts.settle(paid, 'paid');
        return { pay, lent, paid };
      },
      op: async (c, { pay, lent, paid }) => {
        await c.debts.addPayment(k.debt, { transactionId: pay });
        await c.debts.addCharge(k.debt, { transactionId: lent });
        await c.debts.reopen(paid);
        const fresh = (await c.debts.create({ workspaceId: k.ws, side: 'owe', name: 'Otra' })).value.id;
        await c.debts.settle(fresh, 'paid');
        const { entry } = (await c.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: k.supplier, amountMinor: 500, date: '2026-06-20' })).value;
        await c.vouchers.attach({ debtEntryId: entry.id }, { number: ncf('B01', 95) });
      },
    }),
    'anular un cargo con su comprobante, un abono con dinero y el de una factura': kase({
      given: async (c) => {
        const charge = (await c.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: k.supplier, amountMinor: 118_000, date: '2026-06-20', voucher: ncf('B01', 96), taxes: [{ taxId: k.tax['itbis_18']! }] })).value.entry.id;
        const payment = (await c.debts.addPayment(k.debt, { accountId: k.acc['banco']!, amountMinor: 40_000, date: '2026-06-21' })).value.entry.id;
        const sold = (await c.debts.chargeContact({ workspaceId: k.ws, side: 'owed', contactId: k.friend, amountMinor: 9_000, date: '2026-06-20', voucher: ncf('B02', 96) })).value.entry.id;
        const invoice = (await c.invoices.issue((await c.invoices.create(bill(k.friend))).value.id, { voucher: null })).value.id;
        await c.invoices.collect(invoice, { accountId: k.acc['caja']!, amountMinor: 30_000, date: '2026-06-20' });
        const collected = (await k.driver.get<{ id: Id }>('SELECT debt_entry_id AS id FROM invoice_payments WHERE invoice_id = ?', [invoice]))!.id;
        return { charge, payment, sold, invoice, collected };
      },
      op: async (c, { charge, payment, sold, collected }) => {
        for (const id of [charge, payment, sold, collected]) await c.debts.voidEntry(id);
      },
      state: async ({ charge, sold, invoice }) => [
        (await k.cuadra.debts.get(k.debt)).entries,
        ...(await Promise.all([charge, sold].map(async (id) => (await k.cuadra.vouchers.list(k.ws, { target: { debtEntryId: id } })).map((v) => [v.number, v.voidedAt])))),
        (await k.cuadra.invoices.get(invoice)).pendingMinor,
      ],
    }),
    'cobrar una factura y corregir a cuál fue el cobro': kase({
      given: async (c) => {
        const issue = async () => (await c.invoices.issue((await c.invoices.create(bill(k.friend))).value.id, { voucher: null })).value;
        const [a, b] = [await issue(), await issue()];
        await c.invoices.collect(a.id, { accountId: k.acc['caja']!, amountMinor: 30_000, date: '2026-06-20' });
        const entry = (await k.driver.get<{ id: Id }>("SELECT debt_entry_id AS id FROM invoice_payments WHERE invoice_id = ?", [a.id]))!.id;
        return { a: a.id, b: b.id, entry };
      },
      op: async (c, { a, b, entry }) => {
        await c.invoices.collect(b, { accountId: k.acc['caja']!, amountMinor: 10_000, date: '2026-06-21' });
        await c.invoices.applyPayment(entry, [{ invoiceId: a, amountMinor: 10_000 }, { invoiceId: b, amountMinor: 20_000 }]);
      },
      state: async ({ a, b }) => Promise.all([a, b].map(async (id) => (await k.cuadra.invoices.get(id)).pendingMinor)),
    }),
    'cotizaciones y notas de crédito en borrador': kase({
      given: async (c) => {
        const issued = (await c.invoices.issue((await c.invoices.create(bill(k.friend))).value.id, { voucher: null })).value.id;
        const thrown = async (id: Id) => {
          await c.invoices.discard(id);
          return id;
        };
        return {
          issued,
          drafts: [await thrown((await c.invoices.create(bill(k.friend, 1))).value.id), await thrown((await c.invoices.create({ ...bill(k.friend, 2), kind: 'quote' })).value.id), await thrown((await c.invoices.creditNote(issued)).value.id)],
        };
      },
      op: async (c, { issued, drafts }) => {
        const content = { contactId: k.friend, lines: [{ description: 'Trabajo', unitPriceMinor: 5 }] };
        for (const id of drafts) await c.invoices.restoreDraft(id, content);
        const quote = (await c.invoices.create({ ...bill(k.friend, 3), kind: 'quote' })).value.id;
        await c.invoices.update(quote, { notes: 'x' });
        await c.invoices.update(drafts[2]!, { notes: 'y' });
        const note = (await c.invoices.creditNote(issued)).value.id;
        await c.invoices.update(note, { notes: 'z' });
      },
      state: async () => (await k.cuadra.invoices.list(k.ws)).items.map((i) => i.id),
    }),
    'un san que llevo yo': kase({
      given: async (c) => (await c.sans.create({ workspaceId: k.ws, ...san, organizer: true, accountId: k.acc['caja']!, members: [{ number: 2, name: 'Rosa' }] })).value.id,
      op: async (c, id) => {
        await c.sans.update(id, { name: 'Otro nombre', notes: 'n', holderId: k.friend, accountId: k.acc['banco']! });
        await c.sans.setMember(id, { number: 2, name: 'Luisa' });
        await c.sans.setMember(id, { number: 3, name: 'Marta' });
        await c.sans.setPaid(id, { round: 1, number: 2, paid: true, on: '2026-06-06' });
        await c.sans.setPaid(id, { round: 1, number: 2, paid: false });
        await c.sans.receive(id, { date: '2026-06-20' });
      },
      state: async (id) => noStamps(await k.cuadra.sans.get(id)),
    }),
    'un san que se cierra con dinero pendiente y se reabre': kase({
      given: async (c) => {
        const id = (await c.sans.create({ workspaceId: k.ws, ...san, accountId: k.acc['caja']! })).value.id;
        const even = (await c.sans.create({ workspaceId: k.ws, ...san, name: 'Otro', accountId: k.acc['caja']! })).value.id;
        await c.sans.put(id, { date: '2026-06-20' });
        return { id, even };
      },
      op: async (c, { id, even }) => {
        await c.sans.close(id, { writeOff: true });
        await c.sans.close(even);
        await c.sans.reopen(even);
      },
      state: async ({ id }) => [noStamps(await k.cuadra.sans.get(id)), (await k.cuadra.sans.list(k.ws)).length],
    }),
    'fijos: varios, enlazar, terminar y pausar': kase({
      given: async (c) => {
        const light = (await c.schedules.create(month('2026-06-10'))).value.id;
        const paid = (await c.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 5_000, date: '2026-06-10', description: 'Luz' })).value.id;
        return { light, paid };
      },
      op: async (c, { light, paid }) => {
        await c.schedules.link(light, '2026-06-10', paid);
        await c.schedules.postMany(k.ws, [{ scheduleId: k.rent, dueDate: '2026-06-05' }]);
        await c.schedules.pause(light);
        await c.schedules.resume(light);
        await c.schedules.end(light);
        await c.schedules.reopen(light);
      },
      state: async () => noStamps(await k.cuadra.schedules.list(k.ws)),
    }),
    'fijos: omitir y volver a poner': kase({
      given: async (c) => {
        await c.schedules.skip(k.rent, '2026-06-05');
        return (await c.schedules.create(month('2026-06-10'))).value.id;
      },
      op: async (c, light) => {
        await c.schedules.unskip(k.rent, '2026-06-05');
        await c.schedules.skipMany(k.ws, [{ scheduleId: k.rent, dueDate: '2026-06-05' }, { scheduleId: light, dueDate: '2026-06-10' }]);
      },
      state: async () => noStamps(await k.cuadra.schedules.list(k.ws)),
    }),
    'suscripciones': kase({
      given: async (c) => (await c.subscriptions.create({ workspaceId: k.ws, accountId: k.acc['banco']!, amountMinor: 50_000, description: 'Música', trialEndsOn: '2026-07-10', rule: { freq: 'month', every: 1, days: [20], startDate: '2026-07-20' } })).value.scheduleId,
      op: async (c, id) => {
        await c.subscriptions.setTrial(id, '2026-07-15');
        await c.subscriptions.unmark(id);
        await c.subscriptions.mark(id);
        await c.subscriptions.mark(k.rent);
        await c.subscriptions.cancel(id);
        await c.subscriptions.resume(id);
      },
      state: async () => noStamps((await k.cuadra.subscriptions.overview(k.ws)).active),
    }),
    'topes, metas y reparto': kase({
      given: async (c) => {
        await c.budgets.set(k.ws, { optionId: k.cat['mercancia']!, amountMinor: 900 });
        const goal = async (name: string) => (await c.goals.create({ workspaceId: k.ws, accountId: k.acc['caja']!, name, targetMinor: 90_000 })).value.id;
        return { a: await goal('A'), b: await goal('B'), savings: (await c.accounts.create({ workspaceId: k.ws, name: 'Ahorro', type: 'savings' })).value.id };
      },
      op: async (c, { a, b, savings }) => {
        await c.budgets.set(k.ws, { optionId: k.cat['mercancia']!, amountMinor: 0 });
        await c.budgets.set(k.ws, { optionId: k.cat['ventas']!, direction: 'in', amountMinor: 10 });
        await c.budgets.set(k.ws, { optionId: k.cat['ventas']!, direction: 'in', amountMinor: 0 });
        await c.goals.putMany(k.ws, [{ goalId: a, amountMinor: 1_000 }, { goalId: b, amountMinor: 500 }]);
        await c.allocation.apply(k.ws, { fromAccountId: k.acc['caja']!, goals: [{ goalId: a, amountMinor: 300 }], savings: [{ accountId: savings, amountMinor: 200, description: 'Ahorro' }] });
        await c.goals.close(b);
        await c.goals.reopen(b);
      },
      state: async () => [(await k.cuadra.budgets.month(k.ws)).out, noStamps(await k.cuadra.goals.list(k.ws))],
    }),
    'el corte de una tarjeta': kase({
      given: async (c) => {
        const id = (await c.accounts.create({ workspaceId: k.ws, name: 'Visa', type: 'card' })).value.id;
        await c.cards.setTerms(id, { closingDay: 5, dueDay: 25 });
        return id;
      },
      op: async (c, id) => {
        await c.cards.setTerms(id, { closingDay: 6, dueDay: 25 });
        await c.cards.setTerms(id, null);
      },
      state: async (id) => (await k.cuadra.cards.get(id)).terms,
    }),
    'arqueos': kase({
      given: async () => null,
      op: async (c) => {
        await c.cash.count({ accountId: k.acc['caja']!, countedMinor: 5_000_000 });
        await c.cash.count({ accountId: k.acc['caja']!, countedMinor: 5_000_100 });
        await c.cash.count({ accountId: k.acc['caja']!, countedMinor: 5_000_100, mode: 'day_sales' });
      },
    }),
    'una conciliación': kase({
      given: async (c) => {
        const start = async (account: string) =>
          (await c.reconciliation.start({ accountId: k.acc[account]!, source: { kind: 'text', text: 'Fecha,Descripción,Débito,Crédito,Balance\n2026-06-10,PAGO UNO,10.00,,499990.00\n2026-06-10,PAGO DOS,15.00,,499975.00\n2026-06-11,CARGO,9.00,,499966.00' } })).value;
        await c.reconciliation.discard(k.statement);
        const s = await start('banco');
        const paid = (await c.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 2_500, date: '2026-06-10', description: 'Dos juntos' })).value.id;
        return { id: s.statement.id, lines: s.lines.map((l) => l.id), paid };
      },
      op: async (c, { id, lines, paid }) => {
        await c.reconciliation.match(id, [{ lineIds: lines.slice(0, 2), transactionIds: [paid] }]);
        await c.reconciliation.ignore(id, [lines[2]!], 'No es mío');
        await c.reconciliation.start({ accountId: k.acc['caja']!, source: { kind: 'text', text: 'Fecha,Descripción,Débito,Crédito,Balance\n2026-06-10,PAGO,10.00,,49990.00' } });
      },
      state: async ({ id }) => [(await k.cuadra.reconciliation.get(id)).lines.map((l) => l.state), await k.cuadra.reconciliation.current(k.acc['caja']!)],
    }),
    'preguntas que se cierran y se abren': kase({
      given: async (c) => (await c.questions.ask({ workspaceId: k.ws, transactionIds: [(await spend(c)).value.id], text: '¿Qué es?' })).value.id,
      op: async (c, id) => {
        await c.questions.close([id]);
        await c.questions.reopen(id);
        await c.questions.close([id]);
      },
      state: () => k.cuadra.questions.counts(k.ws),
    }),
    'contestar al contador, y corregirse': kase({
      given: async (c) => (await c.questions.ask({ workspaceId: k.ws, transactionIds: [(await spend(c)).value.id], text: '¿Qué es?' })).value.id,
      op: async (c, id) => {
        await c.questions.answer(id, { text: 'Hielo de la fiesta' });
        await c.questions.answer(id, { text: 'Hielo del negocio' });
      },
      state: (id) => answerOf(id),
    }),
    'cambiar una respuesta que ya estaba': kase({
      given: async (c) => {
        const id = (await c.questions.ask({ workspaceId: k.ws, transactionIds: [(await spend(c)).value.id], text: '¿Qué es?' })).value.id;
        await c.questions.answer(id, { text: 'Antes' });
        return id;
      },
      op: (c, id) => c.questions.answer(id, { text: 'Después' }),
      state: (id) => answerOf(id),
    }),
    'contestar eligiendo la categoría de lo preguntado': kase({
      given: async (c) => {
        const tx = (await spend(c)).value.id;
        return { tx, id: (await c.questions.ask({ workspaceId: k.ws, transactionIds: [tx], text: '¿Qué es?' })).value.id };
      },
      op: (c, { id }) => c.questions.answer(id, { fieldId: k.categoryField, optionId: k.cat['alquiler']! }),
      state: async ({ tx, id }) => [(await k.cuadra.transactions.get(tx)).values, await answerOf(id)],
    }),
  };
  /** Lo que dice una pregunta, sin la hora: al devolver una respuesta, se vuelve a fechar. */
  const answerOf = async (id: Id) => {
    const q = await k.cuadra.questions.get(id);
    return [q.answer, q.answeredAt === null, q.closedAt];
  };
  it('una respuesta que el contador ya cerró no se quita', async () => {
    const id = (await k.cuadra.questions.ask({ workspaceId: k.ws, transactionIds: [(await spend(k.cuadra)).value.id], text: '¿Qué es?' })).value.id;
    const done = await save((c) => c.questions.answer(id, { text: 'Hielo' }));
    k.clock.advance(60_000);
    await k.cuadra.questions.close([id]);
    expect(await codeOf(undo(done.group))).toBe('changed_later');
    expect((await k.cuadra.questions.get(id)).answer).toBe('Hielo');
  });
  it.each(Object.entries(CASES))('%s', async (_, { given, op, state }) => {
    const x = await given(k.cuadra);
    const look = async () => [await money(k), await state?.(x)];
    const before = await look();
    const done = await save((c) => op(c, x));
    await clean();
    k.clock.advance(60_000);
    expect((await undo(done.group)).status).toBe('undone');
    expect(await look()).toEqual(before);
    await clean();
  });

  it.each(Object.entries(CHANGES))('%s', async (_, { op, state }) => {
    const { id } = (await spend(k.cuadra)).value;
    const look = async () => [await money(k), state === undefined ? await k.cuadra.transactions.get(id).then(({ updatedAt: _u, counterpart: _c, ...t }) => t) : await state(id)];
    const before = await look();
    const done = await save((c) => op(c, id));
    await clean();
    k.clock.advance(60_000);
    expect((await undo(done.group)).status).toBe('undone');
    expect(await look()).toEqual(before);
    await clean();
  });

  /** Los saldos, deudas e informes sin lo que cambia al volver de otra cuenta: el id y el número. */
  const plain = async () => JSON.stringify(await money(k)).replace(/"(id|seq)":("[^"]*"|\d+)/g, '');
  const toBank = (c: ComposedCuadra, id: Id) => c.transactions.moveToAccount(id, k.acc['banco']!);
  const bulkToBank = (c: ComposedCuadra, ids: Id[]) => c.bulk.move({ workspaceId: k.ws, select: { ids }, change: { op: 'account', accountId: k.acc['banco']! } });
  it.each<[string, (c: ComposedCuadra, x: Id) => Promise<unknown>]>([
    ['anotar y pasar a otra cuenta', async (c) => toBank(c, (await spend(c)).value.id)],
    ['anotar y pasarlo dos veces', async (c) => c.transactions.moveToAccount((await toBank(c, (await spend(c)).value.id)).value.id, k.acc['caja']!)],
    ['corregir y pasar', async (c, id) => {
      await c.transactions.update(id, { amountMinor: 70_000, description: 'Otra' });
      await toBank(c, id);
    }],
    ['reclasificar, quitar y pasar varios', async (c, id) => {
      await c.bulk.reclassify({ workspaceId: k.ws, select: { ids: [id] }, set: { [k.categoryField]: list(k.cat['alquiler']!) } });
      await bulkToBank(c, [id]);
    }],
    ['capturar y pasar varios', async (c) => {
      await c.batches.capture({ workspaceId: k.ws, accountId: k.acc['caja']!, kind: 'expense', date: '2026-06-20', rows: [{ amount: '10', description: 'a' }, { amount: '20', description: 'b' }] as never });
      await c.bulk.move({ workspaceId: k.ws, select: { filter: { accountIds: [k.acc['caja']!], kinds: ['expense'] } }, change: { op: 'account', accountId: k.acc['banco']! } });
    }],
    ['abonar a una deuda y pasar el abono', async (c) => {
      const { entry } = (await c.debts.addPayment(k.debt, { accountId: k.acc['caja']!, amountMinor: 100_000, date: '2026-06-20' })).value;
      await toBank(c, entry.transactionId!);
    }],
    ['usar un gasto como abono y pasarlo', async (c, id) => {
      await c.debts.addPayment(k.debt, { transactionId: id });
      await toBank(c, id);
    }],
    ['poner una foto y pasarlo', async (c, id) => {
      await c.attachments.add(id, [{ name: 'a.jpg', bytes: JPG(4) }]);
      await toBank(c, id);
    }],
  ])('%s: deshacer lo devuelve todo', async (_, op) => {
    const { id } = (await spend(k.cuadra)).value;
    const before = await plain();
    const done = await save((c) => op(c, id));
    await clean();
    k.clock.advance(60_000);
    expect((await undo(done.group)).status).toBe('undone');
    expect(await plain()).toBe(before);
    await clean();
  });

  it('la pareja de una conciliación abierta vuelve con el movimiento', async () => {
    const id = (await k.cuadra.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 17_500, date: '2026-06-12', description: 'Comisión' })).value.id;
    await k.cuadra.reconciliation.match(k.statement, [{ lineIds: [k.line], transactionIds: [id] }]);
    const other = (await k.cuadra.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 1, date: '2026-06-12', description: 'Marcado' })).value.id;
    await k.cuadra.reconciliation.mark(k.statement, [other]);
    const done = await save(async (c) => {
      await c.transactions.moveToAccount(id, k.acc['caja']!);
      await c.transactions.moveToAccount(other, k.acc['caja']!);
    });
    await undo(done.group);
    const s = await k.cuadra.reconciliation.get(k.statement);
    expect(s.lines.map((l) => l.state)).toEqual(['matched']);
    expect(s.marked.filter((m) => m.description === 'Marcado' && !m.voided)).toHaveLength(1);
    await clean();
  });

  it('lo que salió de una cuenta archivada vuelve a ella, y la cuenta sigue archivada', async () => {
    const old = (await k.cuadra.accounts.create({ workspaceId: k.ws, name: 'Vieja' })).value.id;
    const id = (await k.cuadra.transactions.create({ accountId: old, kind: 'expense', amountMinor: 300, date: '2026-06-20', description: 'x' })).value.id;
    await k.cuadra.accounts.archive(old);
    const before = await plain();
    await undo((await save((c) => toBank(c, id))).group);
    expect(await plain()).toBe(before);
    expect((await k.cuadra.accounts.get(old)).archivedAt).not.toBeNull();
  });

  it('volver a archivar la cuenta de un san cerrado', async () => {
    const san = (await k.cuadra.sans.create({ workspaceId: k.ws, name: 'San', quotaMinor: 1_000, numbers: 4, mine: [1], freq: 'week', startDate: '2026-06-06', accountId: k.acc['caja']!, priorRounds: 0 })).value;
    await k.cuadra.sans.close(san.id);
    const held = (await k.cuadra.sans.get(san.id)).accountId!;
    const done = await save((c) => c.accounts.unarchive(held));
    expect((await undo(done.group)).status).toBe('undone');
    expect((await k.cuadra.accounts.get(held)).archivedAt).not.toBeNull();
  });

  it.each<[string, (c: ComposedCuadra, id: Id) => Promise<unknown>]>([
    ['uno', (c, id) => c.transactions.moveToAccount(id, k.acc['banco']!)],
    ['varios', (c, id) => c.bulk.move({ workspaceId: k.ws, select: { ids: [id] }, change: { op: 'account', accountId: k.acc['banco']! } })],
  ])('llevar gastos a otra cuenta, %s: vuelven con otro número', async (_, op) => {
    const plain = async () => JSON.stringify(await money(k)).replace(/"(id|seq)":("[^"]*"|\d+)/g, '');
    const { id } = (await spend(k.cuadra)).value;
    const before = await plain();
    await undo((await save((c) => op(c, id))).group);
    expect(await plain()).toBe(before);
    await clean();
  });

  it('un fijo automático que se registró solo: su fecha vuelve a estar pendiente', async () => {
    const id = (await k.cuadra.schedules.create(month('2026-07-05', { mode: 'auto' }))).value.id;
    k.clock.advance(6 * 86_400_000);
    const done = await save((c) => c.schedules.runDue(k.ws));
    expect(done.entries.map((e) => e.message)).toEqual(['audit.schedule.auto']);
    await undo(done.group);
    expect((await k.cuadra.schedules.get(id)).overdueCount).toBe(1);
    expect((await k.cuadra.queries.balances(k.ws)).byAccount[k.acc['banco']!]).toBe(50_000_000);
  });
  it('terminar un fijo y deshacerlo semanas después: lo que venció entretanto se debe, no se omite', async () => {
    const id = (await k.cuadra.schedules.create(month('2026-07-05'))).value.id;
    const done = await save((c) => c.schedules.end(id));
    k.clock.advance(20 * 86_400_000);
    await undo(done.group);
    expect(await k.cuadra.schedules.get(id)).toMatchObject({ status: 'active', overdueCount: 1 });
    await clean();
  });

  it('la persona se retira y se puede crear otra vez con su RNC', async () => {
    const add = (c: ComposedCuadra | ComposeKit['cuadra']) => c.contacts.create({ workspaceId: k.ws, name: 'Ferretería Los Primos', taxId: '101010632' });
    const done = await save(add);
    await undo(done.group);
    expect((await k.cuadra.contacts.list(k.ws, { text: 'Primos' })).items).toEqual([]);
    expect((await add(k.cuadra)).value.id).not.toBe(done.value.value.id);
    await clean();
  });
  it('si la persona ya se usa, no se retira y se dice', async () => {
    const done = await save((c) => c.contacts.create({ workspaceId: k.ws, name: 'Ferretería Los Primos' }));
    await k.cuadra.transactions.create({ accountId: k.acc['caja']!, kind: 'expense', amountMinor: 100, date: '2026-06-20', description: 'x', values: { [k.field.contact]: list(done.value.value.id) } });
    const before = await dump(k.driver);
    expect(await codeOf(undo(done.group))).toBe('option_in_use');
    expect(await dump(k.driver)).toEqual(before);
  });

  it('si algo cambió después no se pisa, y queda todo como estaba', async () => {
    const done = await save(async (c) => {
      await c.contacts.update(k.friend, { phone: '1' });
      return (await spend(c)).value.id;
    });
    await k.cuadra.contacts.update(k.friend, { phone: '2' });
    const before = await dump(k.driver);
    await expect(undo(done.group)).rejects.toMatchObject({ code: 'changed_later', details: { entityId: k.friend, path: 'contact:phone', message: 'audit.contact.edit' } });
    expect(await dump(k.driver)).toEqual(before);
    // Otro dato de lo mismo no estorba, y si vuelve a como quedó tampoco.
    await k.cuadra.contacts.update(k.friend, { email: 'a@ejemplo.test', phone: '1' });
    expect((await undo(done.group)).status).toBe('undone');
    expect(await k.cuadra.contacts.get(k.friend)).toMatchObject({ phone: '', email: 'a@ejemplo.test' });
    await clean();
  });
  it('de lo que nació en el grupo, cualquier cambio cuenta', async () => {
    const done = await save((c) => spend(c));
    await k.cuadra.attachments.add(done.value.value.id, [{ name: 'a.jpg', bytes: JPG(3) }]);
    expect(await codeOf(undo(done.group))).toBe('changed_later');
  });
  it('si falla a medias no se deshace nada', async () => {
    const done = await save(async (c) => {
      await c.accounts.update(k.acc['banco']!, { name: 'Banco dos' });
      await spend(c);
    });
    // El nombre de antes ya es de otra: el último paso falla.
    await k.cuadra.accounts.create({ workspaceId: k.ws, name: 'Banco' });
    const before = await dump(k.driver);
    await expect(undo(done.group)).rejects.toThrow();
    expect(await dump(k.driver)).toEqual(before);
  });
  it('contar la caja: se anula el ajuste y el arqueo se queda', async () => {
    const before = await money(k);
    const done = await save((c) => c.cash.count({ accountId: k.acc['caja']!, countedMinor: 4_999_000, adjustment: {} }));
    expect(undoOutlook(done.entries)).toEqual({ can: true, why: null, leaves: ['count'] });
    await undo(done.group);
    expect(await money(k)).toEqual(before);
    expect(await k.cuadra.cash.list(k.ws)).toHaveLength(1);
    await clean();
  });
  it('lo que hace la persona en su pantalla, lo deshecho y lo que no existe', async () => {
    const code = await save((c) => c.workspaces.update(k.ws, { name: 'Otro nombre' }));
    await expect(undo(code.group)).rejects.toMatchObject({ code: 'not_undoable', details: { reason: 'person' } });
    const r = await undo((await save((c) => spend(c))).group);
    if (r.status !== 'undone') throw new Error(r.status);
    await expect(undo(r.entries[0]!.group!)).rejects.toMatchObject({ code: 'not_undoable', details: { reason: 'undo' } });
    expect(await codeOf(undo('no-es'))).toBe('not_found');
  });
});

describe('lo que la persona hizo encima de lo del grupo', () => {
  type Person = ComposeKit['cuadra'];
  /** `group` hace lo suyo, `person` algo encima, y deshacer tiene que negarse sin tocar nada. */
  async function refused<T>(group: (c: ComposedCuadra) => Promise<T>, person: (c: Person, x: T) => Promise<unknown>) {
    const done = await save(group);
    k.clock.advance(60_000);
    await person(k.cuadra, done.value);
    const before = await dump(k.driver);
    expect(await codeOf(undo(done.group))).toBe('changed_later');
    expect(await dump(k.driver)).toEqual(before);
  }
  const income = (c: Person, accountId: Id, amountMinor = 250_000) => c.transactions.create({ accountId, kind: 'income', amountMinor, date: '2026-06-20', description: 'Lo mío' });
  const jar = async (c: ComposedCuadra | Person) => (await c.accounts.create({ workspaceId: k.ws, name: 'Alcancía', type: 'cash', opening: { amountMinor: 5_000, direction: 'in', date: '2026-06-01' } })).value.id;

  it.each<[string, (c: Person, account: Id) => Promise<unknown>]>([
    ['anota un ingreso', (c, a) => income(c, a)],
    ['anota un gasto', (c, a) => spend(c).then(({ value }) => c.transactions.moveToAccount(value.id, a))],
    ['le pasa dinero del banco', (c, a) => c.transactions.createTransfer({ fromAccountId: k.acc['banco']!, toAccountId: a, amountMinor: 1_000_000, date: '2026-06-20', description: 'x' })],
    ['corrige el saldo inicial', (c, a) => c.transactions.setOpening(a, { amountMinor: 9_000, direction: 'in', date: '2026-06-01' })],
    ['la cuenta a mano', (c, a) => c.cash.count({ accountId: a, countedMinor: 4_500, adjustment: {} })],
    ['le pone un fijo', (c, a) => c.schedules.create(month('2026-07-05', { accountId: a }))],
  ])('en una cuenta que nació con él, la persona %s', async (_, act) => {
    await refused(jar, act);
  });

  it('una cuenta que se volvió a abrir y ya se usó no se archiva; si solo cambió de nombre, sí', async () => {
    const id = (await k.cuadra.accounts.create({ workspaceId: k.ws, name: 'Vieja' })).value.id;
    await k.cuadra.accounts.archive(id);
    await refused((c) => c.accounts.unarchive(id), (c) => income(c, id, 800_000));
    await k.cuadra.accounts.archive(id).catch(() => undefined);
    const other = (await k.cuadra.accounts.create({ workspaceId: k.ws, name: 'Otra vieja' })).value.id;
    await k.cuadra.accounts.archive(other);
    const done = await save((c) => c.accounts.unarchive(other));
    await k.cuadra.accounts.update(other, { name: 'Con nombre nuevo' });
    expect((await undo(done.group)).status).toBe('undone');
  });

  const gasto = async (c: ComposedCuadra) => (await spend(c, 180_000)).value.id;
  it('un gasto suyo usado como abono', async () => {
    await refused(gasto, (c, id) => c.debts.addPayment(k.debt, { transactionId: id }));
  });
  it('un gasto suyo emparejado en el extracto', async () => {
    const id = async (c: ComposedCuadra) =>
      (await c.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 17_500, date: '2026-06-12', description: 'Comisión' })).value.id;
    await refused(id, (c, tx) => c.reconciliation.match(k.statement, [{ lineIds: [k.line], transactionIds: [tx] }]));
  });
  it('un gasto suyo marcado en la conciliación', async () => {
    const id = async (c: ComposedCuadra) =>
      (await c.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 100, date: '2026-06-12', description: 'x' })).value.id;
    await refused(id, (c, tx) => c.reconciliation.mark(k.statement, [tx]));
  });
  it('el comprobante de un gasto suyo, corregido', async () => {
    await refused(
      async (c) => {
        const id = await gasto(c);
        return (await c.vouchers.attach({ transactionId: id }, { number: ncf('B01', 93) })).value.id;
      },
      (c, v) => c.vouchers.update(v, { contactId: k.supplier, tipMinor: 300 }),
    );
  });
  const openStatement = async (c: ComposedCuadra) =>
    (await c.reconciliation.start({ accountId: k.acc['caja']!, source: { kind: 'text', text: 'Fecha,Descripción,Débito,Crédito,Balance\n2026-06-12,Retiro,175.00,,499825.00' } })).value.statement.id;
  it.each<[string, (c: Person, id: Id) => Promise<unknown>]>([
    ['el saldo final', (c, id) => c.reconciliation.update(id, { closingMinor: 1 })],
    ['el saldo inicial', (c, id) => c.reconciliation.update(id, { openingMinor: 1 })],
    ['hasta qué día llega', (c, id) => c.reconciliation.update(id, { throughDate: '2026-06-20' })],
  ])('en una conciliación que abrió, la persona corrige %s', async (_, act) => {
    await refused(openStatement, act);
  });

  it('un saldo que se corrigió y se devolvió no estorba', async () => {
    const done = await save(openStatement);
    const { closingMinor } = (await k.cuadra.reconciliation.get(done.value)).statement;
    await k.cuadra.reconciliation.update(done.value, { closingMinor: 1 });
    await k.cuadra.reconciliation.update(done.value, { closingMinor: closingMinor! });
    expect((await undo(done.group)).status).toBe('undone');
  });

  it('un campo suyo, ya con datos', async () => {
    await refused(
      async (c) => (await c.fields.create({ workspaceId: k.ws, label: 'Obra', type: 'text' })).value.id,
      async (c, field) => c.transactions.update((await spend(c)).value.id, { values: { [field]: { type: 'text', value: 'Casa 3' } } }),
    );
  });
  it('un campo que volvió a activar, ya con datos; si solo cambió de nombre, sí', async () => {
    const make = async (label: string) => {
      const id = (await k.cuadra.fields.create({ workspaceId: k.ws, label, type: 'text' })).value.id;
      await k.cuadra.fields.deactivate(id);
      return id;
    };
    const used = await make('Obra');
    await refused(
      (c) => c.fields.reactivate(used),
      (c) => c.transactions.create({ accountId: k.acc['caja']!, kind: 'expense', amountMinor: 100, date: '2026-06-20', description: 'x', values: { [used]: { type: 'text', value: 'Casa 3' } } }),
    );
    const renamed = await make('Ruta');
    const done = await save((c) => c.fields.reactivate(renamed));
    await k.cuadra.fields.update(renamed, { label: 'Recorrido' });
    expect((await undo(done.group)).status).toBe('undone');
  });
  it('un fijo que volvió a abrir y ya se registró no se termina', async () => {
    await k.cuadra.schedules.end(k.rent);
    await refused((c) => c.schedules.reopen(k.rent), (c) => c.schedules.post(k.rent, '2026-07-05', {}));
  });
  it.each<[string, (c: Person, debt: Id) => Promise<unknown>]>([
    ['un fijo para pagarla', (c, debtId) => c.schedules.create(month('2026-07-05', { debtId }))],
    ['un abono', (c, debt) => c.debts.addPayment(debt, { accountId: k.acc['caja']!, amountMinor: 100, date: '2026-06-20' })],
    ['un cargo', (c, debt) => c.debts.addCharge(debt, { amountMinor: 100, date: '2026-06-20' })],
  ])('una deuda suya con %s', async (_, act) => {
    await refused(async (c) => (await c.debts.create({ workspaceId: k.ws, side: 'owe', name: 'Nueva', initial: { accountId: k.acc['banco']!, amountMinor: 90_000, date: '2026-06-20' } })).value.id, act);
  });
  it.each<[string, (c: Person, x: { id: Id; line: Id }) => Promise<unknown>]>([
    ['una pareja', async (c, { id, line }) => c.reconciliation.match(id, [{ lineIds: [line], transactionIds: [(await spend(c, 1_000)).value.id] }])],
    ['una línea fuera', (c, { id, line }) => c.reconciliation.ignore(id, [line], 'No es mía')],
  ])('una conciliación que empezó, con %s', async (_, act) => {
    await refused(
      async (c) => {
        const s = (await c.reconciliation.start({ accountId: k.acc['caja']!, source: { kind: 'text', text: 'Fecha,Descripción,Débito,Crédito,Balance\n2026-06-10,PAGO,10.00,,49990.00' } })).value;
        return { id: s.statement.id, line: s.lines[0]!.id };
      },
      act,
    );
  });

  it('dos líneas que juntó el grupo, y la persona emparejó después una a su manera', async () => {
    const text = 'Fecha,Descripción,Débito,Crédito,Balance\n2026-06-10,PAGO UNO,10.00,,49990.00\n2026-06-10,PAGO DOS,15.00,,49975.00';
    const s = (await k.cuadra.reconciliation.start({ accountId: k.acc['caja']!, source: { kind: 'text', text } })).value;
    const [one, two] = s.lines.map((l) => l.id) as [Id, Id];
    const both = (await spend(k.cuadra, 2_500, 'Los dos')).value.id;
    await refused(
      (c) => c.reconciliation.match(s.statement.id, [{ lineIds: [one, two], transactionIds: [both] }]),
      async (c) => {
        await c.reconciliation.unmatch(s.statement.id, [one]);
        await c.reconciliation.match(s.statement.id, [{ lineIds: [two], transactionIds: [(await spend(c, 1_500, 'Solo la segunda')).value.id] }]);
      },
    );
  });
  it('reabrir una deuda perdonada y prestar más: ya no se vuelve a perdonar', async () => {
    await k.cuadra.debts.settle(k.debt, 'forgiven');
    await refused((c) => c.debts.reopen(k.debt), (c) => c.debts.addCharge(k.debt, { accountId: k.acc['banco']!, amountMinor: 500_000, date: '2026-06-20' }));
  });
  it('reabrir un san y pagarle una cuota', async () => {
    const id = (await k.cuadra.sans.create({ workspaceId: k.ws, name: 'San de prueba', quotaMinor: 1_000, numbers: 4, mine: [1], freq: 'week', startDate: '2026-06-06', accountId: k.acc['caja']!, priorRounds: 0 })).value.id;
    await k.cuadra.sans.put(id, { date: '2026-06-13' });
    await k.cuadra.sans.close(id, { writeOff: true });
    await refused((c) => c.sans.reopen(id), (c) => c.sans.put(id, { date: '2026-06-20' }));
  });
  it('reabrir una meta y apartar en ella', async () => {
    const id = (await k.cuadra.goals.create({ workspaceId: k.ws, accountId: k.acc['caja']!, name: 'Nevera', targetMinor: 90_000 })).value.id;
    await k.cuadra.goals.close(id);
    await refused((c) => c.goals.reopen(id), (c) => c.goals.put(id, { amountMinor: 20_000 }));
  });
  it('lo que apartó y la persona ya sacó no se saca otra vez; si apartó más, sí se deshace', async () => {
    const id = (await k.cuadra.goals.create({ workspaceId: k.ws, accountId: k.acc['caja']!, name: 'Nevera', targetMinor: 90_000, initialMinor: 50_000 })).value.id;
    await refused((c) => c.goals.put(id, { amountMinor: 30_000 }), (c) => c.goals.take(id, { amountMinor: 20_000 }));
    const done = await save((c) => c.goals.put(id, { amountMinor: 1_000 }));
    await k.cuadra.goals.put(id, { amountMinor: 2_000 });
    expect((await undo(done.group)).status).toBe('undone');
  });
  it('lo que no se apoya en lo del grupo no estorba', async () => {
    const done = await save(async (c) => {
      await jar(c);
      await c.debts.create({ workspaceId: k.ws, side: 'owed', name: 'Préstamo a Ana' });
      return gasto(c);
    });
    k.clock.advance(60_000);
    await income(k.cuadra, k.acc['banco']!);
    await k.cuadra.transactions.update(done.value, { description: 'Otra' });
    await k.cuadra.transactions.update(done.value, { description: 'Hielo' });
    await k.cuadra.reconciliation.mark(k.statement, [(await income(k.cuadra, k.acc['banco']!)).value.id]);
    expect((await undo(done.group)).status).toBe('undone');
    await clean();
  });
});

describe('deshacer una acción a varias cosas', () => {
  it('cuenta lo que se quedó como está', async () => {
    const ids = [(await spend(k.cuadra)).value.id, (await spend(k.cuadra, 20_000, 'Agua')).value.id];
    const { auditActionId } = await k.cuadra.bulk.reclassify({ workspaceId: k.ws, select: { ids }, set: { [k.categoryField]: list(k.cat['alquiler']!) } });
    await k.cuadra.transactions.update(ids[0]!, { values: { [k.categoryField]: list(k.cat['electricidad']!) } });
    expect((await k.cuadra.undo.action(auditActionId!)).value).toEqual({ done: 1, kept: [{ reason: 'changed_later', count: 1 }] });
  });
  it('los fijos y lo que no se deshace', async () => {
    const m = await k.cuadra.schedules.postMany(k.ws, [{ scheduleId: k.rent, dueDate: '2026-06-05' }]);
    expect((await k.cuadra.undo.action(m.auditActionId!)).value).toEqual({ done: 1, kept: [] });
    expect((await k.cuadra.undo.action(m.auditActionId!)).value).toEqual({ done: 0, kept: [] });
    expect(await codeOf(k.cuadra.undo.action((await spend(k.cuadra)).auditActionId!))).toBe('not_found');
  });
});

describe('deshacer lo que se añadió a un lote, que es una acción aparte de la que lo creó', () => {
  const add = async (c: ComposedCuadra | ComposeKit['cuadra'], description: string, batchId?: Id) => {
    const r = (await c.batches.save({ workspaceId: k.ws, accountId: k.acc['caja']!, kind: 'expense', date: '2026-06-20', ...(batchId === undefined ? { label: 'Compras' } : { batchId }), rows: [{ amount: '10', description }] })).value;
    if (r.status !== 'saved') throw new Error(r.status);
    return r.batchId;
  };
  const states = (batch: Id) => k.driver.all('SELECT description, status FROM transactions WHERE batch_id = ? ORDER BY seq', [batch]);

  it('deshacer lo añadido deja lo que el lote ya tenía', async () => {
    const batch = await add(k.cuadra, 'a');
    const before = await money(k);
    const done = await save((c) => add(c, 'b', batch));
    k.clock.advance(60_000);
    expect((await undo(done.group)).status).toBe('undone');
    expect(await money(k)).toEqual(before);
    expect(await states(batch)).toEqual([{ description: 'a', status: 'active' }, { description: 'b', status: 'voided' }]);
    await clean();
  });

  it('deshacer el lote no se lleva lo que la persona le añadió después', async () => {
    const done = await save((c) => add(c, 'a'));
    await add(k.cuadra, 'b', done.value);
    k.clock.advance(60_000);
    expect((await undo(done.group)).status).toBe('undone');
    expect(await states(done.value)).toEqual([{ description: 'a', status: 'voided' }, { description: 'b', status: 'active' }]);
    await clean();
  });
});

it('cada vuelta atrás del registro se ha probado', () => {
  expect(Object.entries(INVERSES).filter(([message, inverse]) => 'step' in inverse && !proven.has(message)).map(([message]) => message)).toEqual([]);
});

describe('deshacer no deja de más ni de menos', () => {
  const later = async <T>(group: (c: ComposedCuadra) => Promise<T>) => {
    const done = await save(group);
    await clean();
    k.clock.advance(60_000);
    return done;
  };

  it('quitar el abono que había saldado una deuda: vuelve a quedar pagada', async () => {
    const { entry } = (await k.cuadra.debts.addPayment(k.debt, { accountId: k.acc['banco']!, amountMinor: 1_180_000, date: '2026-06-20' })).value;
    await k.cuadra.debts.settle(k.debt, 'paid');
    const before = await money(k);
    const done = await later((c) => c.transactions.void(entry.transactionId!));
    expect((await k.cuadra.debts.get(k.debt)).settledAs).toBeNull();
    expect((await undo(done.group)).status).toBe('undone');
    expect(await k.cuadra.debts.get(k.debt)).toMatchObject({ settledAs: 'paid', balanceMinor: 0 });
    expect(await money(k)).toEqual(before);
    await clean();
  });

  it('un arqueo que cuadró no anota nada: no hay nada que deshacer', async () => {
    const counted = (await k.cuadra.accounts.get(k.acc['caja']!)) && 5_000_000;
    const done = await later((c) => c.cash.count({ accountId: k.acc['caja']!, countedMinor: counted }));
    expect(undoOutlook(done.entries)).toMatchObject({ can: false, why: 'nothing' });
    expect(await codeOf(undo(done.group))).toBe('not_undoable');
    // Junto a otra cosa no estorba.
    const both = await later(async (c) => {
      await spend(c);
      await c.cash.count({ accountId: k.acc['caja']!, countedMinor: 4_990_000 });
    });
    expect((await undo(both.group)).status).toBe('undone');
  });

  it('omitir una fecha y recuperarla en el mismo grupo', async () => {
    const done = await later(async (c) => {
      await c.schedules.skip(k.rent, '2026-06-05');
      await c.schedules.unskip(k.rent, '2026-06-05');
    });
    expect((await undo(done.group)).status).toBe('undone');
    await clean();
  });

  describe('lo anulado con su lote vuelve a ser cosa del lote', () => {
    const capture = async () => {
      const r = await k.cuadra.batches.capture({ workspaceId: k.ws, accountId: k.acc['caja']!, kind: 'expense', date: '2026-06-20', rows: [{ amount: '10', description: 'a' }, { amount: '20', description: 'b' }, { amount: '30', description: 'c' }] as never });
      const batch = (r as unknown as { batchId: Id }).batchId;
      const ids = (await k.driver.all<{ id: Id }>('SELECT id FROM transactions WHERE batch_id = ? ORDER BY seq', [batch])).map((x) => x.id);
      return { batch, ids };
    };
    const rows = (batch: Id) => k.driver.all('SELECT seq, status, void_reason, voided_with_batch FROM transactions WHERE batch_id = ? ORDER BY seq', [batch]);

    it.each<[string, (c: ComposedCuadra, x: { batch: Id; ids: Id[] }) => Promise<unknown>]>([
      ['recuperar uno', (c, { ids }) => c.transactions.restore(ids[1]!)],
      ['recuperar el lote', (c, { batch }) => c.batches.restore(batch)],
    ])('%s y deshacerlo', async (_, op) => {
      const x = await capture();
      await k.cuadra.batches.void(x.batch, 'Repetido');
      // Uno ya lo había recuperado la persona: eso no es del grupo.
      await k.cuadra.transactions.restore(x.ids[0]!);
      const before = await rows(x.batch);
      const done = await later((c) => op(c, x));
      expect((await undo(done.group)).status).toBe('undone');
      expect(await rows(x.batch)).toEqual(before);
      await clean();
    });

    it('anular el lote y deshacerlo no recupera lo que ya estaba anulado', async () => {
      const x = await capture();
      await k.cuadra.batches.void(x.batch, 'Todo mal');
      await k.cuadra.transactions.restore(x.ids[0]!);
      const before = await rows(x.batch);
      const done = await later((c) => c.batches.void(x.batch));
      expect((await undo(done.group)).status).toBe('undone');
      expect(await rows(x.batch)).toEqual(before);
    });
  });

  it('separar el comprobante de un movimiento anulado y deshacerlo', async () => {
    const id = (await spend(k.cuadra)).value.id;
    const v = (await k.cuadra.vouchers.attach({ transactionId: id }, { number: ncf('B01', 94) })).value.id;
    await k.cuadra.transactions.void(id);
    const done = await later((c) => c.vouchers.unlink(v, { transactionId: id }));
    expect((await undo(done.group)).status).toBe('undone');
    expect((await k.cuadra.vouchers.get(v)).links.map((l) => l.transactionId)).toEqual([id]);
    await clean();
  });

  // Con el número en las dos partes, el papel se queda con la primera; solo en la segunda, se anula al juntar.
  it.each([['en las dos partes', false], ['solo en la segunda', true]] as const)('juntar una compra dividida y deshacerlo devuelve el comprobante, con su proveedor y su propina: %s', async (_, secondOnly) => {
    const ref = { [k.field.reference]: { type: 'text' as const, value: ncf('B01', 95) } };
    const [a, b] = (await k.cuadra.transactions.createSplit({
      accountId: k.acc['banco']!, kind: 'expense', amountMinor: 900, date: '2026-06-20', description: 'Súper', values: secondOnly ? {} : ref,
      parts: [{ amountMinor: 400 }, { amountMinor: 500, ...(secondOnly ? { values: ref } : {}) }],
    })).value.parts;
    const paper = () => k.cuadra.vouchers.list(k.ws, { target: { transactionId: b!.id } });
    const [voucher] = await paper();
    await k.cuadra.vouchers.update(voucher!.id, { contactId: k.supplier, tipMinor: 50 });
    const held = async () => (await paper()).map(({ id, number, contactId, tipMinor, links }) => ({ id, number, contactId, tipMinor, links: links.length }));
    const before = await held();
    const done = await later((c) => c.transactions.unsplit(a!.id));
    expect((await undo(done.group)).status).toBe('undone');
    expect(await held()).toEqual(before);
    await clean();
  });

  it('cambiar de cuenta a varios con foto deja el libro entero, también al deshacerlo', async () => {
    const id = (await spend(k.cuadra)).value.id;
    await k.cuadra.attachments.add(id, [{ name: 'a.jpg', bytes: JPG(5) }]);
    const done = await later((c) => c.bulk.move({ workspaceId: k.ws, select: { ids: [id] }, change: { op: 'account', accountId: k.acc['banco']! } }));
    expect((await undo(done.group)).status).toBe('undone');
    await clean();
  });

  it('un reparto que la persona ya devolvió no se saca otra vez', async () => {
    const goal = (await k.cuadra.goals.create({ workspaceId: k.ws, accountId: k.acc['caja']!, name: 'Nevera', targetMinor: 900_000, initialMinor: 50_000 })).value.id;
    const done = await later((c) => c.allocation.apply(k.ws, { fromAccountId: k.acc['caja']!, goals: [{ goalId: goal, amountMinor: 30_000 }], savings: [] }));
    await k.cuadra.goals.take(goal, { amountMinor: 30_000 });
    expect(await codeOf(undo(done.group))).toBe('changed_later');
  });

  it('un gasto suyo que la persona repartió después', async () => {
    const done = await later(async (c) => (await spend(c)).value.id);
    await k.cuadra.transactions.split(done.value, { parts: [{ amountMinor: 6_000 }, { amountMinor: 4_000 }] });
    expect(await codeOf(undo(done.group))).toBe('changed_later');
  });
});

describe('deshacer con un papel unido', () => {
  const N = ncf('B01', 7);
  const OTHER = ncf('B01', 8);
  const buy = (amount: number, voucher = N, date = '2026-06-10') => k.buy(amount, { who: k.supplier, voucher, date });
  const paperOf = async (id: Id) => (await k.cuadra.vouchers.list(k.ws, { target: { transactionId: id } }))[0]!.id;
  /** Cada papel vivo con sus importes propios y lo que respalda. */
  const papers = () =>
    k.driver.all(`SELECT v.number, v.tip_minor AS tip, v.details, (SELECT group_concat(t.amount_minor) FROM (SELECT t.amount_minor FROM voucher_links l
      JOIN transactions t ON t.id = l.transaction_id AND t.status = 'active' WHERE l.voucher_id = v.id ORDER BY t.amount_minor) t) AS covers
      FROM vouchers v WHERE v.voided_at IS NULL ORDER BY covers, v.number`);
  /** El mismo NCF anotado en dos gastos, cada copia con lo suyo. `joined`: ya unidas en el papel del primero. */
  const pair = async (joined: boolean) => {
    const a = await buy(10_000);
    const b = await buy(5_000, N, '2026-06-20');
    await k.cuadra.vouchers.update(await paperOf(a), { tipMinor: 100 });
    await k.cuadra.vouchers.update(await paperOf(b), { tipMinor: 30, extra: { proportionalMinor: 7 } });
    const v = await paperOf(a);
    if (joined) await k.cuadra.vouchers.link(v, { transactionId: b });
    return { a, b, v };
  };
  type Pair = Awaited<ReturnType<typeof pair>>;
  type Person = ComposeKit['cuadra'];
  const renumber = (c: Person | ComposedCuadra, id: Id, number = OTHER) => c.transactions.update(id, { values: { [k.field.reference]: { type: 'text', value: number } } });

  it.each<[string, boolean, (c: ComposedCuadra, x: Pair) => Promise<unknown>]>([
    ['unir', false, (c, x) => c.vouchers.link(x.v, { transactionId: x.b })],
    ['separar la otra mitad', true, (c, x) => c.vouchers.unlink(x.v, { transactionId: x.b })],
    ['separar la del papel', true, (c, x) => c.vouchers.unlink(x.v, { transactionId: x.a })],
    ['anular una mitad', true, (c, x) => c.transactions.void(x.b)],
    ['cambiar de cuenta una mitad', true, (c, x) => c.transactions.moveToAccount(x.b, k.acc['caja']!)],
    ['cambiar el número de una mitad', true, (c, x) => renumber(c, x.b)],
    ['cambiar el número de la del papel', true, (c, x) => renumber(c, x.a)],
    ['unir y corregir los datos del papel', false, async (c, x) => {
      await c.vouchers.link(x.v, { transactionId: x.b });
      await c.vouchers.update(x.v, { tipMinor: 999, extra: { proportionalMinor: 20 } });
    }],
    ['unir y anular', false, async (c, x) => {
      await c.vouchers.link(x.v, { transactionId: x.b });
      await c.transactions.void(x.b);
    }],
  ])('%s: cada papel vuelve con lo suyo', async (_, joined, op) => {
    const x = await pair(joined);
    const before = await papers();
    const done = await save((c) => op(c, x));
    await clean();
    k.clock.advance(60_000);
    expect((await undo(done.group)).status).toBe('undone');
    expect(await papers()).toEqual(before);
    await clean();
  });

  const cases: Array<[string, boolean, (c: ComposedCuadra, x: Pair) => Promise<unknown>, (c: Person, x: Pair) => Promise<unknown>]> = [
    ['unió, y la persona cambia el número de lo que se unió', false, (c, x) => c.vouchers.link(x.v, { transactionId: x.b }), (c, x) => renumber(c, x.b)],
    ['unió, y la persona cambia la proporcionalidad', false, (c, x) => c.vouchers.link(x.v, { transactionId: x.b }), (c, x) => c.vouchers.update(x.v, { extra: { proportionalMinor: 500 } })],
    ['separó, y la persona cambia el número de lo que salió', true, (c, x) => c.vouchers.unlink(x.v, { transactionId: x.b }), (c, x) => renumber(c, x.b)],
    ['separó, y la persona cambia el número de lo que se quedó', true, (c, x) => c.vouchers.unlink(x.v, { transactionId: x.b }), (c, x) => renumber(c, x.a)],
    ['corrigió la proporcionalidad, y la persona une las dos copias', false, (c, x) => c.vouchers.update(x.v, { extra: { proportionalMinor: 20 } }), (c, x) => c.vouchers.link(x.v, { transactionId: x.b })],
    ['corrigió la propina, y la persona unió ese papel al otro', false, (c, x) => c.vouchers.update(x.v, { tipMinor: 999 }), async (c, x) => c.vouchers.link(await paperOf(x.b), { transactionId: x.a })],
    ['corrigió el ITBIS al costo, y la persona unió ese papel al otro', false, (c, x) => c.vouchers.update(x.v, { vatToCostMinor: 40 }), async (c, x) => c.vouchers.link(await paperOf(x.b), { transactionId: x.a })],
  ];
  it.each(cases)('%s: no se pisa', async (_, joined, group, person) => {
    const x = await pair(joined);
    const done = await save((c) => group(c, x));
    k.clock.advance(60_000);
    await person(k.cuadra, x);
    const before = await dump(k.driver);
    expect(await codeOf(undo(done.group))).toBe('changed_later');
    expect(await dump(k.driver)).toEqual(before);
  });

  // Al quitar el número se anula el papel de lo que sale, con lo propio: deshacer no lo puede devolver y lo dice.
  it('quitar el número a una mitad con importes propios no se deshace a medias', async () => {
    const x = await pair(true);
    const done = await save((c) => c.transactions.update(x.b, { values: { [k.field.reference]: null } }));
    k.clock.advance(60_000);
    const before = await dump(k.driver);
    expect(await codeOf(undo(done.group))).toBe('not_undoable');
    expect(await dump(k.driver)).toEqual(before);
  });

  it('quitar el número a una mitad sin nada propio se deshace y vuelve a unirse', async () => {
    const a = await buy(10_000);
    const b = await buy(5_000, N, '2026-06-20');
    await k.cuadra.vouchers.link(await paperOf(a), { transactionId: b });
    const before = await papers();
    const done = await save((c) => c.transactions.update(b, { values: { [k.field.reference]: null } }));
    k.clock.advance(60_000);
    expect((await undo(done.group)).status).toBe('undone');
    expect(await papers()).toEqual(before);
    await clean();
  });

  it('le puso el número a un gasto, y la persona lo unió con el que ya lo tenía: no se deshace la unión por detrás', async () => {
    const a = await buy(10_000);
    const b = (await spend(k.cuadra)).value.id;
    const done = await save((c) => renumber(c, b, N));
    k.clock.advance(60_000);
    await k.cuadra.vouchers.link(await paperOf(a), { transactionId: b });
    expect(await codeOf(undo(done.group))).toBe('changed_later');
  });
});

describe('lo de Conciliar e Impuestos que no se deshace desde aquí', () => {
  const refusal = (group: Id) => k.cuadra.undo.group(null, k.ws, group).then(() => 'deshecho', (e: { code: string; details?: { reason?: string } }) => [e.code, e.details?.reason ?? null]);
  const record = (c: ComposedCuadra | ComposeKit['cuadra']) => c.reconciliation.record(k.statement, [{ lineId: k.line, as: 'movement', values: { [k.categoryField]: list(k.cat['electricidad']!) } }]);

  it('devolver lo creado desde el extracto ya era una vuelta atrás', async () => {
    const { done: made } = (await record(k.cuadra)).value;
    const done = await save((c) => c.reconciliation.takeBack(k.statement, made));
    expect(done.entries.map((e) => e.message)).toEqual(['audit.statement.takeBack']);
    expect(await refusal(done.group)).toEqual(['not_undoable', 'undo']);
  });

  it('si la persona devolvió lo que el grupo creó desde el extracto, el grupo ya no se deshace', async () => {
    const done = await save(record);
    k.clock.advance(60_000);
    await k.cuadra.reconciliation.takeBack(k.statement, done.value.value.done);
    expect(await refusal(done.group)).toEqual(['changed_later', null]);
  });

  it.each<[string, string[], (c: ComposedCuadra) => Promise<unknown>]>([
    ['presentar', ['audit.filing.file'], (c) => c.fiscal.file(k.ws, { obligation: '607', period: '2026-05' })],
    ['volver a presentar', ['audit.filing.file', 'audit.filing.file'], async (c) => {
      await c.fiscal.file(k.ws, { obligation: '607', period: '2026-05' });
      await c.fiscal.file(k.ws, { obligation: '607', period: '2026-05' });
    }],
    ['quitar la marca de presentado', ['audit.filing.file', 'audit.filing.void'], async (c) => {
      const filing = (await c.fiscal.file(k.ws, { obligation: '607', period: '2026-05' })).value;
      await c.fiscal.unfile(filing.id, 'Se marcó por error');
    }],
    ['anular números que se perdieron', ['audit.fiscal.unused'], (c) => c.fiscal.voidUnused(k.ws, { from: ncf('B01', 50), to: ncf('B01', 51), date: '2026-06-20', code: 5 })],
    ['anular un comprobante', ['audit.debt.charge', 'audit.voucher.add', 'audit.voucher.void'], async (c) => {
      const { entry } = (await c.debts.addCharge(k.debt, { amountMinor: 100_000, date: '2026-06-20' })).value;
      const v = (await c.vouchers.attach({ debtEntryId: entry.id }, { number: ncf('B01', 60) })).value.id;
      await c.vouchers.void(v, { reason: 'Se emitió mal' });
    }],
  ])('%s es de la persona', async (_, messages, op) => {
    const done = await save(op);
    expect(done.entries.map((e) => e.message)).toEqual(messages);
    expect(await refusal(done.group)).toEqual(['not_undoable', 'person']);
    await clean();
  });
});

describe('deshacer el comprobante que se puso', () => {
  // Quitarlo no es anularlo ante la DGII: ni va al 608 ni se queda con el número.
  it('el número de una venta queda libre y no sale en el 608', async () => {
    const debt = (await k.cuadra.debts.create({ workspaceId: k.ws, side: 'owed', name: 'Cliente de prueba' })).value.id;
    const done = await save(async (c) => {
      const { entry } = (await c.debts.addCharge(debt, { amountMinor: 100_000, date: '2026-06-20' })).value;
      await c.vouchers.attach({ debtEntryId: entry.id }, { number: ncf('B01', 62) });
    });
    k.clock.advance(60_000);
    expect((await undo(done.group)).status).toBe('undone');
    expect((await k.cuadra.fiscal.preview(k.ws, '608', '2026-06')).count).toBe(0);
    expect(await k.driver.all('SELECT v.void_code AS code, v.void_reason AS reason, (SELECT count(*) FROM voucher_links l WHERE l.voucher_id = v.id) AS links FROM vouchers v WHERE v.number = ?', [ncf('B01', 62)]))
      .toEqual([{ code: null, reason: null, links: 0 }]);
    await clean();
  });
});

describe('deshacer lo que ya va en un formulario presentado', () => {
  const N = ncf('B01', 21);
  const buy = (c: ComposedCuadra) =>
    c.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 118_000, date: '2026-06-20', description: 'Con comprobante', values: { [k.categoryField]: list(k.cat['mercancia']!), [k.field.contact]: list(k.supplier), [k.field.reference]: { type: 'text', value: N } } });
  const outlook = (group: Id) => k.cuadra.undo.outlook(k.ws, group);
  const file = (obligation: '606' | '607' | 'it1', status?: 'not_applicable') => k.cuadra.fiscal.file(k.ws, { obligation, period: '2026-06', ...(status === undefined ? {} : { status }) });

  it('no se impide, pero se dice en cuáles va', async () => {
    const done = await save(buy);
    expect(await outlook(done.group)).toEqual({ can: true, why: null, leaves: [] });
    k.clock.advance(60_000);
    await file('606');
    await file('607');
    await file('it1');
    const filed = [{ obligation: '606', period: '2026-06' }, { obligation: 'it1', period: '2026-06' }];
    expect((await outlook(done.group)).filed).toEqual(filed);
    // Quien deshace sin haber mirado antes también se entera.
    expect(await undo(done.group)).toMatchObject({ status: 'undone', filed });
  });

  it('no dice nada de lo presentado antes, de lo que se quitó ni de lo que no tocaba', async () => {
    await buy(k.cuadra as unknown as ComposedCuadra);
    k.clock.advance(60_000);
    await file('606');
    k.clock.advance(60_000);
    const done = await save((c) => spend(c));
    expect((await outlook(done.group)).filed).toBeUndefined();
    const second = await save((c) => c.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 1_000, date: '2026-06-20', description: 'x', values: { [k.categoryField]: list(k.cat['mercancia']!), [k.field.contact]: list(k.supplier), [k.field.reference]: { type: 'text', value: ncf('B01', 22) } } }));
    k.clock.advance(60_000);
    const filing = (await file('606')).value;
    expect((await outlook(second.group)).filed).toEqual([{ obligation: '606', period: '2026-06' }]);
    await k.cuadra.fiscal.unfile(filing.id, 'Era otra');
    // La marca que queda de ese mes es la de antes del grupo.
    expect((await outlook(second.group)).filed).toBeUndefined();
  });
});
