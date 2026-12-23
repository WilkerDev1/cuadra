// Asientos de ajuste y lo que verifica el libro sobre ellos.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tamper } from '../../test/tamper';
import type { AdjustmentInput } from '../books/types';
import type { Id, IntegrityProblem } from '../types';
import { booksKit, income, netByKey, type BooksKit } from '../../test/booksKit';
import { codeOf } from './movements.testkit';

let k: BooksKit;
let by: Map<string, Id>;
beforeEach(async () => {
  k = await booksKit();
  by = new Map((await k.cuadra.books.catalog(k.ws)).accounts.map((a) => [a.systemKey ?? a.name, a.id]));
});
afterEach(() => k.driver.close());

const depreciation = (over: Partial<AdjustmentInput> = {}): AdjustmentInput => ({
  workspaceId: k.ws, date: '2026-05-31', memo: 'Depreciación de mayo',
  lines: [{ ledgerAccountId: by.get('depreciation')!, debitMinor: 150 }, { ledgerAccountId: by.get('accumulated_depreciation')!, creditMinor: 150, note: 'Nevera' }], ...over,
});

describe('asientos', () => {
  it('se numeran seguidos, cuentan en los libros y no tocan los saldos', async () => {
    const { books, queries, audit } = k.cuadra;
    const a = (await books.adjust(depreciation())).value;
    const b = (await books.adjust(depreciation({ date: '2026-06-01', memo: 'Otro' }))).value;
    expect([a.number, b.number]).toEqual([1, 2]);
    expect(a.lines).toEqual([
      expect.objectContaining({ name: 'Depreciación', debitMinor: 150, creditMinor: 0 }), expect.objectContaining({ name: 'Depreciación acumulada', debitMinor: 0, creditMinor: 150, note: 'Nevera' }),
    ]);
    expect(await netByKey(k)).toEqual({ depreciation: 300, accumulated_depreciation: -300 });
    expect((await queries.balances(k.ws)).totalMinor).toBe(0);
    const [entry] = (await books.journal(k.ws)).entries;
    expect(entry).toMatchObject({ kind: 'adjustment', memo: 'Depreciación de mayo', lines: [{ source: { type: 'journal', id: a.id, number: 1 } }, { note: 'Nevera' }] });
    const line = (await books.ledger(k.ws, { accountIds: [by.get('accumulated_depreciation')!] })).lines[0]!;
    expect(line).toMatchObject({ memo: 'Depreciación de mayo: Nevera', balanceMinor: 150 });
    expect((await audit.forEntity('journal_entry', a.id))[0]).toMatchObject({ action: 'journal', message: 'audit.books.entry' });
  });

  it('se niega lo que no cuadra, lo que toca dinero y lo que está incompleto', async () => {
    const { books } = k.cuadra;
    const lines = depreciation().lines;
    const bad = (over: Partial<AdjustmentInput>) => codeOf(books.adjust(depreciation(over)));
    expect(await bad({ lines: [lines[0]!, { ...lines[1]!, creditMinor: 149 }] })).toBe('journal_unbalanced');
    expect(await bad({ lines: [lines[0]!] })).toBe('journal_unbalanced');
    expect(await bad({ lines: [lines[0]!, { ledgerAccountId: by.get('Caja')!, creditMinor: 150 }] })).toBe('ledger_account_locked');
    expect(await bad({ lines: [lines[0]!, { ledgerAccountId: 'nadie', creditMinor: 150 }] })).toBe('not_found');
    expect(await bad({ lines: [{ ...lines[0]!, creditMinor: 150 }, lines[1]!] })).toBe('invalid_amount');
    expect(await bad({ lines: [{ ...lines[0]!, debitMinor: 1.5 }, lines[1]!] })).toBe('invalid_amount');
    expect(await bad({ memo: ' ' })).toBe('description_required');
    expect(await bad({ date: '2026-02-30' })).toBe('invalid_date');
    // Nada de lo rechazado dejó el catálogo a medias.
    expect((await books.catalog(k.ws)).started).toBe(false);
    const error = await books.adjust(depreciation({ lines: [lines[0]!, { ...lines[1]!, creditMinor: 149 }] })).catch((e: unknown) => e);
    expect(error).toMatchObject({ details: { differenceMinor: 1 } });
  });

  it('anular pide motivo, deja de contar y no se repite; el número no se reutiliza', async () => {
    const { books } = k.cuadra;
    const a = (await books.adjust(depreciation())).value;
    expect(await codeOf(books.voidAdjustment(a.id, '  '))).toBe('reason_required');
    expect((await books.voidAdjustment(a.id, 'Era de otra cuenta')).value).toMatchObject({ voidReason: 'Era de otra cuenta' });
    expect(await codeOf(books.voidAdjustment(a.id, 'Otra vez'))).toBe('already_voided');
    expect(await netByKey(k)).toEqual({});
    expect((await books.adjust(depreciation())).value.number).toBe(2);
    expect((await books.adjustments(k.ws)).map((x) => x.number)).toEqual([2]);
    expect((await books.adjustments(k.ws, { includeVoided: true })).map((x) => x.number)).toEqual([2, 1]);
    expect(await codeOf(books.archiveAccount(k.ws, by.get('depreciation')!))).toBe('ledger_account_in_use');
    expect((await k.cuadra.integrity.verify(k.ws)).ok).toBe(true);
  });

  it('un periodo cerrado no admite asientos ni anularlos', async () => {
    const { books, closings } = k.cuadra;
    await income(k, 10, 'ventas', { date: '2026-05-01' });
    const a = (await books.adjust(depreciation())).value;
    await closings.close(k.ws, { throughDate: '2026-05-31' });
    expect(await codeOf(books.adjust(depreciation()))).toBe('period_closed');
    expect(await codeOf(books.voidAdjustment(a.id, 'Tarde'))).toBe('period_closed');
    expect((await books.adjust(depreciation({ date: '2026-06-01' }))).value.number).toBe(2);
  });

  it('repetir el mes siguiente y revertir son borradores listos para guardar', async () => {
    const { books } = k.cuadra;
    const a = (await books.adjust(depreciation({ date: '2026-02-28' }))).value;
    const next = await books.draftFrom(a.id, 'repeat');
    expect(next).toMatchObject({ date: '2026-03-31', memo: 'Depreciación de mayo' });
    const back = await books.draftFrom(a.id, 'reverse');
    expect(back).toMatchObject({ date: '2026-03-01', memo: 'Reverso del asiento 1: Depreciación de mayo', lines: [{ creditMinor: 150 }, { debitMinor: 150 }] });
    await books.adjust(back);
    expect(await netByKey(k)).toEqual({});
    expect((await books.adjust(next)).value.number).toBe(3);
  });
});

describe('verificar el libro detecta un asiento tocado por fuera', () => {
  const problems = async (): Promise<IntegrityProblem[]> => (await k.cuadra.integrity.verify(k.ws)).problems;

  it.each([
    ['cambiar el monto', "UPDATE journal_lines SET debit_minor = 900 WHERE ord = 0"],
    ['cambiar la cuenta', "UPDATE journal_lines SET ledger_account_id = (SELECT id FROM ledger_accounts WHERE system_key = 'rent') WHERE ord = 0"],
    ['cambiar la fecha', "UPDATE journal_entries SET date = '2026-04-30'"],
    ['quitar una línea', 'DELETE FROM journal_lines WHERE ord = 1'],
    ['borrarlo entero', 'DELETE FROM journal_lines; DELETE FROM journal_entries'],
    ['anularlo sin dejar rastro', "UPDATE journal_entries SET voided_at = '2026-06-15T00:00:00.000Z', void_reason = 'x'"],
  ])('%s', async (_name, sql) => {
    const id = (await k.cuadra.books.adjust(depreciation())).value.id;
    expect(await problems()).toEqual([]);
    await tamper(k.driver, ...sql.split('; '));
    expect(await problems()).toEqual([{ code: 'journal_changed', journalEntryId: id }]);
  });

  it('meter uno por fuera y revivir uno anulado', async () => {
    const id = (await k.cuadra.books.adjust(depreciation())).value.id;
    await k.cuadra.books.voidAdjustment(id, 'Error');
    expect(await problems()).toEqual([]);
    await tamper(k.driver, 'UPDATE journal_entries SET voided_at = NULL, void_reason = NULL',
      "INSERT INTO journal_entries (id, workspace_id, number, date, memo, total_minor, created_at) SELECT 'colado', workspace_id, 2, date, memo, total_minor, created_at FROM journal_entries",
      "INSERT INTO journal_lines SELECT 'colado', ord, ledger_account_id, debit_minor, credit_minor, note FROM journal_lines");
    expect(await problems()).toEqual([{ code: 'journal_changed', journalEntryId: id }, { code: 'journal_changed', journalEntryId: 'colado' }]);
  });

  it('importar el espacio desde un respaldo no lo dispara, y los libros dicen lo mismo', async () => {
    const { books, backup, integrity } = k.cuadra;
    await income(k, 500, 'ventas');
    const a = (await books.adjust(depreciation())).value;
    await books.voidAdjustment((await books.adjust(depreciation({ memo: 'Mal' }))).value.id, 'Error');
    const file = await backup.export({ scope: 'workspace', workspaceId: k.ws });
    const copy = (await backup.importWorkspace(file.blob, k.ws)).value;
    expect((await integrity.verify(copy.id)).problems).toEqual([]);
    expect((await books.adjustments(copy.id, { includeVoided: true })).map((x) => [x.number, x.memo, x.voidReason])).toEqual([[2, 'Mal', 'Error'], [1, a.memo, null]]);
    const rows = async (ws: Id) => (await books.trialBalance(ws)).rows.map((r) => [r.code, r.name, r.closingDebitMinor, r.closingCreditMinor]);
    expect(await rows(copy.id)).toEqual(await rows(k.ws));
  });
});
