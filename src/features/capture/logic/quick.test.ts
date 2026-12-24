import { describe, expect, it } from 'vitest';
import { FIELDS, list, one, read, SUGGESTIONS, TODAY } from '../../../core/quicktext/quicktext.fixture';
import type { EntryState } from './entry';
import { clearInbox, deliver, peekInbox } from './inbox';
import { conceptsToLookUp, destination, echo, fillEntry, fillTransfer, mergeSuggestions, unfill, unseen, type Reading } from './quick';

const blank: EntryState = { kind: 'expense', accountId: 'caja', expr: '', date: TODAY, description: '', notes: '', values: {} };
const fill = (text: string, state = blank) => fillEntry(state, one(text), FIELDS, 2);

describe('rellenar el formulario', () => {
  it('pone lo que dice el texto', () => {
    expect(fill('pagué 1,500 de luz ayer con Banco')).toMatchObject({ kind: 'expense', accountId: 'banco', expr: '1500', date: '2026-12-21', values: { Categoría: list('Electricidad') } });
  });
  it('no toca lo que el texto no dice', () => {
    const s = { ...blank, notes: 'factura en la gaveta', date: '2026-12-01', accountId: 'banco' };
    expect(fill('agua 300', s)).toMatchObject({ notes: s.notes, date: s.date, accountId: s.accountId, expr: '300' });
  });
  it('al cambiar de tipo suelta los valores del otro', () => {
    const s = { ...blank, values: { Categoría: list('Electricidad') } };
    expect(fill('vendí 900 en efectivo', s)).toMatchObject({ kind: 'income' });
    expect(fill('vendí 900 en efectivo', s).values['Categoría']).not.toEqual(list('Electricidad'));
  });
  it('un monto dudoso no se rellena', () => {
    expect(fill('luz 500 agua 300').expr).toBe('');
  });
  it('releer el texto corregido no arrastra lo anterior, pero sí respeta lo cambiado a mano', () => {
    const first = fill('luz 500 ayer');
    const touched = { ...first, accountId: 'ahorros', notes: 'nota' };
    const undone = unfill(touched, blank, first);
    expect(undone).toEqual({ ...blank, accountId: 'ahorros', notes: 'nota' });
    expect(fill('luz 500', undone).date).toBe(TODAY);
  });
});

describe('rellenar una transferencia', () => {
  const t = { fromId: 'caja', toId: 'banco', expr: '', date: TODAY, description: '' };
  it('pone las cuentas dichas y nunca deja la misma en los dos lados', () => {
    expect(fillTransfer(t, one('pasé 500 de Banco a Caja ayer'), 2)).toMatchObject({ fromId: 'banco', toId: 'caja', expr: '500', date: '2026-12-21' });
    expect(fillTransfer(t, one('deposité 500 en Ahorros'), 2)).toMatchObject({ fromId: 'caja', toId: 'ahorros' });
  });
});

describe('eco de lo entendido', () => {
  it('los trozos suman el texto y cada uno dice qué dio', () => {
    const text = 'pagué 1,500 de luz ayer con Banco';
    const e = echo(text, one(text));
    expect(e.map((p) => p.text).join('')).toBe(text);
    const of = (part: string) => e.filter((p) => p.parts.some((x) => x === part)).map((p) => p.text);
    expect(of('amount')).toEqual(['1,500']);
    expect(of('date')).toEqual(['ayer']);
    expect(of('account').join('')).toContain('Banco');
    expect(e.find((p) => p.text.trim() === 'luz')?.parts).toEqual(expect.arrayContaining(['description', 'field:Categoría']));
  });
  it('lo que viene de la costumbre se cuenta aparte', () => {
    const d = one('pan del día 200');
    expect(unseen(d)).toEqual(expect.arrayContaining([{ part: 'field:Categoría', source: 'history' }]));
  });
});

describe('a dónde va', () => {
  const to = (text: string, form: 'entry' | 'transfer') => destination(read(text), form);
  it('según el tipo y cuántos hay', () => {
    expect(to('luz 500', 'entry')).toBe('stay');
    expect(to('luz 500', 'transfer')).toBe('entry');
    expect(to('pasé 500 de Caja a Banco', 'entry')).toBe('transfer');
    expect(to('pasé 500 de Caja a Banco', 'transfer')).toBe('stay');
    expect(to('luz 500\nagua 300', 'entry')).toBe('review');
    expect(to('---', 'entry')).toBeNull();
  });
  it('el buzón es de un espacio y una pantalla', () => {
    const reading: Reading = { result: read('luz 500'), fields: FIELDS };
    deliver({ workspaceId: 'a', to: 'transfer', reading });
    expect(peekInbox('b', 'transfer')).toBeNull();
    expect(peekInbox('a', 'review')).toBeNull();
    expect(peekInbox('a', 'transfer')).toBe(reading);
    clearInbox({ ...reading });
    expect(peekInbox('a', 'transfer')).toBe(reading);
    clearInbox(reading);
    expect(peekInbox('a', 'transfer')).toBeNull();
  });
});

describe('costumbres', () => {
  it('busca solo conceptos nuevos, sin repetir y con tope', () => {
    expect(conceptsToLookUp(read('Hielo para la nevera 200\nTornillos 50\ntornillos 70'), SUGGESTIONS)).toEqual(['Tornillos']);
    const many = Array.from({ length: 30 }, (_, i) => `cosa${'abcdefghijklmnopqrstuvwxyzñáéí'[i]} 100`).join('\n');
    expect(conceptsToLookUp(read(many), []).length).toBeLessThanOrEqual(12);
  });
  it('junta listas sin repetir concepto y tipo', () => {
    expect(mergeSuggestions(SUGGESTIONS, SUGGESTIONS)).toHaveLength(SUGGESTIONS.length);
  });
});
