// El Excel de trabajo de un mes fiscal (ARCHITECTURE.md 3.16): lo que se copia en la Oficina Virtual y con qué se
// comprueba. No es ningún formulario oficial: los nombres de las casillas son cortos y nuestros, y manda su número.
import type { SheetBox } from '../fiscal/do/sheets/sheet';
import { isrOf } from '../fiscal/do/exports/f606';
import { COLLECTION_METHODS, saleTotal } from '../fiscal/do/exports/f607';
import type { FiscalPack } from '../services/fiscal';
import { label, sheetName, type Cell, type Sheet, type SheetColumn, type Translate } from './tabular';

type Column<T> = readonly [key: string, type: SheetColumn['type'], width: number, value: (row: T) => Cell];
const blank = (minor: number): Cell => (minor === 0 ? null : minor);

export function fiscalPackToSheets(p: FiscalPack, opts: { t?: Translate } = {}): Sheet[] {
  const text = (key: string, params?: Record<string, string | number>) => label(opts.t, key, params);
  const table = <T>(name: string, rows: readonly T[], columns: ReadonlyArray<Column<T>>): Sheet => ({
    name: text(`export.sheet.${name}`), currency: p.currency,
    columns: columns.map(([key, type, width]) => ({ key, header: text(`export.col.${key}`), type, width })),
    rows: rows.map((r) => columns.map((c) => c[3](r))),
  });
  const { vat, withheld } = p.month;
  const boxes = (prefix: string, list: readonly SheetBox[]): Cell[][] => list.filter((b) => b.amountMinor !== 0 || ['34', '38', '67', '68'].includes(b.box)).map((b) => [`${prefix}${b.box}`, text(`export.it1.${b.box}`), b.amountMinor]);
  const three = (name: string, rows: Cell[][]): Sheet => ({
    name: text(`export.sheet.${name}`), currency: p.currency, rows,
    columns: [{ key: 'box', header: text('export.col.box'), type: 'text', width: 12 }, { key: 'concept', header: text('export.col.concept'), type: 'text', width: 52 }, { key: 'amount', header: text('export.col.amount'), type: 'money', width: 18 }],
  });

  const sheets: Sheet[] = [
    three('fiscal', [
      [null, text('export.fiscal.charged'), vat.chargedMinor], [null, text('export.fiscal.advanced'), vat.advancedMinor], [null, text('export.fiscal.withheld'), vat.withheldMinor],
      [null, text(vat.carried.confirmed ? 'export.fiscal.carried' : 'export.fiscal.carriedUnsure'), vat.carried.amountMinor], [null, text('export.fiscal.toPay'), vat.toPayMinor], [null, text('export.fiscal.newCredit'), vat.newCreditMinor],
      [null, text('export.fiscal.toRemit'), withheld.made.vatMinor], [null, text('export.fiscal.isrToRemit'), withheld.made.isrMinor], [null, text('export.fiscal.isrWithheld'), withheld.suffered.isrMinor],
      [null, text('export.fiscal.byDate'), vat.byDateMinor], ...vat.bridge.map((b): Cell[] => [null, text(`fiscal.bridge.${b.reason}`), b.effectMinor]), [null, text('export.fiscal.bySheet'), vat.bySheetMinor],
    ]),
    three('it1', [
      ...boxes('', vat.sheet.annex), ...(['local', 'services', 'imports'] as const).flatMap((c) => boxes('', vat.sheet.paid[c]).map(([box, concept, amount]): Cell[] => [box!, `${concept} (${text(`export.fiscal.${c}`)})`, amount!])),
      ...boxes('', vat.sheet.boxes),
    ]),
  ];
  if (p.purchases.length > 0) {
    sheets.push(table('f606', p.purchases, [
      ['taxId', 'text', 14, (r) => r.supplier?.value ?? null], ['voucher', 'text', 16, (r) => r.voucher], ['modifies', 'text', 16, (r) => r.modifies], ['date', 'date', 12, (r) => r.date], ['paidOn', 'date', 12, (r) => r.paidOn],
      ['expenseType', 'integer', 12, (r) => r.expenseType], ['services', 'money', 16, (r) => blank(r.servicesMinor)], ['goods', 'money', 16, (r) => blank(r.goodsMinor)], ['vat', 'money', 16, (r) => blank(r.vatMinor)],
      ['vatWithheld', 'money', 16, (r) => blank(r.vatWithheldMinor)], ['vatToCost', 'money', 16, (r) => blank(r.vatToCostMinor)], ['isrWithheld', 'money', 16, (r) => blank(isrOf(r).minor)],
      ['selective', 'money', 14, (r) => blank(r.selectiveMinor)], ['otherTaxes', 'money', 14, (r) => blank(r.otherTaxesMinor)], ['tip', 'money', 14, (r) => blank(r.tipMinor)], ['paymentMethod', 'integer', 12, (r) => r.paymentMethod],
    ]));
  }
  if (p.sales.length > 0) {
    sheets.push(table('sales', p.sales, [
      ['taxId', 'text', 14, (r) => r.customer?.value ?? null], ['voucher', 'text', 16, (r) => r.voucher], ['modifies', 'text', 16, (r) => r.modifies], ['date', 'date', 12, (r) => r.date], ['incomeType', 'integer', 12, (r) => r.incomeType],
      ['base', 'money', 16, (r) => r.baseMinor], ['vat', 'money', 16, (r) => blank(r.vatMinor)], ['vatWithheld', 'money', 16, (r) => blank(r.vatWithheldMinor)], ['isrWithheld', 'money', 16, (r) => blank(r.isrWithheldMinor)], ['total', 'money', 16, saleTotal],
    ]));
  }
  if (p.consumers.count > 0) {
    const c = p.consumers;
    sheets.push(three('consumers', [
      [null, text('export.consumers.count'), null], [null, text('export.col.base'), c.baseMinor], [null, text('export.col.vat'), c.vatMinor], [null, text('export.col.selective'), c.selectiveMinor],
      [null, text('export.col.otherTaxes'), c.otherTaxesMinor], [null, text('export.col.tip'), c.tipMinor], ...COLLECTION_METHODS.map((m): Cell[] => [null, text(`export.collected.${m}`), c.collected[m]]), [null, text('export.consumers.total'), c.totalMinor],
    ].map((row, i): Cell[] => (i === 0 ? [String(c.count), row[1]!, null] : row))));
  }
  if (p.voided.length > 0) sheets.push(table('f608', p.voided, [['voucher', 'text', 16, (r) => r.voucher], ['date', 'date', 12, (r) => r.date], ['voidCode', 'integer', 12, (r) => r.reason]]));
  if (p.foreign.length > 0) {
    sheets.push(table('f609', p.foreign, [
      ['contact', 'text', 32, (r) => r.name], ['country', 'text', 10, (r) => r.country], ['voucher', 'text', 16, (r) => r.document], ['date', 'date', 12, (r) => r.date], ['amount', 'money', 16, (r) => r.amountMinor], ['isrWithheld', 'money', 16, (r) => blank(r.isrWithheldMinor)],
    ]));
  }
  if (p.ir17 !== null && p.ir17.lines.length > 0) {
    sheets.push(table('ir17', p.ir17.lines, [
      ['box', 'integer', 10, (r) => r.box], ['base', 'money', 16, (r) => r.baseMinor], ['rate', 'number', 10, (r) => (r.rateBp === null ? null : r.rateBp / 100)], ['tax', 'money', 16, (r) => r.taxMinor], ['withheld', 'money', 16, (r) => r.withheldMinor],
    ]));
  }
  if (p.month.issues.length > 0) {
    sheets.push(table('issues', p.month.issues, [
      ['issue', 'text', 48, (r) => text(`fiscal.issue.${r.code}`)], ['voucher', 'text', 16, (r) => (typeof r.data['number'] === 'string' ? r.data['number'] : null)], ['date', 'date', 12, (r) => r.date], ['contact', 'text', 32, (r) => r.contact?.name ?? null],
    ]));
  }
  return sheets.map((s) => ({ ...s, name: sheetName(s.name) }));
}
