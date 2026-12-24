import { describe, expect, it } from 'vitest';
import type { QuickTextContext, TransactionRow } from '../../../core';
import { leafDays, readLeaf } from './leaf';

const CTX: QuickTextContext = { today: '2026-12-23', currency: { code: 'DOP', symbol: 'RD$', minorDigits: 2 }, accounts: [], fields: [], suggestions: [] };

describe('La hoja en blanco', () => {
  it('cada renglón con su monto, y los renglones vacíos guardan su sitio', () => {
    expect(readLeaf('350 gasolina\n\ncobré 1,200 de Carmen', CTX)).toEqual([{ minor: 35_000, kind: 'expense' }, null, { minor: 120_000, kind: 'income' }]);
  });
  it('sin monto todavía no dice nada', () => expect(readLeaf('gasolina', CTX)).toEqual([null]));
  it('sin nada escrito hay un renglón en blanco', () => expect(readLeaf('', CTX)).toEqual([null]));
});

describe('Los pocos que ya hay, en la hoja', () => {
  const row = (id: string, date: string, extra: Partial<TransactionRow> = {}) => ({ id, date, kind: 'expense', status: 'active', amountMinor: 100, split: null, counterpart: null, ...extra }) as TransactionRow;
  const read = (rows: TransactionRow[]) => leafDays(rows, '2026-12-23').map((d) => [d.date, ...d.rows.map((r) => r.row.id)]);

  it('van del más viejo al más nuevo, y hoy al final con el renglón en blanco', () => {
    expect(read([row('c', '2026-12-23'), row('b', '2026-12-23'), row('a', '2026-12-20')])).toEqual([['2026-12-20', 'a'], ['2026-12-23', 'b', 'c']]);
  });
  it('sin nada de hoy, hoy sale igual: es donde se escribe', () => expect(read([row('a', '2026-12-20')])).toEqual([['2026-12-20', 'a'], ['2026-12-23']]));
  it('lo fechado para después no se queda debajo de hoy', () => expect(read([row('b', '2026-12-30'), row('a', '2026-12-23')])).toEqual([['2026-12-30', 'b'], ['2026-12-23', 'a']]));
  it('una transferencia es un renglón, no dos', () => {
    const other = { transactionId: 'x', accountId: 'y' } as TransactionRow['counterpart'];
    expect(read([row('in', '2026-12-23', { kind: 'transfer', direction: 'in', counterpart: other }), row('out', '2026-12-23', { kind: 'transfer', direction: 'out', counterpart: other })])).toEqual([['2026-12-23', 'out']]);
  });
});
