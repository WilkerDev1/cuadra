import { describe, expect, it } from 'vitest';
import type { InvoiceSummary, WaitingInvoice } from '../../../core';
import { invoiceSheet } from '../components/InvoiceTable';
import { daysToPay, filterOf, groupInvoices, INVOICE_VIEWS, viewOf, WAIT_BINS, waitLine, type InvoiceView } from './invoices';

const inv = (id: string, over: Partial<InvoiceSummary>) => ({ id, kind: 'invoice', state: 'open', issueDate: '2026-12-01', dueDate: null, paidDate: null, ...over }) as InvoiceSummary;
const wait = (id: string, days: number) => ({ id, days, overdue: false }) as WaitingInvoice;
const paid = (days: number[], typicalDays: number | null = null) => ({ since: '2025-12-25', count: days.length, totalMinor: 0, days, typicalDays });

describe('lo que se mira en Facturas', () => {
  it('cada vista vuelve de su dirección, y lo desconocido es todo', () => {
    for (const v of Object.keys(INVOICE_VIEWS) as InvoiceView[]) expect(viewOf(INVOICE_VIEWS[v])).toBe(v);
    expect(viewOf('otra')).toBe('all');
  });

  it('vencidas y a tiempo se reparten justo lo que está por cobrar', () => {
    const states = (v: InvoiceView) => [...(filterOf(v, null).states ?? [])].sort();
    expect([...states('overdue'), ...states('onTime')].sort()).toEqual(states('waiting'));
  });

  it('cobradas cuenta desde el mismo día que su cifra', () => {
    expect(filterOf('paid', '2025-12-25')).toEqual({ kinds: ['invoice'], states: ['paid'], from: '2025-12-25' });
  });

  it('agrupa por lo que hay que hacer, y lo que espera va por su fecha', () => {
    const groups = groupInvoices([
      inv('cobrada', { state: 'paid' }), inv('sin-fecha', {}), inv('tarde', { dueDate: '2027-01-13' }), inv('parte', { state: 'partial', dueDate: '2027-01-04' }),
      inv('vencida', { state: 'overdue', dueDate: '2026-12-09' }), inv('nota', { kind: 'credit_note' }), inv('cotizada', { kind: 'quote' }), inv('borrador', { state: 'draft' }),
    ]);
    expect(groups.map((g) => [g.id, g.items.map((i) => i.id)])).toEqual([
      ['draft', ['borrador']], ['overdue', ['vencida']], ['waiting', ['parte', 'tarde', 'sin-fecha']], ['valid', ['cotizada']], ['paid', ['cobrada']], ['rest', ['nota']],
    ]);
  });

  it('cuenta los días hasta cobrarla', () => {
    expect(daysToPay({ issueDate: '2026-11-20', paidDate: '2026-12-14' })).toBe(24);
    expect(daysToPay({ issueDate: '2026-11-20', paidDate: null })).toBeNull();
  });
});

describe('la tabla exportada', () => {
  const page = [
    inv('a', { number: 6, contact: { id: 'c', name: 'Clínica Vida Plena' }, fiscalNumber: 'B0100009006', description: 'Rótulo', state: 'partial', dueDate: '2027-01-04', taxMinor: 0, totalMinor: 7_200_000, pendingMinor: 4_200_000 }),
    inv('n', { kind: 'credit_note', number: 1, contact: null, fiscalNumber: null, description: 'Devolución', taxMinor: 180, totalMinor: 1_180, pendingMinor: 0 }),
  ];
  it('lleva una columna por dato, y la nota de crédito resta', () => {
    const sheet = invoiceSheet(page, false, undefined);
    for (const row of sheet.rows) expect(row).toHaveLength(sheet.columns.length);
    const at = (key: string) => sheet.rows.map((r) => r[sheet.columns.findIndex((c) => c.key === key)]);
    expect(at('ncf')).toEqual(['B0100009006', '']);
    expect(at('total')).toEqual([7_200_000, -1_180]);
    expect(at('left')).toEqual([4_200_000, 0]);
  });
  it('una cotización no tiene nada por cobrar: esas columnas no salen', () => {
    const sheet = invoiceSheet(page, true, undefined);
    expect(sheet.columns.map((c) => c.key)).not.toContain('left');
    for (const row of sheet.rows) expect(row).toHaveLength(sheet.columns.length);
  });
});

describe('el dibujo de la espera', () => {
  it('pone cada factura en sus días, y las cobradas en los suyos', () => {
    const line = waitLine({ waiting: [wait('a', 45), wait('b', 10), wait('c', 0)], paid: paid([24, 28], 24) });
    expect(line.step).toBe(5);
    expect(line.bins).toHaveLength(WAIT_BINS);
    expect(line.bins.flatMap((b) => b.waiting.map((w) => [b.from, w.id]))).toEqual([[0, 'c'], [10, 'b'], [45, 'a']]);
    expect(line.bins.filter((b) => b.paid > 0).map((b) => [b.from, b.paid])).toEqual([[20, 1], [25, 1]]);
    expect(line.typical).toBe(4);
  });

  it('se estira cuando algo lleva mucho esperando, y no pierde ninguna', () => {
    expect(waitLine({ waiting: [wait('a', 60)], paid: paid([]) }).step).toBe(10);
    const line = waitLine({ waiting: [wait('a', 900), wait('b', 340)], paid: paid([]) });
    expect(line.step).toBe(30);
    expect(line.bins.at(-1)!.waiting.map((w) => w.id)).toEqual(['a', 'b']);
    expect(line.typical).toBeNull();
  });
});
