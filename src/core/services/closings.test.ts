// Cierres de periodo y comprobación previa en todos los servicios que escriben. Que el error traiga
// details.throughDate prueba que lo dio el servicio: el trigger de debajo solo sabe dar el código.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Account, Field, Transaction, Workspace } from '../types';
import { insertAccountTx } from './accounts';
import { insertSql, recordValues } from '../sql/rows';

let t: TestCuadra;
let ws: Workspace;
let caja: Account;
let banco: Account;
let cat: Field;

beforeEach(async () => {
  t = await createTestCuadra(); // hoy: 2026-06-15
  ws = (await t.cuadra.workspaces.create({ name: 'Colmado' })).value;
  caja = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Caja', type: 'cash', opening: { amountMinor: 1_000, direction: 'in', date: '2026-01-01' } })).value;
  banco = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Banco', type: 'bank' })).value;
  cat = (await t.cuadra.fields.create({ workspaceId: ws.id, label: 'Categoría', type: 'list', role: 'category', options: [{ label: 'Luz' }, { label: 'Electricidad' }] })).value;
});
afterEach(async () => {
  await t.driver.close();
});

const sale = async (amountMinor: number, date: string, accountId = caja.id): Promise<Transaction> =>
  (await t.cuadra.transactions.create({ accountId, kind: 'income', amountMinor, date, description: 'Venta', values: { [cat.id]: { type: 'list', optionId: cat.options[0]!.id } } })).value;
const close = async (throughDate: string, note?: string) => (await t.cuadra.closings.close(ws.id, { throughDate, ...(note === undefined ? {} : { note }) })).value;

describe('proponer y previsualizar', () => {
  it('propone el fin del mes anterior solo si queda algo por cerrar', async () => {
    expect(await t.cuadra.closings.suggest(ws.id)).toEqual({ throughDate: '2026-05-31', minDate: null, maxDate: '2026-06-15' });
    await close('2026-05-31');
    expect(await t.cuadra.closings.suggest(ws.id)).toEqual({ throughDate: null, minDate: '2026-06-01', maxDate: '2026-06-15' });
    t.clock.setToday('2026-08-03');
    expect((await t.cuadra.closings.suggest(ws.id)).throughDate).toBeNull(); // nada anotado desde entonces
    await sale(5, '2026-07-02');
    expect((await t.cuadra.closings.suggest(ws.id)).throughDate).toBe('2026-07-31');
  });

  it('saldos a esa fecha y totales desde el cierre anterior', async () => {
    await sale(500, '2026-04-10');
    await close('2026-04-30');
    await sale(70, '2026-05-10');
    await sale(9, '2026-06-02');
    await t.cuadra.transactions.createTransfer({ fromAccountId: caja.id, toAccountId: banco.id, amountMinor: 200, date: '2026-05-20', description: 'Depósito' });
    const p = await t.cuadra.closings.preview(ws.id, '2026-05-31');
    expect(p).toMatchObject({ fromDate: '2026-05-01', throughDate: '2026-05-31', totals: { inMinor: 70, outMinor: 0, netMinor: 70, transfersInMinor: 200, transfersOutMinor: 200, openingsMinor: 0, count: 3, voidedCount: 0 } });
    expect(p.accounts.map((a) => [a.name, a.balanceMinor])).toEqual([['Caja', 1_370], ['Banco', 200]]);
  });

  it('avisa de cajas sin arqueo, señales y fijos sin registrar', async () => {
    await sale(70, '2026-05-10');
    await sale(70, '2026-05-10'); // posible duplicado
    const at = t.clock.now().toISOString();
    const schedule = (id: string, patch: Record<string, string | number | null>) =>
      t.driver.run(insertSql('schedules'), recordValues('schedules', {
        id, workspace_id: ws.id, kind: 'expense', account_id: banco.id, to_account_id: null, amount_minor: 100, amount_is_estimate: 0,
        description: id, notes: '', debt_id: null, freq: 'month', every: 1, days: '[5]', weekend: 'keep', start_date: '2026-01-05',
        end_date: null, max_times: null, mode: 'confirm', paused_at: null, ended_at: null, created_at: at, updated_at: at, ...patch,
      }));
    await schedule('luz', {});
    await schedule('alquiler', {});
    await schedule('pausado', { paused_at: at });
    await schedule('anual', { freq: 'year', days: null });
    await schedule('terminado', { end_date: '2026-03-01' });
    const occurrence = (id: string, due: string, status: string) =>
      t.driver.run('INSERT INTO schedule_occurrences (schedule_id, due_date, status, transaction_id, resolved_at) VALUES (?, ?, ?, NULL, ?)', [id, due, status, at]);
    await occurrence('luz', '2026-05-05', 'pending');
    await occurrence('alquiler', '2026-05-05', 'skipped');
    await close('2026-04-30');
    const { attention } = await t.cuadra.closings.preview(ws.id, '2026-05-31');
    expect(attention.map((i) => [i.kind, i.ref, i.facts['rule'] ?? i.facts['name'] ?? i.facts['description']])).toEqual([
      ['schedule_due', { type: 'schedule', id: 'luz', dueDate: '2026-05-05' }, 'luz'],
      ['cash_uncounted', { type: 'account', id: caja.id }, 'Caja'],
      ['signal', { type: 'signal', id: expect.stringMatching(/^duplicate:/) }, 'duplicate'],
    ]);

    await schedule('nuevo', {}); // nadie ha generado sus fechas: la agenda las sabe igual
    await t.cuadra.cash.count({ accountId: caja.id, countedMinor: 1_140 });
    await t.cuadra.signals.review((attention.at(-1)!.ref as { id: string }).id);
    const again = (await t.cuadra.closings.preview(ws.id, '2026-05-31')).attention;
    expect(again.map((i) => i.ref)).toEqual([{ type: 'schedule', id: 'luz', dueDate: '2026-05-05' }, { type: 'schedule', id: 'nuevo', dueDate: '2026-05-05' }]);
  });
});

describe('el año mes a mes', () => {
  it('dice cuál está cerrado, cuál toca y cuánto había en cada uno', async () => {
    await sale(500, '2026-03-10');
    const march = await close('2026-03-31');
    await sale(70, '2026-04-10');
    await sale(9, '2026-06-02');
    const y = await t.cuadra.closings.year(ws.id);
    expect([y.year, y.firstYear, y.lastYear, y.months.length]).toEqual([2026, 2026, 2026, 12]);
    expect(y.months.slice(0, 7).map((m) => [m.state, m.balanceMinor, m.count])).toEqual([
      ['closed', 1_000, 1], ['closed', 1_000, 0], ['closed', 1_500, 1], ['open', 1_570, 1], ['due', 1_570, 0], ['running', 1_579, 1], ['blank', null, 0],
    ]);
    expect(y.months.map((m) => m.closingId).filter((id) => id !== null)).toEqual([march.id, march.id, march.id]);
  });

  it('en enero enseña el año que toca cerrar, y cada año parte de lo que había', async () => {
    await sale(500, '2026-12-10');
    t.clock.setToday('2027-01-03');
    const y = await t.cuadra.closings.year(ws.id);
    expect([y.year, y.firstYear, y.lastYear, y.months[11]!.state]).toEqual([2026, 2026, 2027, 'due']);
    expect((await t.cuadra.closings.year(ws.id, 2027)).months[0]).toMatchObject({ state: 'running', balanceMinor: 1_500, count: 0 });
  });

  it('un libro sin nada anotado sale en blanco; lo que guarda un san no es dinero del libro', async () => {
    const empty = (await t.cuadra.workspaces.create({ name: 'Nuevo' })).value;
    expect((await t.cuadra.closings.year(empty.id)).months.every((m) => m.state === 'blank' && m.balanceMinor === null)).toBe(true);
    const san = await t.driver.transaction((tx) => insertAccountTx({ tx, clock: t.clock, ids: t.ids }, { workspaceId: ws.id, name: 'San', type: 'other', color: null, icon: null, heldFor: 'san' }));
    await sale(300, '2026-02-01', san.id);
    expect((await t.cuadra.closings.year(ws.id)).months[1]).toMatchObject({ balanceMinor: 1_000, count: 0 });
  });

  it('de lo que había a lo que queda, y si las dos cuentas dan lo mismo', async () => {
    await sale(500, '2026-04-10');
    expect((await close('2026-04-30')).run).toEqual({ beforeMinor: 0, otherMinor: 1_000, balanceMinor: 1_500, squares: true });
    await sale(70, '2026-05-10');
    expect((await t.cuadra.closings.preview(ws.id, '2026-05-31')).run).toEqual({ beforeMinor: 1_500, otherMinor: 0, balanceMinor: 1_570, squares: true });
    const may = await close('2026-05-31');
    expect((await t.cuadra.closings.get(may.id)).run).toEqual({ beforeMinor: 1_500, otherMinor: 0, balanceMinor: 1_570, squares: true });
    await expect(t.cuadra.closings.get('nada')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('cerrar y reabrir', () => {
  it('guarda saldos, totales y un código que se puede comprobar', async () => {
    await sale(500, '2026-05-10');
    const preview = await t.cuadra.closings.preview(ws.id, '2026-05-31');
    const closing = await close('2026-05-31', ' Mayo revisado ');
    expect(closing).toMatchObject({ fromDate: null, throughDate: '2026-05-31', note: 'Mayo revisado', accounts: preview.accounts, totals: preview.totals, reopenedAt: null, reopenReason: null });
    expect(closing.code).toMatch(/^[0-9A-Z]{12}$/);
    expect(await t.cuadra.closings.current(ws.id)).toEqual(closing);
    expect(await t.cuadra.integrity.verifyCode(closing.code!)).toMatchObject({ status: 'match', kind: 'closing', title: 'Cierre al 31 may 2026', printedBalanceMinor: 1_500, currentBalanceMinor: 1_500 });
    const [entry] = (await t.cuadra.audit.list(ws.id, { actions: ['close'] })).items;
    expect(entry).toMatchObject({ entityType: 'closing', entityId: closing.id, message: 'audit.closing.close', params: { throughDate: '2026-05-31', code: closing.code } });
  });

  it('fecha futura, repetida o anterior al último cierre → closing_date_invalid con los límites', async () => {
    await expect(close('2026-06-16')).rejects.toMatchObject({ code: 'closing_date_invalid', details: { minDate: null, maxDate: '2026-06-15' } });
    await expect(close('mayo')).rejects.toMatchObject({ code: 'closing_date_invalid' });
    await close('2026-04-30');
    for (const d of ['2026-04-30', '2026-04-01']) {
      await expect(close(d), d).rejects.toMatchObject({ code: 'closing_date_invalid', details: { minDate: '2026-05-01', maxDate: '2026-06-15' } });
      await expect(t.cuadra.closings.preview(ws.id, d), d).rejects.toMatchObject({ code: 'closing_date_invalid' });
    }
    await close('2026-06-15'); // hoy sí
  });

  it('solo se reabre el último activo, con motivo y una vez', async () => {
    const a = await close('2026-04-30');
    const b = await close('2026-05-31');
    await expect(t.cuadra.closings.reopen(b.id, '  ')).rejects.toMatchObject({ code: 'reason_required' });
    await expect(t.cuadra.closings.reopen(a.id, 'falta un recibo')).rejects.toMatchObject({ code: 'closing_not_latest', details: { throughDate: '2026-05-31' } });
    await expect(t.cuadra.closings.reopen('nada', 'x')).rejects.toMatchObject({ code: 'not_found' });
    const reopened = (await t.cuadra.closings.reopen(b.id, ' falta un recibo ')).value;
    expect(reopened).toMatchObject({ id: b.id, reopenReason: 'falta un recibo', code: b.code });
    expect(reopened.reopenedAt).not.toBeNull();
    await expect(t.cuadra.closings.reopen(b.id, 'otra vez')).rejects.toMatchObject({ code: 'closing_already_reopened' });
    expect((await t.cuadra.closings.current(ws.id))?.id).toBe(a.id);
    await sale(5, '2026-05-02');
    const again = await close('2026-05-31');
    expect(again.code).not.toBe(b.code);
    expect((await t.cuadra.closings.list(ws.id)).map((c) => c.id)).toEqual([again.id, b.id, a.id]);
    expect(await t.cuadra.integrity.verifyCode(b.code!)).toMatchObject({ status: 'changed', historyIntact: true });
    expect((await t.cuadra.integrity.verify(ws.id)).ok).toBe(true);
  });

  it('un espacio archivado ni se cierra ni se reabre', async () => {
    const a = await close('2026-04-30');
    await t.cuadra.workspaces.archive(ws.id);
    await expect(close('2026-05-31')).rejects.toMatchObject({ code: 'workspace_archived' });
    await expect(t.cuadra.closings.reopen(a.id, 'x')).rejects.toMatchObject({ code: 'workspace_archived' });
  });
});

describe('con el periodo cerrado', () => {
  const closed = { code: 'period_closed', details: { throughDate: '2026-05-31' } };

  it('no se crea, edita, anula, restaura ni se mueve nada dentro, y todo sigue igual', async () => {
    const c = t.cuadra;
    const may = await sale(500, '2026-05-10');
    const gone = await sale(60, '2026-05-11');
    await c.transactions.void(gone.id);
    const june = await sale(70, '2026-06-01');
    await close('2026-05-31');
    const before = (await c.integrity.verify(ws.id)).head;
    const attempts: Record<string, () => Promise<unknown>> = {
      crear: () => sale(5, '2026-05-31'),
      transferir: () => c.transactions.createTransfer({ fromAccountId: caja.id, toAccountId: banco.id, amountMinor: 5, date: '2026-05-31', description: 'x' }),
      editar: () => c.transactions.update(may.id, { notes: 'x' }),
      'sacar del periodo': () => c.transactions.update(may.id, { date: '2026-06-02' }),
      'meter en el periodo': () => c.transactions.update(june.id, { date: '2026-05-31' }),
      anular: () => c.transactions.void(may.id),
      restaurar: () => c.transactions.restore(gone.id),
      'editar el saldo inicial': () => c.transactions.setOpening(caja.id, { amountMinor: 2_000, direction: 'in', date: '2026-01-01' }),
      'poner un saldo inicial': () => c.transactions.setOpening(banco.id, { amountMinor: 2_000, direction: 'in', date: '2026-05-31' }),
      'cuenta con saldo inicial': () => c.accounts.create({ workspaceId: ws.id, name: 'Nueva', opening: { amountMinor: 1, direction: 'in', date: '2026-05-31' } }),
      'lote de borradores': () => c.transactions.createMany({
        workspaceId: ws.id, batch: { source: 'capture', accountId: caja.id, label: 'x' }, audit: { action: 'batch_create', message: 'audit.batch.capture' },
        drafts: [{ accountId: caja.id, kind: 'income', amountMinor: 1, date: '2026-06-01', description: 'a' }, { accountId: caja.id, kind: 'income', amountMinor: 1, date: '2026-05-01', description: 'b' }],
      }),
    };
    for (const [name, attempt] of Object.entries(attempts)) await expect(attempt(), name).rejects.toMatchObject(closed);
    expect((await c.integrity.verify(ws.id)).head).toEqual(before);
    // Guardar sin cambios no es un error, y fuera del periodo todo sigue.
    await c.transactions.update(may.id, { amountMinor: 500 });
    await c.transactions.update(june.id, { amountMinor: 71 });
  });

  it('lotes: la captura señala sus filas; anular y restaurar, el lote entero', async () => {
    const rows = [{ amount: 5, description: 'a' }, { amount: 6, description: 'b' }];
    const capture = (date: string, more: Array<{ amount: number; description: string; date?: string }> = []) =>
      t.cuadra.batches.capture({ workspaceId: ws.id, accountId: caja.id, kind: 'income', date, controlTotalMinor: null, rows: [...rows, ...more] });
    const a = await capture('2026-05-10');
    const b = await capture('2026-05-12');
    if (a.status !== 'saved' || b.status !== 'saved') throw new Error('no guardado');
    await t.cuadra.batches.void(b.batchId, 'x');
    await close('2026-05-31');
    await expect(t.cuadra.batches.void(a.batchId, 'x')).rejects.toMatchObject(closed);
    await expect(t.cuadra.batches.restore(b.batchId)).rejects.toMatchObject(closed);
    const mixed = await capture('2026-06-01', [{ amount: 7, description: 'c', date: '2026-05-31' }]);
    expect(mixed).toMatchObject({ status: 'saved', savedRowIndexes: [0, 1], rowErrors: [{ index: 2, error: 'period_closed' }] });
  });

  it('importación: cada fila del periodo cerrado se marca y no se importa', async () => {
    await close('2026-05-31');
    const imp = t.cuadra.importCsv;
    const raw = imp.fromRows([['Fecha', 'Descripción', 'Monto'], ['31/05/2026', 'dentro', 100], ['01/06/2026', 'fuera', 200]]);
    const mapping = { date: { column: 0, format: 'dd/MM/yyyy' as const }, amount: { mode: 'signed' as const, column: 2 }, amountLocale: 'es-DO' as const, description: { column: 1 }, fields: {}, createMissingOptions: true };
    const preview = await imp.preview(ws.id, caja.id, raw, mapping);
    expect(preview.rows.map((r) => [r.status, r.issues])).toEqual([['error', expect.arrayContaining(['period_closed'])], ['ok', expect.not.arrayContaining(['period_closed'])]]);
    const { imported } = (await imp.commit(ws.id, caja.id, preview, { include: [0, 1], fileName: 'libro.csv', mapping })).value;
    expect(imported).toBe(1);
  });

  it('otro espacio no se ve afectado', async () => {
    await close('2026-05-31');
    const other = (await t.cuadra.workspaces.create({ name: 'Otro' })).value;
    const acc = (await t.cuadra.accounts.create({ workspaceId: other.id, name: 'Caja' })).value;
    await sale(5, '2026-05-01', acc.id).catch((e: unknown) => expect(e).toMatchObject({ code: 'not_found' })); // la categoría es de otro
    await t.cuadra.transactions.create({ accountId: acc.id, kind: 'income', amountMinor: 1, date: '2026-05-01', description: 'x' });
  });
});
