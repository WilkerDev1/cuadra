import { describe, expect, it } from 'vitest';
import type { EcfReading, Field, FieldOption } from '../../../core';
import { buildTxDraft, validateEntry, type EntryState } from './entry';
import { fillInvoice, invoiceMarks } from './invoice';
import { unfill } from './quick';

const opt = (id: string, fieldId: string, appliesTo = 'both') => ({ id, fieldId, label: id, appliesTo, active: true }) as FieldOption;
const field = (id: string, role: Field['role'], type: Field['type'], options: FieldOption[] = []) => ({ id, role, type, label: id, appliesTo: 'both', active: true, options }) as unknown as Field;
const fields = [field('cat', 'category', 'list', [opt('luz', 'cat', 'out'), opt('ventas', 'cat', 'in')]), field('who', 'contact', 'list', [opt('almacen', 'who')]), field('ref', 'reference', 'text')];
const currency = { code: 'DOP', minorDigits: 2 };
const TODAY = '2026-11-27';

const said = (extra: Partial<EntryState> = {}): EntryState => ({ kind: 'expense', accountId: 'caja', expr: '', date: TODAY, description: '', notes: '', values: {}, ...extra });
const reading = (o: { date?: string | null; contact?: boolean; warnings?: string[]; kind?: 'income' | 'expense'; voucher?: string } = {}) =>
  ({
    kind: o.kind ?? 'expense', amountMinor: 1_180_000, contact: o.contact === true ? { id: 'almacen', name: 'Almacén' } : null, known: null,
    draft: { voucher: o.voucher ?? 'E310000000451', date: o.date === undefined ? '2026-11-05' : o.date, vatMinor: 180_000, warnings: o.warnings ?? [], estimated: ['vat', 'split'] },
  }) as unknown as EcfReading;
const fill = (s: EntryState, r: EcfReading, force = false) => fillInvoice(s, r, { fields, currency, openedOn: TODAY, force });
const marks = (s: EntryState, r: EcfReading, taxes = true) => invoiceMarks(s, r, { fields, currency, taxes });

describe('una factura leída de su foto', () => {
  it('rellena lo que trae y deja vacío lo que no', () => {
    const r = reading();
    const s = fill(said(), r);
    expect(s).toMatchObject({ kind: 'expense', expr: '11800', date: '2026-11-05', description: '', values: { ref: { type: 'text', value: 'E310000000451' } } });
    expect(s.values['who']).toBeUndefined();
    expect(s.taxes).toBeUndefined();
    expect(marks(s, r)).toEqual({ read: new Set(['amount', 'date', 'field:ref']), missing: ['description', 'field:who', 'taxes'], other: [], pesos: null });
  });

  it('si el libro lleva la fecha de la factura, también la pone; y si el QR no la trae, no la pide dos veces', () => {
    const withDate = [...fields, { ...field('emitida', null, 'date'), key: 'fecha_factura' }];
    const ctx = { fields: withDate, currency };
    const s = fillInvoice(said(), reading(), { ...ctx, openedOn: TODAY });
    expect(s.values['emitida']).toEqual({ type: 'date', value: '2026-11-05' });
    expect(invoiceMarks(s, reading(), { ...ctx, taxes: true }).read).toContain('field:emitida');
    const bare = reading({ date: null, warnings: ['date_missing', 'no_credit'] });
    expect(invoiceMarks(fillInvoice(said(), bare, { ...ctx, openedOn: TODAY }), bare, { ...ctx, taxes: true }).missing).toEqual(['date', 'description', 'field:who']);
  });

  it('una marca se va al rellenar lo que falta', () => {
    const r = reading();
    const s = { ...fill(said(), r), description: 'Mercancía', taxes: ['itbis'], values: { ...fill(said(), r).values, who: { type: 'list' as const, optionId: 'almacen' } } };
    expect(marks(s, r).missing).toEqual([]);
  });

  it('con la ficha de quien la dio, la pone', () => {
    const r = reading({ contact: true });
    expect(marks(fill(said(), r), r).read).toContain('field:who');
  });

  it('una de consumo no trae la fecha: queda vacía y hace falta para guardar', () => {
    const r = reading({ date: null, warnings: ['date_missing', 'no_credit'], voucher: 'E320000000009' });
    const s = fill(said(), r);
    expect(s.date).toBe('');
    expect(marks(s, r).missing).toEqual(['date', 'description', 'field:who']);
    expect(validateEntry(s, 1_180_000, fields)).toEqual(['date']);
    expect(buildTxDraft(s, 1_180_000, fields)).toBeNull();
    // Si ya se había elegido otro día, ese vale.
    expect(fill(said({ date: '2026-11-20' }), r).date).toBe('2026-11-20');
  });

  it('lo escrito antes manda, y se dice en qué no coincide', () => {
    const r = reading();
    const mine = said({ expr: '500', date: '2026-11-20', description: 'Gomas' });
    const s = fill(mine, r);
    expect(s).toMatchObject({ expr: '500', date: '2026-11-20', description: 'Gomas' });
    expect(marks(s, r).other).toEqual(['amount', 'date']);
    expect(fill(s, r, true)).toMatchObject({ expr: '11800', date: '2026-11-05', description: 'Gomas' });
  });

  it('una venta mía pasa a entrada y suelta la categoría de gasto; sin mi RNC no se adivina', () => {
    const luz = said({ values: { cat: { type: 'list', optionId: 'luz' } } });
    expect(fill(luz, reading({ kind: 'income' }))).toMatchObject({ kind: 'income' });
    expect(fill(luz, reading({ kind: 'income' })).values['cat']).toBeUndefined();
    const entrada = said({ kind: 'income', values: { cat: { type: 'list', optionId: 'ventas' } } });
    expect(fill(entrada, reading({ warnings: ['own_unknown'] }))).toMatchObject({ kind: 'income', values: { cat: { optionId: 'ventas' } } });
  });

  it('en un libro en otra moneda no pone el total, pero lo dice: son pesos', () => {
    const usd = { code: 'USD', minorDigits: 2 };
    const s = fillInvoice(said(), reading(), { fields, currency: usd, openedOn: TODAY });
    expect(s.expr).toBe('');
    // El QR sí trae el total: no puede salir entre lo que falta.
    const m = invoiceMarks(s, reading(), { fields, currency: usd, taxes: false });
    expect(m.missing).not.toContain('amount');
    expect(m.pesos).toBe(1_180_000);
    expect(invoiceMarks({ ...s, expr: '200' }, reading(), { fields, currency: usd, taxes: false }).other).toEqual([]);
  });

  it('la fecha de un mes cerrado no entra, ni forzando, ni cuenta como distinta', () => {
    const r = reading();
    const ctx = { fields, currency, closedThrough: '2026-11-30' };
    const s = fillInvoice(said(), r, { ...ctx, openedOn: TODAY });
    expect(s).toMatchObject({ expr: '11800', date: TODAY });
    expect(fillInvoice(s, r, { ...ctx, openedOn: TODAY, force: true }).date).toBe(TODAY);
    const m = invoiceMarks(s, r, { ...ctx, taxes: true });
    expect([...m.read, ...m.other, ...m.missing]).not.toContain('date');
  });

  it('anotada otra vez, lo demás entra pero el número no', () => {
    const s = fillInvoice(said(), reading({ contact: true }), { fields, currency, openedOn: TODAY, again: true });
    expect(s).toMatchObject({ expr: '11800', date: '2026-11-05', values: { who: { type: 'list', optionId: 'almacen' } } });
    expect(s.values['ref']).toBeUndefined();
  });

  it('al quitar la foto se va lo que puso y queda lo escrito', () => {
    const before = said();
    const after = fill(before, reading());
    expect(unfill({ ...after, description: 'Gomas' }, before, after)).toEqual(said({ description: 'Gomas' }));
  });
});
