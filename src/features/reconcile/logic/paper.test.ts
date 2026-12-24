import { describe, expect, it } from 'vitest';
import { textWidth } from '../../../app/paper/metrics';
import { PAGE, type Paper } from '../../../app/paper/paper';
import { MARGIN, type PaperWords } from '../../../app/paper/sheet';
import type { Currency, Issuer, StatementLineView, StatementMovement, StatementView } from '../../../core';
import { t } from '../../../i18n';
import { doneGroups, donePaper, doneSheets } from './paper';

const dop = { code: 'DOP', symbol: 'RD$', minorDigits: 2 } as Currency;
const plain = (m: number) => new Intl.NumberFormat('es-DO', { minimumFractionDigits: 2 }).format(m / 100);
const words: PaperWords = { t, plain, money: (m) => `RD$${plain(m)}`, date: (d) => d.split('-').toReversed().join('/') };
const issuer: Issuer = { name: 'Taller Los Mina', legalName: '', taxId: '', address: 'Calle 4 n.º 12', phone: '', email: '', footer: '', logoDataUrl: null, electronic: false };

const move = (id: string, more: Partial<StatementMovement> = {}): StatementMovement => ({ id, seq: 1, date: '2026-11-10', kind: 'expense', description: id, amountMinor: -10_000, voided: false, ...more });
const line = (id: string, more: Partial<StatementLineView> = {}): StatementLineView => ({
  id, ord: 1, date: '2026-11-10', description: id, reference: '', amountMinor: -10_000, state: 'matched', movements: [move(`libro ${id}`)], groupLineIds: [], auto: true, ignoredReason: null, proposal: null, near: null, ...more,
});
const view = (more: Partial<StatementView> = {}): StatementView =>
  ({
    accountName: 'Banco Popular',
    statement: { id: 's', throughDate: '2026-11-30', fromDate: '2026-11-01', closingMinor: 38_226_890 },
    lines: [line('LUZ'), line('CARGO', { state: 'ignored', movements: [], ignoredReason: 'El banco la devolvió' })],
    marked: [move('Cheque 12'), move('Anulado', { voided: true })],
    ...more,
  }) as StatementView;
const texts = (p: Paper) => p.pages.flat().flatMap((m) => (m.type === 'text' ? [m.text] : []));

const later = (d: string) => `anotado el ${d}`;

describe('lo que queda de una conciliación terminada', () => {
  it('lo anotado después de la fecha lo dice en su pareja', () => {
    const after = line('LUZ', { movements: [move('libro LUZ', { date: '2026-12-01' })] });
    expect(doneGroups(view({ lines: [after], marked: [] }), later)[0]!.rows[0]!.book).toBe('libro LUZ · anotado el 2026-12-01');
  });

  it('cada línea con lo suyo: su pareja, o por qué quedó fuera; lo anulado no sale', () => {
    expect(doneGroups(view(), later)).toEqual([
      { id: 'pairs', rows: [{ date: '2026-11-10', bank: 'LUZ', book: 'libro LUZ', amountMinor: -10_000 }] },
      { id: 'byHand', rows: [{ date: '2026-11-10', bank: '', book: 'Cheque 12', amountMinor: -10_000 }] },
      { id: 'ignored', rows: [{ date: '2026-11-10', bank: 'CARGO', book: 'El banco la devolvió', amountMinor: -10_000 }] },
    ]);
  });

  it('la hoja de cálculo lleva las mismas filas que el papel', () => {
    const [sheet] = doneSheets(view(), dop, t);
    expect(sheet!.rows.map((r) => r.slice(2))).toEqual(doneGroups(view(), later).flatMap((g) => g.rows.map((r) => [r.bank, r.book, r.amountMinor])));
    expect(sheet!.rows.every((r) => r.length === sheet!.columns.length)).toBe(true);
  });

  it('el papel dice la cuenta, hasta cuándo y el saldo; en una tarjeta, lo que se debe', () => {
    expect(texts(donePaper(view(), issuer, false, words))).toEqual(expect.arrayContaining(['Banco Popular', '30/11/2026', 'RD$382,268.90', 'Saldo del banco', 'El banco la devolvió']));
    const card = texts(donePaper(view({ statement: { ...view().statement, closingMinor: -2_850_000 } }), issuer, true, words));
    expect(card).toContain('RD$28,500.00');
    expect(card).not.toContain('Saldo del banco');
  });

  it('con mucho sigue en otras hojas y nada se sale', () => {
    const long = 'TRANSFERENCIA INTERBANCARIA RECIBIDA DE DISTRIBUIDORA DE ALIMENTOS Y PROVISIONES DEL ESTE REF 0000123456789';
    const p = donePaper(view({ lines: Array.from({ length: 120 }, (_, i) => line(`${long} ${i}`, { amountMinor: -99_999_999_999 })) }), issuer, false, words);
    expect(p.pages.length).toBeGreaterThan(3);
    for (const m of p.pages.flat()) {
      if (m.type !== 'text') continue;
      const width = textWidth(m.text, m.size, m.bold);
      const start = m.align === 'end' ? m.x - width : m.x;
      expect(start, m.text).toBeGreaterThanOrEqual(MARGIN - 1);
      expect(start + width, m.text).toBeLessThanOrEqual(PAGE.width - MARGIN + 1);
      expect(m.y).toBeLessThan(PAGE.height - 20);
    }
  });
});
