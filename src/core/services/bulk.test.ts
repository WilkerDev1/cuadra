// Cambiar en bloque: varios movimientos, una sola acción de historial, y volver atrás sin pisar lo que se tocó después.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Cuadra } from '../index';
import type { FieldValue, FieldValues, Id } from '../types';
import type { BulkChangeResult, BulkSkipReason } from './bulk';
import { codeOf, countRows } from './movements.testkit';

const DOP = { code: 'DOP', minorDigits: 2 } as const;
let h: TestCuadra; // hoy es 2026-06-15
let c: Cuadra;
let ws: Id;
let bank: Id;
let cash: Id;
let category: Id;
let contact: Id;
let note: Id;
let o: Record<string, Id>;

beforeEach(async () => {
  h = await createTestCuadra();
  c = h.cuadra;
  ws = (await c.workspaces.create({ name: 'Colmado', currency: DOP })).value.id;
  bank = (await c.accounts.create({ workspaceId: ws, name: 'Banco', type: 'bank' })).value.id;
  cash = (await c.accounts.create({ workspaceId: ws, name: 'Caja', type: 'cash' })).value.id;
  const cat = (await c.fields.create({
    workspaceId: ws, label: 'Categoría', type: 'list', role: 'category',
    options: [{ label: 'Luz', appliesTo: 'out' }, { label: 'Agua', appliesTo: 'out' }, { label: 'Ventas', appliesTo: 'in' }, { label: 'Varios' }],
  })).value;
  const who = (await c.fields.create({ workspaceId: ws, label: 'Contacto', type: 'list', role: 'contact', options: [{ label: 'Edesur' }, { label: 'Ana' }] })).value;
  category = cat.id;
  contact = who.id;
  note = (await c.fields.create({ workspaceId: ws, label: 'Referencia', type: 'text' })).value.id;
  o = Object.fromEntries([...cat.options, ...who.options].map((x) => [x.label, x.id]));
});
afterEach(async () => {
  await h.driver.close();
});

const opt = (label: string): FieldValue => ({ type: 'list', optionId: o[label]! });
const cat = (label: string | null): FieldValues => (label === null ? {} : { [category]: opt(label) });
const tx = async (label: string | null, amountMinor: number, extra: { kind?: 'income' | 'expense'; date?: string; description?: string; values?: FieldValues; accountId?: Id } = {}): Promise<Id> =>
  (await c.transactions.create({
    accountId: extra.accountId ?? bank, kind: extra.kind ?? 'expense', amountMinor, date: extra.date ?? '2026-06-10',
    description: extra.description ?? `Pago ${amountMinor}`, values: { ...cat(label), ...extra.values },
  })).value.id;
const labelOf = async (id: Id): Promise<string | null> => {
  const v = (await c.transactions.get(id)).values[category];
  return v?.type === 'list' ? (Object.entries(o).find(([, x]) => x === v.optionId)?.[0] ?? '?') : null;
};
const to = (ids: Id[], label: string | null, more: { dryRun?: boolean; include?: Array<'reconciled'> } = {}) =>
  c.bulk.reclassify({ workspaceId: ws, select: { ids }, set: { [category]: label === null ? null : opt(label) }, ...more });
const skips = (r: BulkChangeResult): Partial<Record<BulkSkipReason, Id[]>> => Object.fromEntries(r.skipped.map((s) => [s.reason, s.ids]));
const reconcile = async (id: Id, status: 'open' | 'done' = 'done') => {
  const at = '2026-06-15T12:00:00.000Z';
  const s = h.ids.next();
  await h.driver.run(
    `INSERT INTO statements (id, workspace_id, account_id, source, through_date, closing_minor, created_at, updated_at)
     VALUES (?, ?, ?, 'manual', '2026-06-30', 0, ?, ?)`,
    [s, ws, bank, at, at],
  );
  await h.driver.run('INSERT INTO statement_items (transaction_id, statement_id, line_id, created_at) VALUES (?, ?, NULL, ?)', [id, s, at]);
  if (status === 'done') await h.driver.run("UPDATE statements SET status = 'done', done_at = ? WHERE id = ?", [at, s]);
};
const payInvoice = async (id: Id) => {
  const at = '2026-06-15T12:00:00.000Z';
  const debt = (await c.debts.create({ workspaceId: ws, side: 'owed', name: 'Ana', initial: { amountMinor: 50_000, date: '2026-06-01' } })).value.id;
  const entryId = (await c.debts.addPayment(debt, { transactionId: id })).value.entry.id;
  const invoice = h.ids.next();
  await h.driver.run(
    `INSERT INTO invoices (id, workspace_id, kind, number, status, issue_date, subtotal_minor, total_minor, issued_at, created_at, updated_at)
     VALUES (?, ?, 'invoice', 1, 'issued', '2026-06-01', 50000, 50000, ?, ?, ?)`,
    [invoice, ws, at, at, at],
  );
  await h.driver.run('INSERT INTO invoice_payments (invoice_id, debt_entry_id, amount_minor, created_at) VALUES (?, ?, 100, ?)', [invoice, entryId, at]);
};

describe('reclassify', () => {
  it('cambia los marcados en una sola acción, con una línea por movimiento, y la cadena verifica', async () => {
    const a = await tx('Varios', 1_000);
    const b = await tx(null, 2_000);
    const d = await tx('Luz', 3_000);
    const before = await countRows(h.driver, 'audit_log');
    const m = await to([a, b, d], 'Luz');
    expect(m.value).toEqual({ matched: 3, changed: 2, unchanged: 1, totalMinor: 3_000, inMinor: 0, outMinor: 3_000, skipped: [] });
    expect(await Promise.all([a, b, d].map(labelOf))).toEqual(['Luz', 'Luz', 'Luz']);
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    const [entry] = (await c.audit.list(ws, { limit: 1 })).items;
    expect(entry).toMatchObject({ id: m.auditActionId, action: 'edit', entityType: 'transaction', entityId: null, message: 'audit.bulk.reclassify', params: { count: 2, sumMinor: 3_000, what: 'Categoría: Luz' } });
    expect(entry!.changes).toEqual([
      { entityId: a, path: `field:${category}`, old: opt('Varios'), new: opt('Luz') },
      { entityId: b, path: `field:${category}`, old: null, new: opt('Luz') },
    ]);
    // El historial de cada movimiento lo cuenta.
    expect((await c.transactions.history(b))[0]!.id).toBe(m.auditActionId);
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  });

  it('dryRun dice cuántos, cuánto y cuáles no, sin escribir nada; luego hace exactamente eso', async () => {
    const closed = await tx('Varios', 700, { date: '2026-05-10' });
    const reconciled = await tx('Varios', 800);
    const invoiced = await tx('Varios', 900, { kind: 'income' });
    const voided = await tx('Varios', 1_100);
    const open = await tx('Varios', 1_200);
    const income = await tx('Varios', 1_300, { kind: 'income' });
    await c.transactions.void(voided);
    await reconcile(reconciled);
    await payInvoice(invoiced);
    await c.closings.close(ws, { throughDate: '2026-05-31' });
    const ids = [closed, reconciled, invoiced, voided, open, income];
    const log = await countRows(h.driver, 'audit_log');
    const dry = await to(ids, null, { dryRun: true });
    expect(dry.auditActionId).toBeNull();
    expect(dry.value).toMatchObject({ matched: 6, changed: 2, unchanged: 0, totalMinor: 2_500, inMinor: 1_300, outMinor: 1_200 });
    expect(skips(dry.value)).toEqual({ period_closed: [closed], reconciled: [reconciled], invoiced: [invoiced], voided: [voided] });
    expect(dry.value.skipped.find((s) => s.reason === 'period_closed')).toMatchObject({ count: 1, totalMinor: 700 });
    expect(await countRows(h.driver, 'audit_log')).toBe(log);
    expect(await labelOf(open)).toBe('Varios');

    const done = await to(ids, null);
    expect(done.value).toEqual(dry.value);
    expect(await Promise.all(ids.map(labelOf))).toEqual(['Varios', 'Varios', 'Varios', 'Varios', null, null]);
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  });

  it('lo conciliado se queda fuera salvo que se pida: la categoría no cambia lo que dijo el banco', async () => {
    const a = await tx('Varios', 800);
    const pending = await tx('Varios', 900);
    await reconcile(a);
    await reconcile(pending, 'open'); // una conciliación a medias no protege nada
    expect((await to([a, pending], 'Luz', { dryRun: true })).value).toMatchObject({ changed: 1, totalMinor: 900 });
    expect((await to([a, pending], 'Luz', { include: ['reconciled'] })).value).toMatchObject({ changed: 2, skipped: [] });
    expect(await labelOf(a)).toBe('Luz');
  });

  it('por filtro, con los que se desmarcaron fuera', async () => {
    const ids = [await tx('Varios', 1), await tx('Varios', 2), await tx('Varios', 3), await tx('Luz', 4)];
    const input = { workspaceId: ws, select: { filter: { fields: [{ fieldId: category, op: 'any_of' as const, optionIds: [o['Varios']!] }] }, except: [ids[1]!] }, set: cat('Agua') };
    expect((await c.bulk.reclassify({ ...input, dryRun: true })).value).toMatchObject({ matched: 2, changed: 2, totalMinor: 4 });
    await c.bulk.reclassify(input);
    expect(await Promise.all(ids.map(labelOf))).toEqual(['Agua', 'Varios', 'Agua', 'Luz']);
  });

  it('una opción de salidas no se pone en entradas, y una transferencia no lleva categoría pero sí otros campos', async () => {
    const sale = await tx(null, 500, { kind: 'income' });
    const bill = await tx(null, 600);
    const { out, in: inn } = (await c.transactions.createTransfer({ fromAccountId: bank, toAccountId: cash, amountMinor: 5_000, date: '2026-06-10', description: 'Retiro' })).value;
    const m = await to([sale, bill, out.id], 'Luz');
    expect(m.value).toMatchObject({ matched: 3, changed: 1, totalMinor: 600 });
    expect(skips(m.value)).toEqual({ not_applicable: [sale, out.id] });
    // Los dos lados de una transferencia dicen lo mismo, aunque solo se marque uno. Cuenta como un movimiento.
    const ref = await c.bulk.reclassify({ workspaceId: ws, select: { ids: [inn.id] }, set: { [note]: { type: 'text', value: 'BHD 22' } } });
    expect(ref.value).toMatchObject({ matched: 1, changed: 1, totalMinor: 5_000, inMinor: 0, outMinor: 0 });
    for (const id of [out.id, inn.id]) expect((await c.transactions.get(id)).values[note]).toEqual({ type: 'text', value: 'BHD 22' });
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  });

  it('varios campos a la vez; un texto en blanco vacía el campo', async () => {
    const a = await tx('Varios', 100, { values: { [note]: { type: 'text', value: 'x' } } });
    await c.bulk.reclassify({ workspaceId: ws, select: { ids: [a] }, set: { ...cat('Luz'), [contact]: opt('Edesur'), [note]: { type: 'text', value: '  ' } } });
    expect((await c.transactions.get(a)).values).toEqual({ [category]: opt('Luz'), [contact]: opt('Edesur') });
  });

  it('sin nada que cambiar no deja acción', async () => {
    const a = await tx('Luz', 100);
    const log = await countRows(h.driver, 'audit_log');
    expect((await to([a], 'Luz')).auditActionId).toBeNull();
    expect(await countRows(h.driver, 'audit_log')).toBe(log);
  });

  it('rechaza lo que no es del espacio, opciones inactivas y peticiones vacías', async () => {
    const a = await tx('Varios', 100);
    const other = (await c.workspaces.create({ name: 'Otro', currency: DOP })).value.id;
    expect(await codeOf(c.bulk.reclassify({ workspaceId: other, select: { ids: [a] }, set: {} }))).toBe('not_found');
    expect(await codeOf(to([a, 'nadie'], 'Luz'))).toBe('not_found');
    expect(await codeOf(c.bulk.reclassify({ workspaceId: ws, select: { ids: [a] }, set: { nadie: null } }))).toBe('not_found');
    expect(await codeOf(c.bulk.reclassify({ workspaceId: ws, select: { ids: [a] }, set: { [category]: opt('Edesur') } }))).toBe('field_value_type_mismatch');
    await c.fields.deactivateOption(o['Agua']!);
    expect(await codeOf(to([a], 'Agua'))).toBe('option_inactive');
    expect(await labelOf(a)).toBe('Varios');
  });
});

describe('revert', () => {
  it('devuelve cada uno a lo que tenía, en otra acción que también se puede deshacer', async () => {
    const ids = [await tx('Varios', 1), await tx(null, 2), await tx('Agua', 3)];
    const m = await to(ids, 'Luz');
    const back = await c.bulk.revert(m.auditActionId!);
    expect(back.value).toMatchObject({ matched: 3, changed: 3, skipped: [] });
    expect(await Promise.all(ids.map(labelOf))).toEqual(['Varios', null, 'Agua']);
    const [entry] = (await c.audit.list(ws, { limit: 1 })).items;
    expect(entry).toMatchObject({ message: 'audit.bulk.revert', params: { count: 3, reverts: m.auditActionId } });
    await c.bulk.revert(back.auditActionId!);
    expect(await Promise.all(ids.map(labelOf))).toEqual(['Luz', 'Luz', 'Luz']);
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  });

  it('lo que alguien tocó después se queda como lo dejó, aunque lo dejara igual', async () => {
    const [a, b, d, e] = [await tx('Varios', 1), await tx('Varios', 2), await tx('Varios', 3), await tx('Varios', 4)];
    const m = await to([a, b, d, e], 'Luz');
    await c.transactions.update(a, { values: cat('Agua') });
    await c.transactions.update(b, { values: cat('Agua') }); // fue y volvió: alguien ya decidió «Luz»
    await c.transactions.update(b, { values: cat('Luz') });
    await c.transactions.update(d, { notes: 'otra cosa' }); // no tocó la categoría
    await c.transactions.void(e);
    const back = await c.bulk.revert(m.auditActionId!);
    expect(back.value).toMatchObject({ matched: 4, changed: 1 });
    expect(skips(back.value)).toEqual({ changed_later: [a, b], voided: [e] });
    expect(await Promise.all([a, b, d].map(labelOf))).toEqual(['Agua', 'Luz', 'Varios']);
    expect((await c.transactions.get(d)).notes).toBe('otra cosa');
  });

  it('no toca un mes que se cerró entretanto, y si la categoría de antes se fusionó va a la nueva', async () => {
    const may = await tx('Varios', 1, { date: '2026-05-10' });
    const june = await tx('Varios', 2);
    const m = await to([may, june], 'Luz');
    await c.closings.close(ws, { throughDate: '2026-05-31' });
    await c.fields.mergeOptions(o['Varios']!, o['Agua']!);
    const back = await c.bulk.revert(m.auditActionId!);
    expect(skips(back.value)).toEqual({ period_closed: [may] });
    expect(await Promise.all([may, june].map(labelOf))).toEqual(['Luz', 'Agua']);
  });

  it('solo deshace cambios en bloque', async () => {
    const a = await tx('Varios', 1);
    const edit = await c.transactions.update(a, { values: cat('Luz') });
    expect(await codeOf(c.bulk.revert(edit.auditActionId!))).toBe('not_found');
    expect(await codeOf(c.bulk.revert('nadie'))).toBe('not_found');
  });
});

describe('similar: «También los otros 14 de Edesur»', () => {
  const edesur = (extra: { label?: string | null; date?: string; kind?: 'income' | 'expense' } = {}) =>
    tx(extra.label ?? null, 1_000, { description: `Pago ${h.ids.next().slice(-4)}`, values: { [contact]: opt('Edesur') }, ...(extra.date ? { date: extra.date } : {}), ...(extra.kind ? { kind: extra.kind } : {}) });

  it('los del mismo contacto y sentido que siguen sin clasificar, o como estaba el que se corrigió', async () => {
    const first = await edesur({ label: 'Varios' });
    const same = [await edesur({ label: 'Varios' }), await edesur()];
    await edesur({ label: 'Agua' }); // alguien lo puso en otra cosa a propósito
    await edesur({ label: 'Luz' }); // ya está
    await edesur({ kind: 'income' });
    await tx(null, 5_000, { values: { [contact]: opt('Ana') } });
    await c.transactions.update(first, { values: cat('Luz') });
    const s = await c.bulk.similar(first, category);
    expect(s).toEqual({ by: 'contact', label: 'Edesur', ids: same, totalMinor: 2_000 });
    await to(s!.ids, 'Luz');
    expect(await c.bulk.similar(first, category)).toBeNull();
  });

  it('sin contacto se guía por la descripción, sin tildes ni mayúsculas', async () => {
    const first = await tx(null, 1_000, { description: 'Café del día' });
    const same = await tx(null, 2_000, { description: 'cafe del dia' });
    await tx(null, 2_000, { description: 'Café del día para Ana' });
    await c.transactions.update(first, { values: cat('Varios') });
    expect(await c.bulk.similar(first, category)).toEqual({ by: 'description', label: 'Café del día', ids: [same], totalMinor: 2_000 });
  });

  it('no propone lo que no se podría cambiar, ni nada si el campo quedó vacío', async () => {
    await edesur({ date: '2026-05-02' });
    const first = await edesur();
    await c.closings.close(ws, { throughDate: '2026-05-31' });
    expect(await c.bulk.similar(first, category)).toBeNull();
    await edesur();
    expect(await c.bulk.similar(first, category)).toBeNull(); // el primero no tiene categoría que copiar
    await c.transactions.update(first, { values: cat('Luz') });
    expect((await c.bulk.similar(first, category))?.ids).toHaveLength(1);
  });
});
