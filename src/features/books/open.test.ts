import { describe, expect, it } from 'vitest';
import { periodDates } from '../../app/data/period';
import { parsePeriodParam, readLedgerSearch } from '../../app/data/txFilterUrl';
import type { BookOpen } from '../../core';
import { bookHref, BOOKS, looseMovementsHref, openHref, parseBook, parseCompare, readLedger } from './open';

const split = (href: string) => {
  const [path, query = ''] = href.split('?');
  return { path, search: new URLSearchParams(query) };
};

describe('de una cifra a lo que la forma', () => {
  it('el mayor lleva cuentas, fechas y filtro, y al volver a leerlo pide lo mismo', () => {
    const opens: Array<Extract<BookOpen, { type: 'ledger' }>> = [
      { type: 'ledger', accountIds: ['a'], from: '2026-01-01', to: '2026-12-31' },
      { type: 'ledger', accountIds: ['a', 'b', 'c'], from: null, to: '2026-06-30' },
      { type: 'ledger', accountIds: ['a'], from: '2026-01-01', to: '2026-01-31', cashOnly: true },
      { type: 'ledger', accountIds: ['a', 'b'], from: '2026-01-01', to: '2026-01-31', cashOnly: true, loans: true },
      { type: 'ledger', accountIds: ['a'], from: '2026-01-01', to: '2026-01-31', loans: true },
    ];
    for (const open of opens) {
      const { path, search } = split(openHref('ws', open)!);
      expect(path).toBe('/e/ws/mayor/a');
      const dates = periodDates(parsePeriodParam(search.get('periodo'))!, '2030-01-01');
      expect({ ...readLedger('a', search), ...dates }).toEqual({ accountIds: open.accountIds, from: open.from, to: open.to, cashOnly: open.cashOnly ?? false, loans: open.loans ?? false });
    }
  });
  it('una sola cosa abre su ficha; varias, su lista; ninguna, nada', () => {
    expect(openHref('ws', { type: 'debts', ids: ['d'] })).toBe('/e/ws/deudas/d');
    expect(openHref('ws', { type: 'debts', ids: ['d', 'e'] })).toBe('/e/ws/deudas');
    expect(openHref('ws', { type: 'invoices', ids: ['i'] })).toBe('/e/ws/facturas/i');
    expect(openHref('ws', { type: 'money_accounts', ids: ['m'] })).toBe('/e/ws/cuentas/m');
    expect(openHref('ws', { type: 'debts', ids: [] })).toBeNull();
    expect(openHref('ws', { type: 'ledger', accountIds: [], from: null, to: '2026-01-01' })).toBeNull();
  });
  it('los movimientos sin categoría llegan a Movimientos con su lado y sin principio', () => {
    const { path, search } = split(looseMovementsHref('ws', 'out', '2026-12-31'));
    expect(path).toBe('/e/ws/movimientos');
    expect(readLedgerSearch(search, { period: { preset: 'this_month' } })).toMatchObject({ filter: { incomplete: true, kinds: ['expense'], period: { to: '2026-12-31' } }, invalid: false });
  });
});

describe('dirección de Libros', () => {
  it('cambiar de libro conserva el periodo y la comparación, y nada más', () => {
    const keep = new URLSearchParams('libro=balance&periodo=last_month&comparar=ano&solo=x');
    expect(bookHref('ws', 'trial', keep)).toBe('/e/ws/libros?libro=balanza&periodo=last_month&comparar=ano');
    expect(bookHref('ws', null)).toBe('/e/ws/libros');
  });
  it('un nombre que no existe no es un libro', () => {
    for (const [id, word] of Object.entries(BOOKS)) expect(parseBook(word)).toBe(id);
    expect([parseBook('nada'), parseBook(null), parseCompare('ano'), parseCompare('1')]).toEqual([null, null, 'last_year', null]);
  });
});
