import { describe, expect, it } from 'vitest';
import { Money, type AccountStanding, type AccountWithBalance, type CashCount, type StatementHistoryItem } from '../../../core';
import { byDay, checkOf, checksOf, fullOrder, notesOf, parseOpening, splitArchived } from './accounts';

function acc(id: string, type: AccountWithBalance['type'], balanceMinor: number, sortOrder: number, archived = false): AccountWithBalance {
  return {
    id,
    workspaceId: 'w',
    name: id,
    type,
    color: null,
    icon: null,
    sortOrder,
    archivedAt: archived ? '2026-01-01T00:00:00Z' : null,
    createdAt: '',
    updatedAt: '',
    balanceMinor,
    scheduledMinor: 0,
    lastMovementDate: null,
    isNegative: balanceMinor < 0,
    openingTransactionId: null,
    reservedMinor: 0,
    availableMinor: balanceMinor,
  };
}

const parse = (s: string) => Money.parse(s, { locale: 'es-DO', currency: { code: 'DOP', minorDigits: 2 } });

describe('cuentas', () => {
  const list = [acc('banco', 'bank', 310000, 1), acc('caja', 'cash', 1240000, 0), acc('tarjeta', 'card', -435000, 2), acc('vieja', 'cash', 0, 3, true)];

  it('separa las archivadas, cada grupo en su orden, y guarda el orden nuevo con ellas detrás', () => {
    const { active, archived } = splitArchived([...list, { ...acc('san', 'cash', 5, 9), heldFor: 'san' }]);
    expect(active.map((a) => a.id)).toEqual(['caja', 'banco', 'tarjeta']);
    expect(archived.map((a) => a.id)).toEqual(['vieja']);
    expect(fullOrder(['banco', 'caja'], archived)).toEqual(['banco', 'caja', 'vieja']);
  });

  it('dice de cada cuenta si no alcanza y cuándo se comprobó, y nada más', () => {
    const quiet: AccountStanding = { accountId: 'a', committedMinor: 0, shortMinor: 0, lastCount: null, reconciled: null, openStatementId: null, overdue: null };
    const count = { id: 'c', date: '2026-12-01', differenceMinor: 0 };
    const done = { statementId: 's', throughDate: '2026-11-30' };
    const bank = { isNegative: false, lastMovementDate: '2026-12-10' };
    const codes = (st: Partial<AccountStanding>, a = bank) => notesOf(a, { ...quiet, ...st }).map((n) => `${n.code}${n.warn ? '!' : ''}`);
    expect(notesOf(bank, undefined)).toEqual([{ code: 'last', warn: false, date: '2026-12-10' }]);
    expect(notesOf({ isNegative: false, lastMovementDate: null }, quiet)).toEqual([{ code: 'none', warn: false }]);
    expect(codes({ lastCount: count })).toEqual(['counted']);
    expect(codes({ lastCount: count, overdue: 'count' })).toEqual(['countOverdue!']);
    expect(codes({ reconciled: done, shortMinor: 500 })).toEqual(['short!', 'reconciled']);
    expect(codes({ reconciled: done, overdue: 'reconcile' })).toEqual(['reconcileOverdue!']);
    // Sin pantalla para conciliar, no se avisa de un retraso que no se puede atender.
    expect(notesOf(bank, { ...quiet, reconciled: done, overdue: 'reconcile' }, false)).toMatchObject([{ code: 'reconciled', warn: false }]);
    // A medias pesa más que la fecha de la última, y en rojo más que lo que falta por salir.
    expect(codes({ reconciled: done, overdue: 'reconcile', openStatementId: 'o', shortMinor: 9 }, { ...bank, isNegative: true })).toEqual(['red!', 'open']);
    expect(notesOf(bank, { ...quiet, shortMinor: 500 })).toEqual([{ code: 'short', warn: true, amountMinor: 500 }]);
  });

  it('el efectivo se cuenta y lo demás se concilia', () => {
    expect((['cash', 'bank', 'card', 'savings', 'wallet', 'other'] as const).map(checkOf)).toEqual(['count', 'reconcile', 'reconcile', 'reconcile', 'reconcile', 'reconcile']);
  });

  it('conteos y conciliaciones en una sola lista, lo que está a medias primero', () => {
    const count = (id: string, date: string, differenceMinor: number, mode: CashCount['mode'] = 'check') => ({ id, date, differenceMinor, mode, countedMinor: 100 }) as CashCount;
    const statement = (id: string, throughDate: string, status: 'open' | 'done') => ({ statement: { id, throughDate, status, closingMinor: 900 }, lineCount: 3, movementCount: 3 }) as StatementHistoryItem;
    const all = checksOf([count('c3', '2026-12-03', 0, 'day_sales'), count('c2', '2026-12-02', -50), count('c1', '2026-12-01', 20), count('c0', '2026-11-01', 0)], [statement('s2', '2026-11-30', 'open'), statement('s1', '2026-10-31', 'done')]);
    expect(all.map((c) => `${c.id} ${c.outcome}${c.warn ? '!' : ''}`)).toEqual(['s2 open', 'c3 sold', 'c2 short!', 'c1 over', 'c0 matched', 's1 matched']);
    expect(all.map((c) => c.amountMinor)).toEqual([900, 100, 100, 100, 100, 900]);
  });

  it('junta los días seguidos sin cambiar el orden', () => {
    const rows = ['2026-12-03', '2026-12-03', '2026-12-01'].map((date, id) => ({ id, date }));
    expect(byDay(rows).map((d) => [d.date, d.rows.map((r) => r.id)])).toEqual([['2026-12-03', [0, 1]], ['2026-12-01', [2]]]);
    expect(byDay([])).toEqual([]);
  });

  it('valida el saldo inicial', () => {
    expect(parseOpening({ amount: '4,350.00', direction: 'out', date: '2026-01-01' }, parse)).toEqual({
      ok: true,
      value: { amountMinor: 435000, direction: 'out', date: '2026-01-01' },
    });
    expect(parseOpening({ amount: '', direction: 'in', date: '2026-01-01' }, parse)).toEqual({ ok: false, error: 'empty' });
    expect(parseOpening({ amount: '5', direction: 'in', date: '' }, parse)).toEqual({ ok: false, error: 'date_required' });
    expect(parseOpening({ amount: '1.234', direction: 'in', date: '2026-01-01' }, parse)).toEqual({ ok: false, error: 'too_many_decimals' });
  });
});
