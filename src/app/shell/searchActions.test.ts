// Los botones de la pieza de Buscar: cada uno se llama como en su ficha y solo sale si allí también saldría.
import { describe, expect, it } from 'vitest';
import type { FoundHit } from '../data/search';
import { verbsOf } from '../record/verbs';
import { actionsFor, type HitKnown } from './searchActions';

const hit = (over: Partial<FoundHit>): FoundHit => ({
  kind: 'contact', id: 'x', to: '/e/w/x', title: 'X', marks: [], about: null, when: null, side: null, txKind: null, accountType: null, contactKind: null, usual: null, estimate: false, field: null,
  amount: { minor: 100, currency: { code: 'DOP', minorDigits: 2, symbol: 'RD$' }, tone: 'neutral' },
  mark: {} as FoundHit['mark'],
  state: 'active',
  ...over,
});
const offered = (over: Partial<FoundHit>, known?: HitKnown) => actionsFor(hit(over), 'w', known).map((a) => a.id);

describe('lo que se ofrece', () => {
  it('a una persona: lo que más se hace con ella, y a un proveedor se le queda debiendo', () => {
    expect(offered({ contactKind: 'customer' })).toEqual(['charge']);
    expect(offered({ contactKind: 'customer', usual: 'income' })).toEqual(['record', 'charge']);
    expect(offered({ contactKind: 'supplier' })).toEqual(['owe']);
    expect(offered({ contactKind: 'supplier', usual: 'expense' })).toEqual(['record', 'owe']);
    expect(offered({ usual: 'expense' })).toEqual(['record', 'owe']);
    expect(offered({ usual: 'income' })).toEqual(['record', 'charge']);
    expect(offered({ contactKind: 'customer', usual: 'expense' })).toEqual(['record', 'charge']);
    expect(offered({ contactKind: 'customer', side: 'owed' })).toEqual(['collect', 'charge']);
    expect(offered({ contactKind: 'supplier', side: 'owe' })).toEqual(['pay', 'owe']);
    expect(actionsFor(hit({ contactKind: 'supplier', usual: 'expense' }), 'w')[0]!.to).toBe('/e/w/nuevo?persona=x&tipo=salida');
  });

  it('cada botón de una persona se llama como en su ficha', () => {
    const labels = (over: Partial<FoundHit>) => actionsFor(hit(over), 'w').map((a) => a.label);
    expect(labels({ contactKind: 'customer', side: 'owed' })).toEqual(['contacts.collect', 'contacts.charge']);
    expect(labels({ contactKind: 'supplier' })).toEqual(['contacts.owe.do']);
    expect(labels({ side: 'owe' })).toEqual(['contacts.pay', 'contacts.owe.do']);
    expect(labels({ usual: 'expense' })).toEqual(['common.fab.label', 'contacts.owe.do.long']);
  });

  it('en una tarjeta, pagar va delante y lleva el monto; sin deuda, solo anotar', () => {
    const card = { kind: 'account', accountType: 'card' } as const;
    expect(offered(card, { owed: 250_050 })).toEqual(['payCard', 'record']);
    expect(actionsFor(hit(card), 'w', { owed: 250_050 })[0]!.to).toBe('/e/w/transferencia?hacia=x&monto=2500.50');
    expect(offered(card, { owed: 0 })).toEqual(['record']);
    expect(offered({ kind: 'account', accountType: 'bank' })).toEqual(['record', 'transfer']);
  });

  it('en un movimiento, lo que deja su ficha: un saldo inicial nada, y en un periodo cerrado no se edita', () => {
    const movement = { kind: 'transaction', txKind: 'expense' } as const;
    const can = (kind: 'expense' | 'opening', locks: Parameters<typeof verbsOf>[2] = []) => ({ verbs: verbsOf({ kind, status: 'active' }, [], locks) });
    expect(offered(movement, can('expense'))).toEqual(['edit', 'duplicate']);
    expect(offered({ kind: 'transaction', txKind: 'opening' }, can('opening'))).toEqual([]);
    expect(offered(movement, can('expense', [{ op: 'date', code: 'period_closed', ref: null }]))).toEqual(['duplicate']);
  });

  it('en un fijo, «Pagado», «Llegó» o «Hecho» solo si toca; si no, un solo botón', () => {
    const fixed = { kind: 'schedule', txKind: 'expense' } as const;
    expect(actionsFor(hit(fixed), 'w', { due: true }).map((a) => a.label)).toEqual(['upcoming.done.expense', 'common.search.do.open']);
    expect(actionsFor(hit({ ...fixed, txKind: 'income' }), 'w', { due: true })[0]!.label).toBe('upcoming.done.income');
    expect(offered(fixed, { due: false })).toEqual(['open']);
  });

  it('en lo anulado o archivado, nada', () => {
    expect(offered({ kind: 'goal', state: 'archived' })).toEqual([]);
    expect(offered({ kind: 'goal' })).toEqual(['put']);
  });
});
