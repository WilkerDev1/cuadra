import { describe, expect, it } from 'vitest';
import type { StatementLineView, StatementMovement, StatementProposal, StatementView } from '../../../core';
import { bookRows, clearLines, dateOf, itemOf, itemsOf, offerOf, olderThatOpens, openLines, setAside, shut, stated, withMark, withSolved, type RecordContext } from './desk';
import { candidatesFor, linesBeside, search } from './pair';
import { typedBalance } from '../../../app/data/bankBalance';

const line = (id: string, more: Partial<StatementLineView> = {}): StatementLineView => ({
  id, ord: 1, date: '2026-11-10', description: id, reference: '', amountMinor: -10_000, state: 'pending', movements: [], groupLineIds: [], auto: false, ignoredReason: null, proposal: null, near: null, ...more,
});
const move = (id: string, more: Partial<StatementMovement> = {}): StatementMovement => ({ id, seq: 1, date: '2026-11-10', kind: 'expense', description: id, amountMinor: -10_000, voided: false, ...more });
const movement = (more: Partial<Extract<StatementProposal, { as: 'movement' }>> = {}): StatementProposal => ({ as: 'movement', description: 'Comisión', values: {}, taxIds: [], from: 'bank', why: null, ...more });
const pick = (optionId: string) => ({ cat: { type: 'list' as const, optionId } });
const ctx = (more: Partial<RecordContext> = {}): RecordContext => ({ categoryId: 'cat', chosen: new Map(), closedThrough: null, today: '2026-11-15', taxes: false, ...more });

describe('qué se ofrece en una línea', () => {
  it('el que se le parece va antes que anotar otro, y una pareja que cambió se mira', () => {
    const near = { movementId: 'm', differenceMinor: 900, why: 'digits' as const };
    expect(offerOf(line('a', { near, proposal: movement() }))).toEqual({ do: 'look', near });
    expect(offerOf(line('a', { state: 'differs', movements: [move('m')] }))).toMatchObject({ do: 'changed', movement: { id: 'm' } });
    expect(offerOf(line('a', { proposal: movement() }))).toMatchObject({ do: 'record' });
    expect(offerOf(line('a', { proposal: { as: 'match', lineIds: ['a'], transactionIds: ['m'], sure: false, reasons: [] } }))).toMatchObject({ do: 'match' });
  });

  it('de una vez solo va lo que no pide mirarlo', () => {
    const all = [
      line('costumbre', { proposal: movement({ values: pick('com'), from: 'habit' }) }),
      line('sin categoría', { proposal: movement() }),
      line('elegida', { proposal: movement() }),
      line('fijo', { proposal: { as: 'schedule', scheduleId: 's', dueDate: '2026-11-10', description: 'Luz', expectedMinor: 10_000, sameAmount: true } }),
      line('fijo por otro monto', { proposal: { as: 'schedule', scheduleId: 's', dueDate: '2026-11-10', description: 'Luz', expectedMinor: 9_000, sameAmount: false } }),
      line('abono', { proposal: { as: 'debt', debtId: 'd', name: 'Ana', balanceMinor: 1 } }),
      line('traspaso', { proposal: { as: 'transfer', otherAccountId: 'caja', description: 'Retiro' } }),
      line('pareja dudosa', { proposal: { as: 'match', lineIds: [], transactionIds: [], sure: false, reasons: [] } }),
      line('se parece', { proposal: movement({ values: pick('com') }), near: { movementId: 'm', differenceMinor: 1, why: 'close' } }),
    ];
    expect(clearLines(all, ctx({ chosen: new Map([['elegida', 'com']]) })).map((l) => l.id)).toEqual(['costumbre', 'elegida', 'fijo', 'traspaso']);
  });
});

describe('con qué se anota', () => {
  it('va lo mismo que enseña la fila, con la categoría que se le puso', () => {
    const l = line('a', { proposal: movement({ values: { ...pick('com'), nota: { type: 'text', value: 'x' } }, taxIds: ['itbis'] }) });
    expect(itemOf(l, ctx())).toEqual({ lineId: 'a', as: 'movement', description: 'Comisión', values: { ...pick('com'), nota: { type: 'text', value: 'x' } } });
    expect(itemOf(l, ctx({ chosen: new Map([['a', 'luz']]), taxes: true }))).toMatchObject({ values: pick('luz'), taxes: [{ taxId: 'itbis' }] });
    expect(itemOf(l, ctx({ chosen: new Map([['a', null]]) })).values).toEqual({ nota: { type: 'text', value: 'x' } });
  });

  it('anotarla aparte deja de lado el fijo que se proponía', () => {
    const l = line('a', { proposal: { as: 'schedule', scheduleId: 's', dueDate: '2026-11-09', description: 'Luz', expectedMinor: 1, sameAmount: false } });
    expect(itemOf(l, ctx())).toEqual({ lineId: 'a', as: 'schedule', scheduleId: 's', dueDate: '2026-11-09' });
    expect(itemOf(l, ctx(), { as: 'movement' })).toEqual({ lineId: 'a', as: 'movement', values: {} });
    expect(itemOf(l, ctx(), { as: 'transfer', otherAccountId: 'caja' })).toEqual({ lineId: 'a', as: 'transfer', otherAccountId: 'caja' });
  });

  it('lo de un periodo cerrado se anota el primer día abierto; lo demás, el día del banco', () => {
    expect(dateOf({ date: '2026-10-31' }, ctx({ closedThrough: '2026-10-31' }))).toBe('2026-11-01');
    expect(dateOf({ date: '2026-11-01' }, ctx({ closedThrough: '2026-10-31' }))).toBe('2026-11-01');
    expect(itemOf(line('a', { date: '2026-10-02', proposal: movement() }), ctx({ closedThrough: '2026-10-31' })).date).toBe('2026-11-01');
    expect(itemOf(line('a', { proposal: movement() }), ctx({ closedThrough: '2026-10-31' }))).not.toHaveProperty('date');
  });

  it('cerrado hasta hoy no se inventa una fecha que no ha llegado, ni entra en «todas»', () => {
    const closed = ctx({ closedThrough: '2026-11-15' });
    const l = line('a', { date: '2026-11-15', proposal: movement() });
    expect(shut(l, closed)).toBe(true);
    expect(dateOf(l, closed)).toBe('2026-11-15');
    expect(itemOf(l, closed)).not.toHaveProperty('date');
    expect(clearLines([l], ctx({ closedThrough: '2026-11-15', chosen: new Map([['a', 'com']]) }))).toEqual([]);
  });

  it('en bloque, de una pareja propuesta se dice cuál se vio', () => {
    expect(itemsOf([line('a', { proposal: { as: 'match', lineIds: ['a'], transactionIds: ['m'], sure: true, reasons: [] } })], ctx())).toEqual([{ lineId: 'a', as: 'match', transactionIds: ['m'] }]);
  });
});

describe('lo del libro', () => {
  const missing = [move('viejo', { date: '2026-11-01', seq: 1 }), move('nuevo', { date: '2026-11-20', seq: 9 })];
  it('a mano todo está en la lista, del más nuevo al más viejo', () => {
    const v = { lineCount: 0, missing, marked: [move('medio', { date: '2026-11-10', seq: 4 }), move('anulado', { voided: true })] };
    expect(bookRows(v, new Set()).map((r) => [r.movement.id, r.checked])).toEqual([['nuevo', false], ['medio', true], ['viejo', false]]);
    expect(setAside(v, new Set())).toEqual([]);
  });
  it('con archivo, lo marcado antes va aparte y lo que se marca aquí se queda en su sitio', () => {
    const v = { lineCount: 3, missing, marked: [move('de antes'), move('recién', { date: '2026-11-15' })] };
    const kept = new Set(['recién']);
    expect(bookRows(v, kept).map((r) => r.movement.id)).toEqual(['nuevo', 'recién', 'viejo']);
    expect(setAside(v, kept).map((m) => m.id)).toEqual(['de antes']);
  });
  it('marcar se ve al momento, sin tocar las cifras; lo resuelto sale de la lista', () => {
    const v = { lineCount: 1, differenceMinor: 500, missing, marked: [], lines: [line('a', { proposal: movement() })] } as unknown as StatementView;
    const on = withMark(v, 'viejo', true);
    expect([on.missing.map((m) => m.id), on.marked.map((m) => m.id), on.differenceMinor]).toEqual([['nuevo'], ['viejo'], 500]);
    expect(withMark(on, 'viejo', false).missing.map((m) => m.id)).toEqual(['nuevo', 'viejo']);
    expect(withMark(v, 'otro', true)).toBe(v);
    expect(openLines(withSolved(v, new Set(['a']), 'matched'))).toEqual([]);
  });
});

describe('una tarjeta', () => {
  it('se dice y se escribe como lo que se debe', () => {
    expect(stated(-5_000, true)).toEqual({ minor: 5_000, owed: true });
    expect(stated(-5_000, false)).toEqual({ minor: -5_000, owed: false });
    expect(stated(300, true)).toEqual({ minor: 300, owed: false });
    expect(typedBalance(5_000, true)).toBe(-5_000);
    expect(typedBalance(-300, true)).toBe(300);
    expect(Object.is(typedBalance(0, true), 0)).toBe(true);
    expect(typedBalance(5_000, false)).toBe(5_000);
  });
});

describe('emparejar a mano', () => {
  const l = { amountMinor: -10_000, date: '2026-11-10' };
  it('primero el justo, luego los del mismo sentido por cercanía, y al final los contrarios', () => {
    const list = [move('contrario', { amountMinor: 10_000 }), move('lejos', { amountMinor: -4_000, date: '2026-10-01' }), move('cerca', { amountMinor: -6_000, date: '2026-11-12' }), move('justo', { date: '2026-10-01' }), move('anulado', { voided: true })];
    expect(candidatesFor(l, list).map((m) => m.id)).toEqual(['justo', 'cerca', 'lejos', 'contrario']);
  });
  it('se busca por texto, sin tildes, o por monto', () => {
    const list = [move('Café', { amountMinor: -123_450 }), move('Luz')];
    const amount = (m: StatementMovement) => String(Math.abs(m.amountMinor) / 100);
    expect(search(list, 'cafe', amount).map((m) => m.id)).toEqual(['Café']);
    expect(search(list, '1,234', amount).map((m) => m.id)).toEqual(['Café']);
    expect(search(list, ' ', amount)).toHaveLength(2);
  });
});

describe('el saldo inicial que no coincide', () => {
  const view = (gap: number, earlier: StatementView['earlier'] = null) => ({
    statement: { fromDate: '2026-11-10' } as StatementView['statement'],
    lines: [],
    missing: [move('antes', { amountMinor: -3_000, date: '2026-11-01' }), move('dentro', { amountMinor: -500, date: '2026-11-12' })],
    earlier,
    parts: gap === 0 ? [] : [{ code: 'opening_gap' as const, amountMinor: gap, count: 0 }],
  });
  it('si lo de antes suma justo la diferencia, se ofrece marcarlo', () => {
    expect(olderThatOpens(view(-3_000))).toEqual({ count: 1, through: '2026-11-09' });
    expect(olderThatOpens(view(-10_000, { count: 4, amountMinor: -7_000, throughDate: '2026-09-01' }))).toEqual({ count: 5, through: '2026-11-09' });
  });
  it('si no suma eso, o no hay diferencia, no se ofrece nada', () => {
    expect(olderThatOpens(view(-2_000))).toBeNull();
    expect(olderThatOpens(view(0))).toBeNull();
  });
});

describe('las otras líneas del banco que van con el mismo movimiento', () => {
  it('salen todas las del mismo sentido, la más cercana en fecha primero', () => {
    const others = [
      ...Array.from({ length: 14 }, (_, i) => line(`lejos ${i}`, { date: `2026-10-${String(30 - i).padStart(2, '0')}` })),
      line('mismo día'),
      line('un depósito', { amountMinor: 10_000 }),
    ];
    const found = linesBeside(line('esta'), others).map((l) => l.id);
    expect(found).toHaveLength(15);
    expect(found.slice(0, 3)).toEqual(['mismo día', 'lejos 0', 'lejos 1']);
    expect(found).not.toContain('un depósito');
  });
});
