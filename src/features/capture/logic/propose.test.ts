import { describe, expect, it } from 'vitest';
import { type Field, type FieldOption, type FillContext } from '../../../core';
import type { EntryState } from './entry';
import { movesUnseen, propose, type ProposedPart } from './propose';

const opt = (id: string, fieldId: string): FieldOption => ({ id, fieldId, key: null, label: id, color: null, appliesTo: 'both', sortOrder: 0, active: true, mergedIntoId: null }) as FieldOption;
const list = (id: string, role: Field['role'], options: string[]): Field =>
  ({ id, workspaceId: 'ws', key: id, label: id, type: 'list', role, appliesTo: 'both', active: true, showInList: true, sortOrder: 0, options: options.map((o) => opt(o, id)) }) as unknown as Field;
const pick = (optionId: string) => ({ type: 'list' as const, optionId });

const cat = list('cat', 'category', ['comida', 'luz']);
const who = list('who', 'contact', ['edesur']);
const ctx: FillContext = {
  habits: [
    { description: 'Café', uses: 9, kind: 'expense', accountId: 'caja', lastValues: { cat: pick('comida') } },
    { description: 'Factura de luz', uses: 4, kind: 'expense', accountId: 'banco', lastValues: { cat: pick('luz'), who: pick('edesur') } },
  ],
  fields: [cat, who],
  accounts: [{ id: 'caja', archivedAt: null }, { id: 'banco', archivedAt: null }],
  taxes: { last: new Map(), rules: new Map([['itbis', { id: 'itbis', kind: 'vat', appliesTo: 'both', active: true, from: null, to: null, sortOrder: 0 }]]) as never, own: new Map([['out|luz|', ['itbis']]]) },
};
const said = (extra: Partial<EntryState> = {}): EntryState => ({ kind: 'expense', accountId: 'caja', expr: '', date: '2026-11-27', description: '', notes: '', values: {}, ...extra });
const go = (state: EntryState, opts: { accountSaid?: boolean; declined?: ProposedPart[]; fields?: Field[]; taxes?: boolean; ctx?: FillContext | undefined } = {}) =>
  propose(state, { ctx: 'ctx' in opts ? opts.ctx : ctx, fields: opts.fields ?? [cat, who], accountSaid: opts.accountSaid ?? false, declined: new Set(opts.declined ?? []), taxes: opts.taxes ?? true });

describe('lo que Nuevo rellena solo', () => {
  it('con el mismo concepto, la cuenta, los datos y los impuestos de la última vez', () => {
    const p = go(said({ description: 'factura de LUZ' }));
    expect(p.state).toMatchObject({ accountId: 'banco', values: { cat: pick('luz'), who: pick('edesur') }, taxes: ['itbis'] });
    expect(p.parts).toEqual(['account', 'field:cat', 'field:who', 'taxes']);
  });
  it('lo dicho manda y no se marca', () => {
    const p = go(said({ description: 'Factura de luz', values: { cat: pick('comida') }, taxes: [] }), { accountSaid: true });
    expect(p.state).toMatchObject({ accountId: 'caja', values: { cat: pick('comida'), who: pick('edesur') }, taxes: [] });
    expect(p.parts).toEqual(['field:who']);
  });
  it('la misma cuenta de siempre no es una propuesta', () => {
    expect(go(said({ description: 'Café' })).parts).toEqual(['field:cat']);
  });
  it('lo que se quita no vuelve', () => {
    const p = go(said({ description: 'Factura de luz' }), { declined: ['field:cat', 'account', 'taxes'] });
    expect(p.state).toMatchObject({ accountId: 'caja', values: { who: pick('edesur') } });
    expect(p.state.taxes).toBeUndefined();
    expect(p.parts).toEqual(['field:who']);
  });
  it('solo lo que el formulario enseña: ni campos de otro tipo, ni impuestos en un espacio sin ellos', () => {
    expect(go(said({ description: 'Factura de luz' }), { fields: [cat], taxes: false }).parts).toEqual(['account', 'field:cat']);
  });
  it('quitada la categoría, se van con ella los impuestos que traía', () => {
    const p = go(said({ description: 'Factura de luz' }), { declined: ['field:cat'] });
    expect(p.state.taxes).toBeUndefined();
    expect(p.parts).toEqual(['account', 'field:who']);
  });
  it('dice si guardar metería una cuenta o un impuesto que no está a la vista', () => {
    const blank = go(said());
    expect(movesUnseen(go(said({ description: 'Factura de luz' })), blank)).toBe(true);
    expect(movesUnseen(go(said({ description: 'Café' })), blank)).toBe(false);
  });
  it('sin concepto, sin costumbre o al editar no toca nada', () => {
    const blank = said();
    expect(go(blank).parts).toEqual([]);
    expect(go(said({ description: 'Tornillos' })).parts).toEqual([]);
    expect(go(said({ description: 'Café' }), { ctx: undefined }).state.values).toEqual({});
  });
});
