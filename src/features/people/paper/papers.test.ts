import { describe, expect, it } from 'vitest';
import { textWidth } from '../../../app/paper/metrics';
import { PAGE, type Mark, type Paper } from '../../../app/paper/paper';
import { computeLine, paperOf, type Contact, type ContactStatement, type Currency, type InvoiceDocument, type Issuer, type PaperInput } from '../../../core';
import { t } from '../../../i18n';
import { setAmountsHidden } from '../../../ui/domain/hidden';
import { invoicePaper } from './invoicePaper';
import { BOTTOM, MARGIN, paperWords, type PaperWords } from './sheet';
import { statementPaper } from './statementPaper';

const dop: Currency = { code: 'DOP', symbol: 'RD$', minorDigits: 2 } as Currency;
const plain = (m: number) => new Intl.NumberFormat('es-DO', { minimumFractionDigits: 2 }).format(m / 100);
const words: PaperWords = { t, plain, money: (m) => `RD$${plain(m)}`, date: (d) => d.split('-').toReversed().join('/') };
const issuer: Issuer = { name: 'Taller Los Mina', legalName: '', taxId: '131246796', address: 'Calle 4 n.º 12', phone: '809-555-0134', email: '', footer: 'Gracias por su compra.', logoDataUrl: null, electronic: false };
const contact = { name: 'Inversiones Doña Juana', legalName: '', taxId: { kind: 'rnc', value: '101010632' }, address: '', phone: '', email: '' } as unknown as Contact;
const taxes = new Map([['itbis', { name: 'ITBIS 18 %', rateBp: 1800, sortOrder: 0 }]]);
const lines = (n: number) => Array.from({ length: n }, (_, i) => computeLine({ description: `Tomacorriente doble con placa y tornillos, pieza ${i + 1}`, quantityMilli: 2000, unitPriceMinor: 125_000_00, taxId: 'itbis' }, 1800));
const doc = (x: Partial<PaperInput>): InvoiceDocument =>
  paperOf({ id: 'f', kind: 'invoice', number: 43, state: 'open', issueDate: '2026-12-23', dueDate: '2027-01-22', issuer, contact, currency: dop, lines: lines(2), taxes, fiscalNumber: null, notes: '', ...x });

const texts = (p: Paper) => p.pages.flat().flatMap((m) => (m.type === 'text' ? [m.text] : []));
const box = (m: Mark): [number, number] => (m.type === 'text' ? (m.align === 'end' ? [m.x - textWidth(m.text, m.size, m.bold), m.x] : [m.x, m.x + textWidth(m.text, m.size, m.bold)]) : m.type === 'rule' ? [m.x1, m.x2] : [m.x, m.x + m.width]);
/** Nada se sale de la hoja, y en la misma línea nada pisa a lo de al lado. */
function fits(p: Paper): void {
  for (const page of p.pages) {
    for (const m of page) {
      const [a, b] = box(m);
      expect(a, JSON.stringify(m)).toBeGreaterThanOrEqual(MARGIN - 1);
      expect(b, JSON.stringify(m)).toBeLessThanOrEqual(PAGE.width - MARGIN + 1);
      expect(m.y).toBeLessThan(PAGE.height - 20);
    }
    const written = page.filter((m) => m.type === 'text' && m.text !== '');
    for (const m of written) for (const o of written) {
      if (m === o || m.y !== o.y) continue;
      const [a, b] = box(m);
      const [c, d] = box(o);
      expect(b <= c + 0.5 || d <= a + 0.5, `${JSON.stringify(m)} pisa ${JSON.stringify(o)}`).toBe(true);
    }
  }
}

describe('el papel de una factura', () => {
  it('sin comprobante no dice en ningún sitio que lo sea', () => {
    const p = invoicePaper(doc({}), words);
    expect(texts(p).join(' ')).not.toMatch(/NCF|comprobante|fiscal/i);
    expect(p.title).toBe('Factura n.º 43');
    fits(p);
  });

  it('escondidos, los montos se tapan en el papel de la pantalla y no en el que se entrega', () => {
    const figure = /\d[.,]\d{2}$/;
    const seen = invoicePaper(doc({}), paperWords(t, dop, true));
    expect(texts(seen).filter((x) => figure.test(x))).toEqual([]);
    expect(texts(seen)).toContain('RD$••••');
    fits(seen);
    setAmountsHidden(true);
    try {
      expect(texts(invoicePaper(doc({}), paperWords(t, dop)))).toContain('RD$590,000.00');
    } finally {
      setAmountsHidden(false);
    }
  });

  it('con comprobante lleva su número', () => {
    expect(texts(invoicePaper(doc({ fiscalNumber: 'B0100000042' }), words))).toEqual(expect.arrayContaining(['NCF', 'B0100000042']));
  });

  it('las columnas suman lo que dice el total, con montos de nueve cifras', () => {
    const d = doc({ lines: lines(3) });
    const said = texts(invoicePaper(d, words));
    expect(said).toContain(plain(d.totals.subtotalMinor));
    expect(said.filter((x) => x === `RD$${plain(d.totals.totalMinor)}`)).toHaveLength(2);
    fits(invoicePaper(d, words));
  });

  it('una larga sigue en otra hoja, con su cabecera, y dice qué hoja es', () => {
    const p = invoicePaper(doc({ lines: lines(48), notes: 'Garantía de 90 días.\n'.repeat(6) }), words);
    expect(p.pages.length).toBeGreaterThan(1);
    // La última puede llevar solo el total; las que traen renglones llevan su cabecera.
    const withRows = p.pages.filter((m) => m.some((x) => x.type === 'text' && x.text.startsWith('Tomacorriente')));
    expect(withRows.length).toBeGreaterThan(1);
    expect(texts(p).filter((x) => x === 'Descripción')).toHaveLength(withRows.length);
    expect(texts(p)).toContain(`1 de ${p.pages.length}`);
    for (const page of p.pages) for (const m of page) if (m.type === 'rule') expect(m.y).toBeLessThan(BOTTOM + 40);
    fits(p);
  });

  it('cobrada en parte dice lo que falta arriba y abajo', () => {
    const said = texts(invoicePaper(doc({ state: 'partial', paidMinor: 100_00, pendingMinor: 589_900_00 }), words));
    expect(said.filter((x) => x === 'RD$589,900.00')).toHaveLength(2);
  });

  it('nombres larguísimos se parten en renglones', () => {
    const long = 'Cooperativa de Ahorro, Crédito y Servicios Múltiples de los Comerciantes Detallistas del Gran Santo Domingo Este';
    fits(invoicePaper(doc({ issuer: { ...issuer, name: long, address: long }, contact: { ...contact, name: long, legalName: `${long}, S. A.` } }), words));
  });
});

describe('el estado de cuenta', () => {
  const s = {
    contact, issuer, currency: dop, side: 'owed', from: null, to: '2026-12-23', openingMinor: 0, closingMinor: 1_650_00, pending: [],
    lines: [
      { date: '2026-12-01', what: 'charge', number: null, note: 'Compra del mes con arroz, aceite, habichuelas, café y todo lo del desayuno', chargeMinor: 2_000_00, paymentMinor: 0, balanceMinor: 2_000_00 },
      { date: '2026-12-15', what: 'payment', number: null, note: '', chargeMinor: 0, paymentMinor: 350_00, balanceMinor: 1_650_00 },
    ],
  } as unknown as ContactStatement;

  it('termina en lo mismo que dice arriba', () => {
    const p = statementPaper(s, words);
    expect(texts(p)).toEqual(expect.arrayContaining(['Pendiente', 'RD$1,650.00', '1,650.00', 'Pago']));
    fits(p);
  });

  it('a favor lo dice sin signo', () => {
    const said = texts(statementPaper({ ...s, closingMinor: -50_00 }, words));
    expect(said).toEqual(expect.arrayContaining(['A favor', 'RD$50.00']));
  });
});
