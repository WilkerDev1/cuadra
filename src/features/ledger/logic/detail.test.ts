import { describe, expect, it } from 'vitest';
import type { Field, Lock, Related } from '../../../core';
import { canSplit, lacksCategory, monthOf, noticesOf, sameValueFilter, verbsOf, voidConsequence } from './detail';

const expense = { kind: 'expense', status: 'active' } as const;
const rel = (role: Related['role'], type: Related['ref']['type'], voided = false): Related =>
  ({ role, ref: { type, id: 'x' }, label: 'X', number: null, amountMinor: null, date: null, direction: null, voided }) as Related;
const all = (code: string, ref: Lock['ref'] = null): Lock[] => (['amount', 'date', 'kind', 'void'] as const).map((op) => ({ op, code: code as Lock['code'], ref }));
const statement = { type: 'statement', id: 's' } as const;

describe('qué deja hacer la ficha', () => {
  it('lo normal: editar, dividir, y tras ⋯ duplicar y anular', () => {
    expect(verbsOf(expense, [], [])).toEqual({ main: ['edit', 'split'], more: ['duplicate', 'void'] });
  });
  it('una transferencia no se divide; el saldo inicial solo se anula', () => {
    expect(verbsOf({ kind: 'transfer', status: 'active' }, [], [])).toEqual({ main: ['edit', 'duplicate'], more: ['void'] });
    expect(verbsOf({ kind: 'opening', status: 'active' }, [], [])).toEqual({ main: [], more: ['void'] });
  });
  it('conciliado: se corrige lo que no es dinero, y ni se divide ni se anula', () => {
    expect(verbsOf(expense, [], all('movement_reconciled', statement))).toEqual({ main: ['edit', 'duplicate'], more: [] });
  });
  it('en un periodo cerrado solo se duplica', () => {
    expect(verbsOf(expense, [], all('period_closed'))).toEqual({ main: ['duplicate'], more: [] });
  });
  it('anulado: restaurar, si nada lo impide', () => {
    expect(verbsOf({ kind: 'expense', status: 'voided' }, [], [])).toEqual({ main: ['restore'], more: ['duplicate'] });
    expect(verbsOf({ kind: 'expense', status: 'voided' }, [], [{ op: 'restore', code: 'period_closed', ref: null }]).main).toEqual([]);
  });
  it('lo unido entero a una deuda, a un fijo o a un arqueo no se divide; lo ya dividido, sí', () => {
    expect(canSplit(expense, [rel('pays', 'debt')], [])).toBe(false);
    expect(canSplit(expense, [rel('posted_from', 'schedule')], [])).toBe(false);
    expect(canSplit(expense, [rel('adjusts', 'count')], [])).toBe(false);
    expect(canSplit(expense, [rel('split_with', 'movement')], [{ op: 'amount', code: 'split_mismatch', ref: null }])).toBe(true);
  });
});

describe('lo que se dice antes', () => {
  it('una causa, un aviso, con a dónde ir', () => {
    expect(noticesOf(all('movement_reconciled', statement))).toEqual([{ code: 'movement_reconciled', ref: statement, partly: true }]);
    expect(noticesOf(all('period_closed'))).toEqual([{ code: 'period_closed', ref: null, partly: false }]);
  });
  it('lo que solo atañe al tipo o al reparto no se avisa aquí', () => {
    expect(noticesOf([{ op: 'kind', code: 'debt_side_mismatch', ref: null }, { op: 'amount', code: 'split_mismatch', ref: null }])).toEqual([]);
  });
  it('anular pregunta si ya se contó o se cobró', () => {
    expect(voidConsequence([rel('pays', 'debt')])).toBeNull();
    expect(voidConsequence([rel('pays', 'invoice', true)])).toBeNull();
    expect(voidConsequence([rel('pays', 'debt'), rel('pays', 'invoice')])?.key).toBe('invoice');
    expect(voidConsequence([rel('adjusts', 'count')])?.key).toBe('count');
  });
});

describe('a dónde lleva cada valor', () => {
  it('la categoría, al mes del movimiento; la persona, a todo', () => {
    expect(monthOf('2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    const v = { type: 'list', optionId: 'o' } as const;
    expect(sameValueFilter({ id: 'c', role: 'category' }, v, '2026-06-10')).toEqual({ period: { from: '2026-06-01', to: '2026-06-30' }, fields: [{ fieldId: 'c', op: 'any_of', optionIds: ['o'] }] });
    expect(sameValueFilter({ id: 'p', role: 'contact' }, v, '2026-06-10')?.period).toEqual({ preset: 'all' });
    expect(sameValueFilter({ id: 'n', role: null }, { type: 'text', value: 'x' }, '2026-06-10')).toBeNull();
  });
  it('le falta la categoría solo si podría llevarla', () => {
    const fields = [{ id: 'c', role: 'category', active: true, appliesTo: 'both' }] as unknown as Field[];
    const tx = { ...expense, direction: 'out', values: {} } as const;
    expect(lacksCategory(tx, fields, [])).toBe('c');
    expect(lacksCategory({ ...tx, values: { c: { type: 'list', optionId: 'o' } } }, fields, [])).toBeNull();
    expect(lacksCategory(tx, fields, [rel('pays', 'debt')])).toBeNull();
    expect(lacksCategory({ ...tx, kind: 'transfer' }, fields, [])).toBeNull();
    expect(lacksCategory(tx, [], [])).toBeNull();
  });
});
