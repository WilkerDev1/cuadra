import { describe, expect, it } from 'vitest';
import { denominationsOf, Money, type CashDay } from '../../../core';
import { amountText, dayLines, emptyDraft, keepText, pieceText, quantityOf, readDraft, stepQuantity, takeOf } from './count';

const currency = { code: 'DOP', minorDigits: 2 as const };
const pieces = denominationsOf(currency);
const parse = (s: string) => Money.parse(s, { locale: 'es-DO', currency });

describe('lo que se va contando', () => {
  it('por piezas: suma y se guarda el desglose, sin las que están en blanco', () => {
    const draft = { ...emptyDraft('2026-12-23', pieces), pieces: { '100000': '3', '50000': '', '2500': '4', '100': '0' } };
    expect(readDraft(draft, pieces, parse)).toEqual({ countedMinor: 310_000, breakdown: [{ valueMinor: 100_000, quantity: 3 }, { valueMinor: 2_500, quantity: 4 }], error: null });
  });

  it('nada escrito no es cero: hay que decirlo', () => {
    expect(readDraft(emptyDraft('2026-12-23', pieces), pieces, parse)).toEqual({ countedMinor: null, breakdown: null, error: 'empty' });
    expect(readDraft({ ...emptyDraft('2026-12-23', pieces), pieces: { '100': '0' } }, pieces, parse)).toMatchObject({ countedMinor: 0, error: null });
  });

  it('solo el total: se lee con el formato elegido y dice qué está mal', () => {
    const total = (text: string) => readDraft({ ...emptyDraft('2026-12-23', pieces), by: 'total', total: text }, pieces, parse);
    expect(total('12,415.50')).toEqual({ countedMinor: 1_241_550, breakdown: null, error: null });
    expect(total('0')).toMatchObject({ countedMinor: 0, error: null });
    expect(total(' ')).toMatchObject({ countedMinor: null, error: 'empty' });
    expect(total('doce')).toMatchObject({ countedMinor: null, error: 'not_a_number' });
  });

  it('una moneda sin lista de piezas empieza por el total', () => {
    expect(emptyDraft('2026-12-23', null).by).toBe('total');
    expect(emptyDraft('2026-12-23', pieces).by).toBe('pieces');
  });

  it('una cantidad son solo cifras; + y − no bajan de cero', () => {
    expect(['12', ' 7 ', '1a2', '', '-3', '9999999'].map(quantityOf)).toEqual([12, 7, 12, 0, 3, 99_999]);
    expect([stepQuantity('', 1), stepQuantity('1', -1), stepQuantity('', -1), stepQuantity('9', 1)]).toEqual(['1', '0', '0', '10']);
  });
});

describe('la cuenta de la venta del día', () => {
  const day: CashDay = {
    from: '2026-12-23', through: '2026-12-23', saleMinor: 800_000, totalSaleMinor: 810_000, startedMinor: 200_000, soldMinor: 10_000, soldCount: 1,
    collectedMinor: 50_000, otherInMinor: 3_000, outMinor: 150_000, movedMinor: 60_000,
    ids: { sold: ['v'], collected: ['c'], other: null, out: ['s'], moved: null }, usual: true,
  };
  it('las líneas suman lo vendido, y cada una sabe qué movimientos la forman', () => {
    const lines = dayLines(day, 853_000);
    expect(lines.map((l) => `${l.code} ${l.amountMinor}`)).toEqual(['counted 853000', 'out 150000', 'moved 60000', 'started -200000', 'collected -50000', 'other -3000']);
    expect(lines.reduce((sum, l) => sum + l.amountMinor, 0)).toBe(day.totalSaleMinor);
    expect(lines.map((l) => l.ids)).toEqual([null, ['s'], null, null, ['c'], null]);
  });
  it('lo que es cero no se dice', () => {
    expect(dayLines({ ...day, collectedMinor: 0, otherInMinor: 0, outMinor: 0, movedMinor: 0, startedMinor: 0 }, 810_000).map((l) => l.code)).toEqual(['counted']);
  });
});

describe('llevar al banco', () => {
  it('se lleva lo contado menos lo que se queda', () => {
    expect(takeOf(853_000, '1,530.00', parse)).toEqual({ keepMinor: 153_000, takeMinor: 700_000, error: null });
    expect(takeOf(853_000, '', parse)).toEqual({ keepMinor: 0, takeMinor: 853_000, error: null });
    expect(takeOf(853_000, '8,530', parse)).toMatchObject({ takeMinor: 0, error: 'nothing' });
    expect(takeOf(853_000, '9,000', parse)).toMatchObject({ takeMinor: 0, error: 'nothing' });
    expect(takeOf(853_000, 'x', parse)).toMatchObject({ takeMinor: 0, error: 'not_a_number' });
  });
  it('propone el fondo de la última vez, escrito como se lee', () => {
    expect(keepText(153_000, currency, 'es-DO')).toBe('1,530.00');
    expect(keepText(null, currency, 'es-DO')).toBe('');
    expect(amountText(0, currency, 'es-DO')).toBe('0.00');
  });
});

it('una pieza se nombra por su valor, sin ceros de más', () => {
  expect(pieceText({ kind: 'bill', valueMinor: 200_000 }, currency, 'es-DO')).toBe('2,000');
  expect(pieceText({ kind: 'coin', valueMinor: 2_500 }, currency, 'es-DO')).toBe('25');
  expect(pieceText({ kind: 'coin', valueMinor: 25 }, currency, 'es-DO')).toBe('0.25');
  expect(pieceText({ kind: 'bill', valueMinor: 5_000 }, { code: 'CLP', minorDigits: 0 }, 'es-DO')).toBe('5,000');
});
