import { describe, expect, it } from 'vitest';
import type { EcfReading, Field, FieldOption, PaperReading } from '../../../core';
import { buildTxDraft, validateEntry, type EntryState } from './entry';
import { fillInvoice, invoiceMarks, paperTaxes, withPaperTaxes, newContactName } from './invoice';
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
    expect(marks(s, r)).toEqual({ read: new Set(['amount', 'date', 'field:ref']), fromPdf: new Set(), missing: ['description', 'field:who', 'taxes'], other: [], pesos: null, turn: null });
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

  it('una venta mía pasa a entrada y suelta la categoría de gasto', () => {
    const luz = said({ values: { cat: { type: 'list', optionId: 'luz' } } });
    expect(fill(luz, reading({ kind: 'income' }))).toMatchObject({ kind: 'income' });
    expect(fill(luz, reading({ kind: 'income' })).values['cat']).toBeUndefined();
  });

  it('sin mi RNC vale lo que dijo la persona; si no dijo nada es una compra, no el tipo que más se anota', () => {
    const r = reading({ warnings: ['own_unknown'] });
    const usual = said({ kind: 'income', values: { cat: { type: 'list', optionId: 'ventas' } } });
    const bought = fill(usual, r);
    expect(bought.kind).toBe('expense');
    expect(bought.values['cat']).toBeUndefined();
    expect(fillInvoice(usual, r, { fields, currency, openedOn: TODAY, kindSaid: true })).toMatchObject({ kind: 'income', values: { cat: { optionId: 'ventas' } } });
    // Lo dicho solo vale si el papel no lo sabe.
    expect(fillInvoice(usual, reading(), { fields, currency, openedOn: TODAY, kindSaid: true }).kind).toBe('expense');
  });

  it('el tipo que la persona tocó manda, aunque el papel sea del otro: entran el monto y la fecha, no su número ni de quién es', () => {
    const r = reading({ contact: true });
    const sold = said({ kind: 'income', values: { cat: { type: 'list', optionId: 'ventas' } } });
    const after = fillInvoice(sold, r, { fields, currency, openedOn: TODAY, kindSaid: true, kindTouched: true });
    expect(after).toMatchObject({ kind: 'income', expr: '11800', date: '2026-11-05', values: { cat: { optionId: 'ventas' } } });
    expect(after.values['ref']).toBeUndefined();
    expect(after.values['who']).toBeUndefined();
    expect(after.taxes).toBeUndefined();
    expect(marks(after, r).turn).toBe('expense');
  });

  it('puesto en el otro sentido dice de qué es el papel y no ofrece su número', () => {
    const r = reading({ contact: true });
    const turned = { ...fill(said(), r), kind: 'income' as const, values: {} };
    expect(marks(turned, r)).toMatchObject({ turn: 'expense', other: [], missing: ['description'], read: new Set(['amount', 'date']) });
    // Sin mi RNC no se sabe: no hay nada que decir de su tipo.
    expect(marks(turned, reading({ warnings: ['own_unknown'] })).turn).toBeNull();
  });

  it('otra anotación de una factura repetida no discute el número que dejó fuera', () => {
    const r = reading();
    const s = fillInvoice(said(), r, { fields, currency, openedOn: TODAY, again: true });
    expect(s.values['ref']).toBeUndefined();
    const m = invoiceMarks(s, r, { fields, currency, taxes: false, again: true });
    expect(m.other).toEqual([]);
    expect(m.missing).not.toContain('field:ref');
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

describe('una factura en PDF trae además lo que dice su texto', () => {
  const rule = (id: string, rateBp: number) => ({ id, kind: 'vat' as const, rateBp, appliesTo: 'both' as const, active: true, from: null, to: null, key: id, name: id, sortOrder: rateBp, workspaceId: 'ws' });
  const taxRules = [rule('itbis', 1800), rule('reducido', 1600)];
  const person = (id: string, label: string) => ({ ...opt(id, 'who'), label });
  const known = [field('who', 'contact', 'list', [person('almacen', 'Almacén Ficticio'), person('otro', 'Colmado de Prueba')]), field('ref', 'reference', 'text')];
  const paper = (extra: Partial<PaperReading['paper'] & object> = {}, o: Parameters<typeof reading>[0] = {}): PaperReading => ({ ...reading(o), paper: { name: 'Almacén Ficticio, S.R.L.', date: null, vat: [{ rateBp: 1800, baseMinor: 1_000_000, amountMinor: 180_000 }], tipMinor: null, ...extra } });
  const ctx = { fields: known, currency, openedOn: TODAY, taxRules };
  const marked = (s: EntryState, r: PaperReading, fields = known) => invoiceMarks(s, r, { fields, currency, taxRules, taxes: true });

  it('la ficha que ya se llama así y el ITBIS del papel, dichos como del PDF', () => {
    const r = paper();
    const s = fillInvoice(said(), r, ctx);
    expect(s).toMatchObject({ values: { who: { type: 'list', optionId: 'almacen' } }, taxes: ['itbis'], description: '' });
    const m = marked(s, r);
    expect(m.fromPdf).toEqual(new Set(['field:who', 'taxes']));
    expect(m.read).toContain('field:ref');
    expect(m.missing).toEqual(['description']);
  });

  it('un nombre sin ficha se ofrece crear: no se dice que no se leyó', () => {
    const r = paper({ name: 'Ferretería Inventada' });
    const s = fillInvoice(said(), r, ctx);
    expect(s.values['who']).toBeUndefined();
    expect(newContactName(r, known)).toBe('Ferretería Inventada');
    expect(marked(s, r).missing).not.toContain('field:who');
    // Sin nombre leído, sí falta.
    expect(marked(s, paper({ name: null })).missing).toContain('field:who');
  });

  it('dos fichas que se llaman igual, ninguna: queda por elegir y no se crea otra', () => {
    const twins = [field('who', 'contact', 'list', [person('a', 'Almacén Ficticio'), person('b', 'ALMACEN FICTICIO SRL')])];
    const s = fillInvoice(said(), paper(), { ...ctx, fields: twins });
    expect(s.values['who']).toBeUndefined();
    expect(newContactName(paper(), twins)).toBeNull();
    expect(marked(s, paper(), twins).missing).toContain('field:who');
  });

  it('sin dónde apuntar a la persona, el nombre va de concepto y no pisa uno escrito', () => {
    const bare = [field('ref', 'reference', 'text')];
    const s = fillInvoice(said(), paper(), { ...ctx, fields: bare });
    expect(s.description).toBe('Almacén Ficticio, S.R.L.');
    expect(marked(s, paper(), bare).fromPdf).toContain('description');
    const mine = fillInvoice(said({ description: 'Gomas' }), paper(), { ...ctx, fields: bare });
    expect(mine.description).toBe('Gomas');
    expect(marked(mine, paper(), bare).other).toEqual([]);
  });

  it('el movimiento lleva los montos del papel mientras sigan siendo los suyos', () => {
    const rules = paperTaxes(paper({ vat: [{ rateBp: 1800, baseMinor: 900_000, amountMinor: 162_000 }] }), taxRules, 'expense', TODAY)!;
    const draft = buildTxDraft(said({ expr: '11800', taxes: ['itbis'] }), 1_180_000, known)!;
    expect(withPaperTaxes(draft, rules).taxes).toEqual([{ taxId: 'itbis', baseMinor: 900_000, amountMinor: 162_000 }]);
    // Con otro monto, u otros impuestos marcados, se calcula como siempre.
    expect(withPaperTaxes({ ...draft, amountMinor: 500 }, rules).taxes).toEqual([{ taxId: 'itbis' }]);
    expect(withPaperTaxes({ ...draft, taxes: [{ taxId: 'itbis' }, { taxId: 'retencion' }] }, rules).taxes).toHaveLength(2);
  });

  it('si el papel dice que no lleva, no se le pone ninguno; si el libro no tiene la tasa, queda por marcar', () => {
    expect(fillInvoice(said(), paper({ vat: [] }), ctx).taxes).toEqual([]);
    const only16 = { ...ctx, taxRules: [taxRules[1]!] };
    const s = fillInvoice(said(), paper(), only16);
    expect(s.taxes).toBeUndefined();
    expect(marked(s, paper()).missing).toContain('taxes');
    // Con la duda del papel, lo mismo que con la foto.
    expect(fillInvoice(said(), paper({ vat: null }), ctx).taxes).toBeUndefined();
  });

  it('al quitar el papel se van también los impuestos que puso', () => {
    const before = said();
    const after = fillInvoice(before, paper(), ctx);
    expect(unfill(after, before, after)).toEqual(before);
    expect(unfill({ ...after, taxes: ['reducido'] }, before, after).taxes).toEqual(['reducido']);
  });
});
