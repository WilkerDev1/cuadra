import { describe, expect, it } from 'vitest';
import type { EcfReading, PdfText } from '../../../core';
import { COL_AMOUNT, COL_DATE, COL_DESCRIPTION } from './grid';
import { fillReceipt, pdfLines } from './receipt';
import { COL_KIND, type ListField } from './sheet';

const reading = (more: Record<string, unknown> = {}, draft: Record<string, unknown> = {}): EcfReading =>
  ({ kind: 'expense', amountMinor: 118_000, contact: { id: 'alm', name: 'Almacenes' }, known: null, candidates: [], draft: { voucher: 'E310000000012', date: '2026-12-20', warnings: [], vatMinor: 0, ...draft }, ...more }) as unknown as EcfReading;
const fields = [
  { id: 'per', label: 'Persona', role: 'contact', type: 'list', active: true, options: [{ id: 'alm', label: 'Almacenes' }] },
  { id: 'ref', label: 'Referencia', role: 'reference', type: 'text', active: true, options: [] },
] as unknown as ListField[];
const ctx = { fields, currency: { code: 'DOP', minorDigits: 2 }, date: '2026-12-24', money: (m: number) => (m / 100).toFixed(2) };

describe('la factura de una foto en su fila', () => {
  it('pone lo que trae y deja el concepto por escribir', () => {
    expect(fillReceipt({ id: 'a', cells: { [COL_KIND]: 'income' }, photo: 'f' }, reading(), ctx).cells).toEqual({ [COL_KIND]: 'expense', [COL_AMOUNT]: '1180.00', [COL_DATE]: '20/12/2026', per: 'Almacenes', ref: 'E310000000012' });
  });
  it('no pisa lo escrito, no repite la fecha de todas y no usa la de un mes cerrado', () => {
    const row = { id: 'a', cells: { [COL_AMOUNT]: '900', [COL_DESCRIPTION]: 'Arroz' } };
    expect(fillReceipt(row, reading({}, { date: '2026-12-24' }), ctx).cells).toMatchObject({ [COL_AMOUNT]: '900', [COL_DESCRIPTION]: 'Arroz' });
    expect(fillReceipt(row, reading({}, { date: '2026-12-24' }), ctx).cells[COL_DATE]).toBeUndefined();
    expect(fillReceipt(row, reading(), { ...ctx, closedThrough: '2026-12-31' }).cells[COL_DATE]).toBeUndefined();
  });
  it('sin saber de quién es el libro no cambia el tipo; en otra moneda no pone el total', () => {
    const r = fillReceipt({ id: 'a', cells: { [COL_KIND]: 'income' } }, reading({}, { warnings: ['own_unknown'] }), { ...ctx, currency: { code: 'USD', minorDigits: 2 } });
    expect(r.cells[COL_KIND]).toBe('income');
    expect(r.cells[COL_AMOUNT]).toBeUndefined();
  });
});

it('un PDF se lee por renglones, con hueco entre columnas', () => {
  const at = (text: string, x: number, y: number, width: number): PdfText => ({ text, x, y, width, height: 10 });
  expect(pdfLines([[at('350.00', 200, 21, 30), at('Hielo', 10, 20, 25), at('nevera', 38, 20.4, 30), at('Pan', 10, 40, 15)], [at('Fin', 10, 5, 15)]])).toBe('Hielo nevera   350.00\nPan\nFin');
});
