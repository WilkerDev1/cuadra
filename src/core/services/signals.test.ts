// Señales sobre un libro de verdad: cada regla salta con lo suyo y calla con lo cotidiano.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { signalAmount } from '../signals';
import type { Account, Field, FieldValues, Signal, Transaction, Workspace } from '../types';

let t: TestCuadra;
let ws: Workspace;
let caja: Account;
let cat: Field;
let ref: Field;

beforeEach(async () => {
  t = await createTestCuadra({ today: '2026-01-10' });
  ws = (await t.cuadra.workspaces.create({ name: 'Colmado' })).value;
  caja = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Caja', opening: { amountMinor: 100_000, direction: 'in', date: '2026-01-01' } })).value;
  cat = (await t.cuadra.fields.create({ workspaceId: ws.id, label: 'Categoría', type: 'list', role: 'category', options: [{ label: 'Luz' }, { label: 'Ventas' }] })).value;
  ref = (await t.cuadra.fields.create({ workspaceId: ws.id, label: 'Factura', type: 'text', role: 'reference' })).value;
  t.clock.setToday('2026-06-15');
});
afterEach(async () => {
  await t.driver.close();
});

const add = async (amountMinor: number, date: string, more: { kind?: 'income' | 'expense'; description?: string; values?: FieldValues } = {}): Promise<Transaction> =>
  (await t.cuadra.transactions.create({ accountId: caja.id, kind: more.kind ?? 'income', amountMinor, date, description: more.description ?? `Venta ${amountMinor} ${date}`, values: more.values ?? {} })).value;
const list = (opts: Parameters<typeof t.cuadra.signals.list>[1] = {}) => t.cuadra.signals.list(ws.id, opts);
const brief = (s: Signal) => [s.rule, s.weight, s.transactionId ?? s.cashCountId];

describe('reglas', () => {
  it('backdated: anotado mucho después de su fecha', async () => {
    await add(100, '2026-05-10'); // el mes pasado: normal
    const old = await add(101, '2026-04-30');
    const older = await add(102, '2026-03-01');
    const s = await list();
    expect(s.map(brief)).toEqual([['backdated', 'high', older.id], ['backdated', 'normal', old.id]]);
    expect(s[1]!.facts).toMatchObject({ seq: old.seq, on: '2026-06-15', days: 46, amountMinor: 101, description: old.description });
  });

  it('backdated: pasar lo de antes al estrenar la cuenta no se señala', async () => {
    await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Banco' }).then((m) =>
      t.cuadra.transactions.create({ accountId: m.value.id, kind: 'income', amountMinor: 5, date: '2025-01-01', description: 'Historia' }));
    expect(await list()).toEqual([]);
  });

  it('lowered: rebajar un monto días después; arreglarlo el mismo día, no', async () => {
    const a = await add(1_000, '2026-06-15');
    const b = await add(2_000, '2026-06-15');
    const c = await add(3_000, '2026-06-15', { kind: 'expense' });
    await t.cuadra.transactions.update(a.id, { amountMinor: 500 });
    t.clock.setToday('2026-06-18');
    await t.cuadra.transactions.update(b.id, { amountMinor: 1_500 });
    await t.cuadra.transactions.update(b.id, { amountMinor: 1_200 });
    await t.cuadra.transactions.update(c.id, { amountMinor: 2_900 }); // un 3 %: redondeo
    const s = await list();
    expect(s.map(brief)).toEqual([['lowered', 'high', b.id]]);
    expect(s[0]!.facts).toMatchObject({ originalMinor: 2_000, amountMinor: 1_200, on: '2026-06-18', days: 3 });
    await t.cuadra.transactions.update(b.id, { amountMinor: 2_000 });
    expect(await list()).toEqual([]);
  });

  it('late_void: anular a la semana; un lote entero es una señal', async () => {
    const a = await add(1_000, '2026-06-15');
    const b = await add(2_000, '2026-06-15');
    const batch = await t.cuadra.batches.capture({ workspaceId: ws.id, accountId: caja.id, kind: 'expense', date: '2026-06-15', controlTotalMinor: null, rows: [{ amount: 5, description: 'a' }, { amount: 6, description: 'b' }, { amount: 7, description: 'c' }] });
    if (batch.status !== 'saved') throw new Error(batch.status);
    t.clock.setToday('2026-06-20');
    await t.cuadra.transactions.void(b.id);
    t.clock.setToday('2026-06-22');
    await t.cuadra.transactions.void(a.id, 'no era');
    await t.cuadra.batches.void(batch.batchId, 'x');
    const s = await list();
    expect(s.map((x) => [x.rule, x.weight, x.facts['batchCount'] ?? 1])).toEqual([['late_void', 'high', 1], ['late_void', 'normal', 3]]);
    expect(s[0]).toMatchObject({ transactionId: a.id, facts: { days: 7, on: '2026-06-22', reason: 'no era' } });
  });

  it('changed_after_count: tocar lo que ya se había contado', async () => {
    const a = await add(1_000, '2026-06-14');
    const b = await add(2_000, '2026-06-14');
    t.clock.advance(60_000);
    await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 103_000 });
    expect(await list()).toEqual([]);
    t.clock.advance(3_600_000);
    await add(50, '2026-06-15'); // la siguiente venta del día
    await add(60, '2026-06-13'); // el recibo que faltaba
    await t.cuadra.transactions.update(a.id, { description: 'Otra' }); // no cambia el saldo
    await t.cuadra.transactions.update(b.id, { amountMinor: 1_950 });
    const late = await add(70, '2026-06-01');
    const s = await list();
    expect(s.map(brief)).toEqual([['changed_after_count', 'high', b.id], ['changed_after_count', 'normal', late.id]]);
    expect(s.map((x) => [x.facts['change'], x.facts['countDate']])).toEqual([['edit', '2026-06-15'], ['add', '2026-06-15']]);
    await t.cuadra.transactions.void(a.id);
    expect((await list()).map((x) => x.transactionId)).toContain(a.id);
  });

  it('unusual_amount: solo dentro de su categoría y sentido', async () => {
    const values = { [cat.id]: { type: 'list' as const, optionId: cat.options[0]!.id } };
    for (let i = 0; i < 14; i++) await add(1_000 + i * 10, `2026-06-${String(i + 1).padStart(2, '0')}`, { kind: 'expense', values, description: `Recibo ${i}` });
    const big = await add(11_000, '2026-06-15', { kind: 'expense', values });
    await add(11_000, '2026-06-15', { kind: 'income', values }); // una sola entrada: sin costumbre
    const s = await list();
    expect(s.map(brief)).toEqual([['unusual_amount', 'high', big.id]]);
    expect(s[0]!.facts).toMatchObject({ category: 'Luz', usualMinor: 1_070, times: 10.3, samples: 15 });
  });

  it('duplicate: dice de cuál, y calla con facturas distintas', async () => {
    const invoice = (value: string) => ({ [ref.id]: { type: 'text' as const, value } });
    const a = await add(1_234, '2026-06-10', { description: 'Pago a Suplidor' });
    const b = await add(1_234, '2026-06-11', { description: 'pago a  suplidor' });
    await add(900, '2026-06-10', { description: 'Compra', values: invoice('F-1') });
    await add(900, '2026-06-10', { description: 'Compra', values: invoice('F-2') });
    const s = await list();
    expect(s.map(brief)).toEqual([['duplicate', 'normal', b.id]]);
    expect(s[0]!.facts).toMatchObject({ otherId: a.id, otherSeq: a.seq, otherDate: '2026-06-10', days: 1 });
  });

  it('count_difference: faltante alto, sobrante normal, calderilla no', async () => {
    const count = async (countedMinor: number) => (await t.cuadra.cash.count({ accountId: caja.id, countedMinor })).value;
    await count(99_600);
    const over = await count(101_000);
    const short = await count(90_000);
    const s = await list();
    expect(s.map(brief)).toEqual([['count_difference', 'high', short.id], ['count_difference', 'normal', over.id]]);
    expect(s[0]!.facts).toMatchObject({ account: 'Caja', expectedMinor: 100_000, countedMinor: 90_000, differenceMinor: -10_000, adjusted: 0 });
  });

  it('count_difference: un ajuste anulado ya no arregla la diferencia', async () => {
    const { value } = await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 90_000, adjustment: {} });
    const adjusted = async () => (await list()).filter((s) => s.rule === 'count_difference').map((s) => s.facts['adjusted']);
    expect(await adjusted()).toEqual([1]);
    await t.cuadra.transactions.void(value.adjustmentTransactionId!);
    expect(await adjusted()).toEqual([0]);
  });
});

describe('revisión y filtro', () => {
  it('revisar la quita de la lista; si cambian los valores vuelve a salir', async () => {
    const tx = await add(2_000, '2026-06-15');
    t.clock.setToday('2026-06-18');
    await t.cuadra.transactions.update(tx.id, { amountMinor: 1_200 });
    const [signal] = await list();
    const m = await t.cuadra.signals.review(signal!.key, ' descuento acordado ');
    expect(m.value.reviewed).toEqual({ at: t.clock.now().toISOString(), note: 'descuento acordado' });
    expect(await list()).toEqual([]);
    expect(await list({ includeReviewed: true })).toEqual([m.value]);
    expect((await t.cuadra.signals.review(signal!.key, 'descuento acordado')).auditActionId).toBeNull();
    const [entry] = (await t.cuadra.audit.list(ws.id, { actions: ['review'] })).items;
    expect(entry).toMatchObject({ entityType: 'signal', entityId: tx.id, message: 'audit.signal.review_note', params: { note: 'descuento acordado', rule: 'lowered' } });

    await t.cuadra.transactions.update(tx.id, { amountMinor: 1_100 });
    expect((await list()).map((s) => s.key)).toEqual([signal!.key.replace(/1200$/, '1100')]);
    await expect(t.cuadra.signals.review(signal!.key)).rejects.toMatchObject({ code: 'not_found' });
    await t.cuadra.transactions.update(tx.id, { amountMinor: 1_200 });
    expect(await list()).toEqual([]);
    await t.cuadra.signals.unreview(signal!.key);
    expect(await list()).toHaveLength(1);
    expect((await t.cuadra.signals.unreview(signal!.key)).auditActionId).toBeNull();
    for (const key of ['nada', 'lowered:nada:1', '']) await expect(t.cuadra.signals.review(key), key).rejects.toMatchObject({ code: 'not_found' });
    expect((await t.cuadra.integrity.verify(ws.id)).ok).toBe(true);
  });

  it('por fecha del movimiento o del día en que pasó', async () => {
    const tx = await add(100, '2026-03-01');
    const ids = async (from?: string, to?: string) => (await list({ ...(from ? { from } : {}), ...(to ? { to } : {}) })).map((s) => s.transactionId);
    expect(await ids('2026-03-01', '2026-03-31')).toEqual([tx.id]);
    expect(await ids('2026-06-01')).toEqual([tx.id]);
    expect(await ids('2026-04-01', '2026-05-31')).toEqual([]);
    await expect(t.cuadra.signals.list('nada')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('por debajo del monto elegido no se avisa; rebajar cuenta por lo que era', async () => {
    const tx = await add(2_000, '2026-06-15');
    await add(1_999, '2026-03-01');
    t.clock.setToday('2026-06-18');
    await t.cuadra.transactions.update(tx.id, { amountMinor: 100 });
    expect(await list()).toHaveLength(2);
    await t.cuadra.settings.setWs(ws.id, 'signals.minMinor', 2_000);
    expect((await list()).map((s) => s.rule)).toEqual(['lowered']);
    await t.cuadra.settings.setWs(ws.id, 'signals.minMinor', 2_001);
    expect(await list()).toEqual([]);
    expect(await list({ includeReviewed: true })).toEqual([]);
  });

  it('un lote se compara por todo lo suyo: ni su primer movimiento ni que sean muchos pequeños lo esconden', async () => {
    const batch = await t.cuadra.batches.capture({ workspaceId: ws.id, accountId: caja.id, kind: 'expense', date: '2026-06-15', controlTotalMinor: null, rows: [{ amount: 50, description: 'a' }, { amount: 5_000, description: 'b' }, { amount: 60, description: 'c' }] });
    if (batch.status !== 'saved') throw new Error(batch.status);
    t.clock.setToday('2026-06-25');
    await t.cuadra.batches.void(batch.batchId, 'x');
    const [whole] = await list();
    const total = signalAmount(whole!);
    expect(whole).toMatchObject({ rule: 'late_void', facts: { batchCount: 3, batchMinor: total } });
    expect(total).toBeGreaterThan(Number(whole!.facts['amountMinor']));
    await t.cuadra.settings.setWs(ws.id, 'signals.minMinor', total);
    // La misma clave con cualquier monto: lo revisado sigue revisado.
    expect((await list()).map((s) => s.key)).toEqual([whole!.key]);
    await t.cuadra.settings.setWs(ws.id, 'signals.minMinor', total + 1);
    expect(await list()).toEqual([]);
  });

  it('la revisión viaja al importar el espacio', async () => {
    await add(100, '2026-03-01');
    await t.cuadra.signals.review((await list())[0]!.key, 'visto');
    const { blob } = await t.cuadra.backup.export({ scope: 'workspace', workspaceId: ws.id });
    const copy = (await t.cuadra.backup.importWorkspace(blob, ws.id)).value;
    const [signal] = await t.cuadra.signals.list(copy.id, { includeReviewed: true });
    expect(signal).toMatchObject({ rule: 'backdated', reviewed: { note: 'visto' } });
  });
});
