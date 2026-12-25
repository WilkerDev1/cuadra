// En bloque: la fecha, la cuenta y anular. Una sola acción, lo que no se puede se queda fuera con su razón, y una sola
// vuelta atrás que devuelve también lo enlazado.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Cuadra } from '../index';
import type { FieldValues, Id } from '../types';
import type { BulkChangeResult, BulkMove, BulkSkipReason } from './bulk';
import { codeOf, countRows } from './movements.testkit';
import { seedStatement } from './statements.testkit';

const DOP = { code: 'DOP', minorDigits: 2 } as const;
let h: TestCuadra; // hoy es 2026-06-15
let c: Cuadra;
let ws: Id;
let bank: Id;
let cash: Id;
let category: Id;
let o: Record<string, Id>;

beforeEach(async () => {
  h = await createTestCuadra();
  c = h.cuadra;
  ws = (await c.workspaces.create({ name: 'Colmado', currency: DOP })).value.id;
  bank = (await c.accounts.create({ workspaceId: ws, name: 'Banco', type: 'bank' })).value.id;
  cash = (await c.accounts.create({ workspaceId: ws, name: 'Caja', type: 'cash' })).value.id;
  const cat = (await c.fields.create({ workspaceId: ws, label: 'Categoría', type: 'list', role: 'category', options: [{ label: 'Comida' }, { label: 'Hogar' }] })).value;
  category = cat.id;
  o = Object.fromEntries(cat.options.map((x) => [x.label, x.id]));
});
afterEach(async () => {
  await h.driver.close();
});

const values = (label: string): FieldValues => ({ [category]: { type: 'list', optionId: o[label]! } });
const tx = async (amountMinor: number, extra: { kind?: 'income' | 'expense'; date?: string; values?: FieldValues; accountId?: Id } = {}): Promise<Id> =>
  (await c.transactions.create({ accountId: bank, kind: 'expense', date: '2026-06-10', description: `Pago ${amountMinor}`, amountMinor, ...extra })).value.id;
const bought = async (): Promise<Id[]> => {
  const m = await c.transactions.createSplit({
    accountId: bank, kind: 'expense', amountMinor: 900, date: '2026-06-10', description: 'Súper',
    parts: [{ amountMinor: 600, values: values('Comida') }, { amountMinor: 300, values: values('Hogar') }],
  });
  return (await c.transactions.splitOf(m.value.parts[0]!.id))!.parts.map((p) => p.id);
};
const move = (ids: Id[], change: BulkMove, dryRun = false) => c.bulk.move({ workspaceId: ws, select: { ids }, change, dryRun });
const get = (id: Id) => c.transactions.get(id);
const skips = (r: BulkChangeResult): Partial<Record<BulkSkipReason, Id[]>> => Object.fromEntries(r.skipped.map((s) => [s.reason, s.ids]));
const balance = async (id: Id) => (await c.accounts.list(ws)).find((a) => a.id === id)!.balanceMinor;
const reconcile = (id: Id) => seedStatement(h, { workspaceId: ws, accountId: bank, transactionIds: [id], status: 'done' });
const ok = async () => expect((await c.integrity.verify(ws)).ok).toBe(true);

describe('fecha', () => {
  it('pone la misma fecha a todos en una acción y la devuelve de una vez', async () => {
    const ids = [await tx(100, { date: '2026-06-01' }), await tx(200, { date: '2026-06-02' }), await tx(300, { date: '2026-06-05' })];
    const before = await countRows(h.driver, 'audit_log');
    const m = await move(ids, { op: 'date', date: '2026-06-05' });
    expect(m.value).toEqual({ matched: 3, changed: 2, unchanged: 1, totalMinor: 300, inMinor: 0, outMinor: 300, skipped: [] });
    expect((await Promise.all(ids.map(get))).map((t) => t.date)).toEqual(['2026-06-05', '2026-06-05', '2026-06-05']);
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    expect((await c.audit.list(ws, { limit: 1 })).items[0]).toMatchObject({ action: 'edit', entityId: null, message: 'audit.bulk.date', params: { op: 'date', count: 2, date: '2026-06-05' } });
    expect((await c.bulk.revert(m.auditActionId!)).value).toMatchObject({ changed: 2 });
    expect((await Promise.all(ids.map(get))).map((t) => t.date)).toEqual(['2026-06-01', '2026-06-02', '2026-06-05']);
    await ok();
  });

  it('lo cerrado y lo conciliado se quedan; una fecha en un mes cerrado no entra', async () => {
    const [may, done, free] = [await tx(100, { date: '2026-05-10' }), await tx(200), await tx(300)];
    await reconcile(done);
    await c.closings.close(ws, { throughDate: '2026-05-31' });
    expect(skips((await move([may, done, free], { op: 'date', date: '2026-06-12' })).value)).toEqual({ period_closed: [may], reconciled: [done] });
    expect((await get(free)).date).toBe('2026-06-12');
    expect(skips((await move([free], { op: 'date', date: '2026-05-12' })).value)).toEqual({ period_closed: [free] });
    expect(await codeOf(move([free], { op: 'date', date: '2026-13-01' }))).toBe('invalid_date');
  });

  it('una compra dividida y una transferencia van enteras aunque se pida una fila', async () => {
    const parts = await bought();
    const { out, in: inn } = (await c.transactions.createTransfer({ fromAccountId: bank, toAccountId: cash, amountMinor: 50, date: '2026-06-10', description: 'A caja' })).value;
    const m = await move([parts[1]!, inn.id], { op: 'date', date: '2026-06-11' });
    expect(m.value).toMatchObject({ matched: 2, changed: 2, totalMinor: 950, outMinor: 900 });
    expect((await Promise.all([...parts, out.id, inn.id].map(get))).every((t) => t.date === '2026-06-11')).toBe(true);
    await c.bulk.revert(m.auditActionId!);
    expect((await Promise.all([...parts, out.id, inn.id].map(get))).every((t) => t.date === '2026-06-10')).toBe(true);
    await ok();
  });

  it('deshacer otra vez lo que quedó no cuenta como cambiado lo que ya volvió, y consta en parte', async () => {
    const [a, b] = [await tx(100), await tx(200)];
    const m = await move([a, b], { op: 'date', date: '2026-06-12' });
    await c.transactions.update(a, { date: '2026-06-14' });
    await c.bulk.revert(m.auditActionId!);
    const again = await c.bulk.revert(m.auditActionId!);
    expect(again).toMatchObject({ auditActionId: null, value: { matched: 1, changed: 0 } });
    expect(skips(again.value)).toEqual({ changed_later: [a] });
    expect((await c.audit.list(ws, {})).items.find((e) => e.id === m.auditActionId)).toMatchObject({ reverted: 'part' });
  });

  it('al deshacer, quien ya tiene otra fecha puesta después se queda', async () => {
    const [a, b] = [await tx(100), await tx(200)];
    const m = await move([a, b], { op: 'date', date: '2026-06-12' });
    await c.transactions.update(a, { date: '2026-06-14' });
    expect(skips((await c.bulk.revert(m.auditActionId!)).value)).toEqual({ changed_later: [a] });
    expect([(await get(a)).date, (await get(b)).date]).toEqual(['2026-06-14', '2026-06-10']);
  });
});

describe('anular', () => {
  it('anula de una vez con su motivo, y deshacer los devuelve', async () => {
    const ids = [await tx(100), await tx(200, { kind: 'income' })];
    const gone = await tx(300);
    await c.transactions.void(gone, 'antes');
    const dry = await move([...ids, gone], { op: 'void' }, true);
    expect(dry.value).toMatchObject({ matched: 3, changed: 2, inMinor: 200, outMinor: 100 });
    expect((await get(ids[0]!)).status).toBe('active');
    const m = await move([...ids, gone], { op: 'void', reason: ' Repetidos ' });
    expect(m.value).toEqual(dry.value);
    expect(skips(m.value)).toEqual({ voided: [gone] });
    expect(await get(ids[0]!)).toMatchObject({ status: 'voided', voidReason: 'Repetidos' });
    expect((await c.audit.list(ws, { limit: 1 })).items[0]).toMatchObject({ action: 'void', message: 'audit.bulk.void', params: { count: 2 } });
    expect(await balance(bank)).toBe(0);
    const back = await c.bulk.revert(m.auditActionId!);
    expect(back.value.changed).toBe(2);
    expect(await get(ids[0]!)).toMatchObject({ status: 'active', voidReason: null, voidedAt: null });
    expect((await get(gone)).voidReason).toBe('antes');
    expect(await balance(bank)).toBe(100);
    await c.bulk.revert(back.auditActionId!); // rehacer
    expect(await get(ids[1]!)).toMatchObject({ status: 'voided', voidReason: 'Repetidos' });
    await ok();
  });

  it('una deuda pagada se reabre y al deshacer vuelve a quedar en cero', async () => {
    const debt = (await c.debts.create({ workspaceId: ws, side: 'owe', name: 'Ana', initial: { amountMinor: 100, date: '2026-06-01' } })).value.id;
    const pay = await tx(100);
    await c.debts.addPayment(debt, { transactionId: pay });
    const m = await move([pay], { op: 'void' });
    expect((await c.debts.get(debt)).balanceMinor).toBe(100);
    await c.bulk.revert(m.auditActionId!);
    expect((await c.debts.get(debt)).balanceMinor).toBe(0);
    await ok();
  });

  it('una compra dividida se anula y vuelve entera', async () => {
    const parts = await bought();
    const m = await move([parts[0]!], { op: 'void' });
    expect(m.value).toMatchObject({ matched: 1, changed: 1, totalMinor: 900 });
    expect((await Promise.all(parts.map(get))).map((t) => t.status)).toEqual(['voided', 'voided']);
    await c.bulk.revert(m.auditActionId!);
    expect((await Promise.all(parts.map(get))).map((t) => t.status)).toEqual(['active', 'active']);
  });
});

describe('cuenta', () => {
  it('anota cada uno en la otra cuenta con todo lo suyo, y deshacer los devuelve', async () => {
    const a = await tx(100, { values: values('Comida') });
    const b = await tx(200, { kind: 'income' });
    const there = await tx(300, { accountId: cash });
    const before = await countRows(h.driver, 'audit_log');
    const m = await move([a, b, there], { op: 'account', accountId: cash });
    expect(m.value).toMatchObject({ matched: 3, changed: 2, unchanged: 1, totalMinor: 300 });
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    expect(await get(a)).toMatchObject({ status: 'voided', voidReason: 'Pasó a «Caja»' });
    expect([await balance(bank), await balance(cash)]).toEqual([0, -200]);
    const moved = (await c.queries.listTransactions(ws, { filter: { accountIds: [cash], status: 'active' } })).items;
    expect(moved.find((r) => r.amountMinor === 100)).toMatchObject({ description: 'Pago 100', date: '2026-06-10', values: values('Comida') });
    const back = await c.bulk.revert(m.auditActionId!);
    expect(back.value).toMatchObject({ matched: 2, changed: 2 });
    expect([await balance(bank), await balance(cash)]).toEqual([100, -300]);
    await ok();
  });

  it('el abono de una deuda la sigue pagando desde la otra cuenta', async () => {
    const debt = (await c.debts.create({ workspaceId: ws, side: 'owe', name: 'Ana', initial: { amountMinor: 500, date: '2026-06-01' } })).value.id;
    const pay = await tx(100);
    await c.debts.addPayment(debt, { transactionId: pay });
    const m = await move([pay], { op: 'account', accountId: cash });
    expect((await c.debts.get(debt)).balanceMinor).toBe(400);
    await c.bulk.revert(m.auditActionId!);
    expect((await c.debts.get(debt)).balanceMinor).toBe(400);
    await ok();
  });

  it('se quedan la compra dividida, la transferencia, el saldo inicial y lo conciliado', async () => {
    const parts = await bought();
    const { out } = (await c.transactions.createTransfer({ fromAccountId: bank, toAccountId: cash, amountMinor: 50, date: '2026-06-10', description: 'A caja' })).value;
    const opening = (await c.transactions.setOpening(bank, { amountMinor: 1_000, direction: 'in', date: '2026-01-01' })).value.id;
    const done = await tx(100);
    await reconcile(done);
    const m = await move([parts[0]!, out.id, opening, done], { op: 'account', accountId: cash });
    expect(skips(m.value)).toEqual({ split: [parts[0]], transfer: [out.id], not_applicable: [opening], reconciled: [done] });
    expect(m.auditActionId).toBeNull();
    expect(await codeOf(move([done], { op: 'account', accountId: 'nadie' }))).toBe('not_found');
  });
});

describe('impuestos', () => {
  let tax: Record<string, Id>;
  beforeEach(async () => {
    tax = Object.fromEntries((await c.taxes.enable(ws)).value.flatMap((x) => (x.key === null ? [] : [[x.key, x.id]])));
  });
  const vat = () => Object.entries(tax).find(([key]) => /^itbis/.test(key))![1];
  const taxesOf = async (id: Id) => (await get(id)).taxes.map((x) => [x.taxId, x.amountMinor]);

  it('pone los mismos con su tasa, respeta los escritos a mano y lo devuelve de una vez', async () => {
    const [a, b] = [await tx(11_800), await tx(23_600)];
    const byHand = (await c.transactions.create({ accountId: bank, kind: 'expense', date: '2026-06-10', description: 'Recibo', amountMinor: 11_800, taxes: [{ taxId: vat(), amountMinor: 900 }] })).value.id;
    const { out } = (await c.transactions.createTransfer({ fromAccountId: bank, toAccountId: cash, amountMinor: 50, date: '2026-06-10', description: 'A caja' })).value;
    const m = await move([a, b, byHand, out.id], { op: 'taxes', taxIds: [vat()] });
    expect(m.value).toMatchObject({ matched: 4, changed: 2, unchanged: 1, outMinor: 35_400 });
    expect(skips(m.value)).toEqual({ not_applicable: [out.id] });
    expect([await taxesOf(a), await taxesOf(b), await taxesOf(byHand)]).toEqual([[[vat(), 1_800]], [[vat(), 3_600]], [[vat(), 900]]]);
    expect((await c.audit.list(ws, { limit: 1 })).items[0]).toMatchObject({ message: 'audit.bulk.taxes', params: { op: 'taxes', count: 2 } });
    await c.transactions.update(b, { amountMinor: 11_800 });
    const back = await c.bulk.revert(m.auditActionId!);
    expect(back.value).toMatchObject({ changed: 1 });
    expect(skips(back.value)).toEqual({ changed_later: [b] });
    expect(await taxesOf(a)).toEqual([]);
    await ok();
  });

  it('sin ninguno, los quita, y al deshacer vuelven con sus montos', async () => {
    const id = (await c.transactions.create({ accountId: bank, kind: 'expense', date: '2026-06-10', description: 'Recibo', amountMinor: 11_800, taxes: [{ taxId: vat(), amountMinor: 900 }] })).value.id;
    const dry = await move([id], { op: 'taxes', taxIds: [] }, true);
    expect([dry.value.changed, dry.auditActionId, (await taxesOf(id)).length]).toEqual([1, null, 1]);
    const m = await move([id], { op: 'taxes', taxIds: [] });
    expect(await taxesOf(id)).toEqual([]);
    await c.bulk.revert(m.auditActionId!);
    expect(await taxesOf(id)).toEqual([[vat(), 900]]);
    await ok();
  });

  it('lo anulado y lo cerrado se quedan; un impuesto de otro espacio no existe', async () => {
    const [may, gone, free] = [await tx(100, { date: '2026-05-10' }), await tx(200), await tx(11_800)];
    await c.transactions.void(gone);
    await c.closings.close(ws, { throughDate: '2026-05-31' });
    expect(skips((await move([may, gone, free], { op: 'taxes', taxIds: [vat()] })).value)).toEqual({ voided: [gone], period_closed: [may] });
    expect(await codeOf(move([free], { op: 'taxes', taxIds: ['otro'] }))).toBe('not_found');
  });
});

describe('categoría y compras divididas', () => {
  it('no pone la misma categoría a todas las partes; a una sola, sí', async () => {
    const parts = await bought();
    const set = (ids: Id[]) => c.bulk.reclassify({ workspaceId: ws, select: { ids }, set: { [category]: { type: 'list', optionId: o['Hogar']! } } });
    expect((await set(parts)).value).toMatchObject({ matched: 1, changed: 0, skipped: [{ reason: 'split', totalMinor: 900 }] });
    expect((await set([parts[0]!])).value).toMatchObject({ matched: 1, changed: 1, totalMinor: 600 });
  });
});
