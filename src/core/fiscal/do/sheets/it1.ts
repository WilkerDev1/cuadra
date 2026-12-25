// Hoja del IT-1 y su Anexo A. Casillas y fórmulas del instructivo de la DGII de 2020, en su versión de julio de 2026. No
// está confirmado que el formulario siga igual en 2027.
import { COLLECTION_METHODS, type SaleRow } from '../exports/f607';
import type { PurchaseRow } from '../exports/f606';
import { applyRate, mulDiv } from '../rounding';
import type { IsoDate, Minor } from '../types';
import { isLateNote } from '../vat-credit';
import { range, SheetBuilder, type SheetBox } from './sheet';

/** Cómo entra cada parte de una venta. */
export type SaleTreatment =
  | 'general' // 18 %
  | 'reduced' // 16 %
  | 'asset' // activo depreciable de categoría 2 o 3, al 18 %
  | 'exempt' // arts. 343 y 344
  | 'exempt_buyer' // exenta por destino: el comprador tiene un régimen especial
  | 'exempt_producer' // art. 343, párrs. III y IV
  | 'export_goods'
  | 'export_services'
  | 'construction' // la parte no sujeta en construcción
  | 'commission'; // la parte que es de terceros
const SALE_BOX: Readonly<Record<SaleTreatment, string>> = {
  export_goods: '2',
  export_services: '3',
  exempt: '4',
  exempt_buyer: '5',
  construction: '6',
  commission: '7',
  exempt_producer: '8',
  general: '11',
  reduced: '12',
  asset: '15',
};

/** Quién le retuvo ITBIS a quien vende. */
export type VatWithheldBy = 'cards' | 'airline' | 'company' | 'hotel' | 'state';
const WITHHELD_BOX: Readonly<Record<VatWithheldBy, string>> = { cards: 'A27', airline: 'A28', company: 'A29', hotel: 'A30', state: 'A31' };

/** Todas las ventas del mes: serie B y e-CF, con las de consumo menores del tope. */
export interface It1Sale extends SaleRow {
  /** Reparto del monto sin impuestos. Suma `baseMinor`. */
  treatments: Partial<Record<SaleTreatment, Minor>>;
  withheldBy: VatWithheldBy | null;
  /** En una nota de crédito, fecha de la factura que corrige: pasados 30 días no devuelve el ITBIS (art. 338). */
  modifiesDate: IsoDate | null;
}

/** Para qué fue la compra: decide la casilla del ITBIS que se adelanta. */
export type PurchaseUse = 'exports' | 'goods' | 'services';
const USE_BOX: Readonly<Record<PurchaseUse, number>> = { exports: 49, goods: 50, services: 51 };
/** Por qué el ITBIS se va al costo. */
export type CostReason = 'exempt' | 'building' | 'other';
const COST_BOX: Readonly<Record<CostReason, number>> = { exempt: 45, building: 46, other: 47 };

/** Las mismas líneas del 606 del mes, también las que vuelven por su retención. */
export interface It1Purchase extends PurchaseRow {
  use: PurchaseUse;
  costReason: CostReason;
  /** Casilla de la sección A que da `withholdingFor`: 39, 40, 42, 43, 44 o 47. null si no se retuvo. */
  withholdingBox: number | null;
  /** El ITBIS sobre el que se retuvo este mes, pago a pago: de él sale la base de la sección A. */
  vatHeldOn: readonly Minor[];
  /** Gravada al 16 %. */
  reduced: boolean;
}

export interface ImportVat {
  id: string;
  vatMinor: Minor;
  toCostMinor: Minor;
  proportionalMinor: Minor;
  use: PurchaseUse;
  costReason: CostReason;
}

export interface It1Input {
  period: string;
  sales: readonly It1Sale[];
  purchases: readonly It1Purchase[];
  imports?: readonly ImportVat[];
  /** Retenciones de tarjeta y otras que llegan sin comprobante propio. */
  withheld?: ReadonlyArray<{ id: string; by: VatWithheldBy; amountMinor: Minor }>;
  /** Operaciones sin comprobante que suman (casilla 9 del Anexo A) y su tratamiento. */
  otherPositive?: ReadonlyArray<{ id: string; amountMinor: Minor; treatment: SaleTreatment }>;
  /** Cobros de terceros que iban en un comprobante y no son operación propia (casilla 10). */
  otherNegative?: ReadonlyArray<{ id: string; amountMinor: Minor; treatment: SaleTreatment }>;
  authorizedMinor?: Minor;
  /** Casilla 34 del mes anterior. */
  previousCreditMinor?: Minor;
  paidOnAccountMinor?: Minor;
  compensationsMinor?: Minor;
  withholdingPaidMinor?: Minor;
  surchargeMinor?: Minor;
  interestMinor?: Minor;
  sanctionsMinor?: Minor;
  withholdingSurchargeMinor?: Minor;
  withholdingInterestMinor?: Minor;
  withholdingSanctionsMinor?: Minor;
}

export type It1Check =
  | { code: 'treatment_mismatch'; id: string; baseMinor: Minor; assignedMinor: Minor } // el reparto no suma la venta
  | { code: 'charged_differs'; boxMinor: Minor; chargedMinor: Minor } // lo facturado de ITBIS no es tasa por base
  | { code: 'withheld_differs'; boxMinor: Minor; withheldMinor: Minor; blocks: boolean } // casilla 60 contra el 606
  | { code: 'withheld_rounded'; box: string; addedMinor: Minor } // centavos sumados a una base para que la 60 cuadre
  | { code: 'withheld_reduced'; box: string; id: string } // se retuvo sobre ITBIS del 16 % y la casilla supone el 18 %
  | { code: 'withheld_no_voucher'; amountMinor: Minor } // retenido sin comprobante: no entra en la 60. Lo pone quien arma el mes
  | { code: 'withholding_box_missing'; id: string }
  | { code: 'withheld_by_missing'; id: string }
  | { code: 'note_date_missing'; id: string }
  | { code: 'late_note'; id: string } // nota de crédito de más de 30 días
  | { code: 'proportion_exclusions'; ids: string[] } // la ley saca estas ventas del coeficiente y el formulario no
  | { code: 'proportion_undefined' }; // hay ITBIS en proporcionalidad y ninguna venta

export interface It1Sheet {
  period: string;
  annex: SheetBox[];
  boxes: SheetBox[];
  /** Columnas de las casillas 45 a 56: compras locales, servicios e importaciones. */
  paid: Record<PaidColumn, SheetBox[]>;
  /** Coeficiente en puntos básicos: 87.35 % = 8735. null si no hay ventas. */
  proportionBp: number | null;
  /** Casilla 38: por las ventas. */
  toPayMinor: Minor;
  /** Casilla 34. */
  newCreditMinor: Minor;
  /** Casilla 67: por lo retenido a otros. Se paga aunque haya saldo a favor. */
  withholdingToPayMinor: Minor;
  /** Casilla 68. */
  totalMinor: Minor;
  checks: It1Check[];
}

export type PaidColumn = 'local' | 'services' | 'imports';
const COLUMNS: readonly PaidColumn[] = ['local', 'services', 'imports'];

/** Primer renglón del Anexo A, por tipo de comprobante en cualquiera de las dos series. */
const ANNEX_BY_TYPE: Readonly<Record<string, string>> = {
  '01': 'A1', '31': 'A1', '02': 'A2', '32': 'A2', '03': 'A3', '33': 'A3', '04': 'A4', '34': 'A4', '12': 'A5', '14': 'A6', '44': 'A6', '15': 'A7', '45': 'A7', '16': 'A8', '46': 'A8',
};
const typeOf = (voucher: string): string => voucher.slice(1, 3);
const isCredit = (voucher: string): boolean => typeOf(voucher) === '04' || typeOf(voucher) === '34';
/** Un peso: los centavos de redondear factura a factura no son un aviso. */
const NOTABLE: Minor = 100;

export function it1Sheet(input: It1Input): It1Sheet {
  const checks: It1Check[] = [];
  const a = new SheetBuilder();
  const s = new SheetBuilder();
  // Todo empieza en cero para que cada casilla exista.
  for (const box of [...range(1, 10, 'A'), ...range(12, 18, 'A'), ...range(20, 25, 'A'), ...range(27, 32, 'A'), 'A43', 'A44']) a.entry(box, 0);
  for (const box of [...range(2, 8), ...range(11, 15)]) s.entry(box, 0);

  const charged = sales(input, a, s, checks);
  a.formula('A11', a.get('A1') + a.get('A2') + a.get('A3') - a.get('A4') + a.get('A5') + a.get('A6') + a.get('A7') + a.get('A8') + a.get('A9') - a.get('A10'), range(1, 10, 'A'));
  a.sum('A19', range(12, 18, 'A'));
  a.sum('A26', range(20, 25, 'A'));
  a.sum('A33', range(27, 32, 'A'));

  s.formula('1', a.get('A11'), ['A11']);
  s.sum('9', range(2, 8));
  s.formula('10', s.get('1') - s.get('9'), ['1', '9']);

  const proportionBp = proportion(s);
  const paid = paidVat(input, proportionBp);
  // El reglamento saca del cálculo la venta de bienes de capital usados; la fórmula que valida la Oficina Virtual, no.
  const assets = s.boxes().find((b) => b.box === '15')?.ids ?? [];
  const usesProportion = COLUMNS.some((c) => paid[c].some((b) => b.box === 'A53' && b.amountMinor !== 0));
  if (usesProportion && assets.length > 0) checks.push({ code: 'proportion_exclusions', ids: assets });
  if (usesProportion && proportionBp === null) checks.push({ code: 'proportion_undefined' });

  liquidate(input, a, s, paid);
  if (Math.abs(s.get('21') - charged) > NOTABLE) checks.push({ code: 'charged_differs', boxMinor: s.get('21'), chargedMinor: charged });
  withheldFromOthers(input, s, checks);
  s.sum('68', ['38', '67']);

  return {
    period: input.period,
    annex: a.boxes(),
    boxes: s.boxes(),
    paid,
    proportionBp,
    toPayMinor: s.get('38'),
    newCreditMinor: s.get('34'),
    withholdingToPayMinor: s.get('67'),
    totalMinor: s.get('68'),
    checks,
  };
}

/** Ventas y retenciones sufridas. Devuelve el ITBIS que de verdad se facturó. */
function sales(input: It1Input, a: SheetBuilder, s: SheetBuilder, checks: It1Check[]): Minor {
  let charged = 0;
  const treat = (treatment: SaleTreatment, amountMinor: Minor, id: string) => s.entry(SALE_BOX[treatment], amountMinor, id);
  for (const r of input.sales) {
    if (r.vatWithheldMinor > 0 && r.withheldOn?.startsWith(input.period) === true) {
      if (r.withheldBy === null) checks.push({ code: 'withheld_by_missing', id: r.id });
      else a.entry(WITHHELD_BOX[r.withheldBy], r.vatWithheldMinor, r.id);
    }
    if (r.reportMonth !== input.period) continue;
    const credit = isCredit(r.voucher);
    const sign = credit ? -1 : 1;
    const box = ANNEX_BY_TYPE[typeOf(r.voucher)];
    if (box === undefined) continue; // compras, gastos menores y pagos al exterior no son ventas
    const assigned = Object.values(r.treatments).reduce((sum, v) => sum + v, 0);
    if (assigned !== r.baseMinor) checks.push({ code: 'treatment_mismatch', id: r.id, baseMinor: r.baseMinor, assignedMinor: assigned });
    a.entry(box, r.baseMinor, r.id);
    COLLECTION_METHODS.forEach((method, i) => {
      const value = r.collected[method] ?? 0;
      if (value !== 0) a.entry(`A${12 + i}`, sign * value, r.id);
    });
    if (r.incomeType !== null && r.incomeType >= 1 && r.incomeType <= 6) a.entry(`A${19 + r.incomeType}`, sign * r.baseMinor, r.id);
    if (credit && r.modifiesDate === null) checks.push({ code: 'note_date_missing', id: r.id });
    if (credit && isLateNote(r.modifiesDate, r.date)) {
      // Ya restó en la casilla 4: vuelve a sumar en la 9 y no baja lo gravado ni su ITBIS.
      a.entry('A9', r.baseMinor, r.id);
      a.entry('A43', r.baseMinor, r.id);
      checks.push({ code: 'late_note', id: r.id });
      continue;
    }
    charged += sign * r.vatMinor;
    for (const [treatment, value] of Object.entries(r.treatments) as Array<[SaleTreatment, Minor]>) if (value !== 0) treat(treatment, sign * value, r.id);
  }
  for (const w of input.withheld ?? []) a.entry(WITHHELD_BOX[w.by], w.amountMinor, w.id);
  for (const [box, sign, list] of [['A9', 1, input.otherPositive], ['A10', -1, input.otherNegative]] as const) {
    for (const o of list ?? []) {
      a.entry(box, o.amountMinor, o.id);
      treat(o.treatment, sign * o.amountMinor, o.id);
      charged += sign * (o.treatment === 'general' || o.treatment === 'asset' ? applyRate(o.amountMinor, 1800) : o.treatment === 'reduced' ? applyRate(o.amountMinor, 1600) : 0);
    }
  }
  for (const p of input.purchases) {
    if (p.reportMonth === input.period && ['14', '44'].includes(typeOf(p.voucher))) a.entry('A44', p.servicesMinor + p.goodsMinor, p.id);
  }
  return charged;
}

/** (exportación de bienes + exentas por destino + gravadas) ÷ total. En puntos básicos: dos decimales de porcentaje. */
function proportion(s: SheetBuilder): number | null {
  const all = s.get('1');
  if (all <= 0) return null;
  const counted = s.get('2') + s.get('5') + s.get('10');
  return Math.min(10_000, mulDiv(Math.max(counted, 0), 10_000, all));
}

/** Casillas 45 a 56 del Anexo A, una hoja por columna. */
function paidVat(input: It1Input, proportionBp: number | null): Record<PaidColumn, SheetBox[]> {
  const builders: Record<PaidColumn, SheetBuilder> = { local: new SheetBuilder(), services: new SheetBuilder(), imports: new SheetBuilder() };
  for (const c of COLUMNS) for (const n of [45, 46, 47, 49, 50, 51, 53]) builders[c].entry(`A${n}`, 0);
  const put = (c: PaidColumn, id: string, v: { vat: Minor; cost: Minor; proportional: Minor }, use: PurchaseUse, reason: CostReason) => {
    const b = builders[c];
    if (v.cost !== 0) b.entry(`A${COST_BOX[reason]}`, v.cost, id);
    if (v.proportional !== 0) b.entry('A53', v.proportional, id);
    const direct = v.vat - v.cost - v.proportional;
    if (direct !== 0) b.entry(`A${USE_BOX[use]}`, direct, id);
  };
  for (const p of input.purchases) {
    if (p.reportMonth !== input.period || p.vatMinor === 0) continue;
    const sign = isCredit(p.voucher) ? -1 : 1;
    const total = p.servicesMinor + p.goodsMinor;
    // Una factura con bienes y servicios reparte su ITBIS según lo que pesa cada parte.
    const share = (v: Minor): Minor => (total === 0 ? 0 : mulDiv(v, p.servicesMinor, total));
    const whole = { vat: p.vatMinor, cost: p.vatToCostMinor, proportional: p.vatProportionalMinor };
    const services = { vat: share(whole.vat), cost: share(whole.cost), proportional: share(whole.proportional) };
    const signed = (v: typeof whole) => ({ vat: sign * v.vat, cost: sign * v.cost, proportional: sign * v.proportional });
    put('services', p.id, signed(services), p.use, p.costReason);
    put('local', p.id, signed({ vat: whole.vat - services.vat, cost: whole.cost - services.cost, proportional: whole.proportional - services.proportional }), p.use, p.costReason);
  }
  for (const i of input.imports ?? []) put('imports', i.id, { vat: i.vatMinor, cost: i.toCostMinor, proportional: i.proportionalMinor }, i.use, i.costReason);
  const out = {} as Record<PaidColumn, SheetBox[]>;
  for (const c of COLUMNS) {
    const b = builders[c];
    b.sum('A48', ['A45', 'A46', 'A47']);
    b.sum('A52', ['A49', 'A50', 'A51']);
    // Con cuántos decimales trabaja el formulario el coeficiente no está escrito: aquí, dos.
    b.formula('A55', mulDiv(b.get('A53'), proportionBp ?? 0, 10_000), ['A53', 'A54'], b.get('A53') === 0);
    b.sum('A56', ['A52', 'A55']);
    out[c] = b.boxes();
  }
  return out;
}

function liquidate(input: It1Input, a: SheetBuilder, s: SheetBuilder, paid: Record<PaidColumn, SheetBox[]>): void {
  for (const [box, of, bp] of [['16', '11', 1800], ['17', '12', 1600], ['18', '13', 900], ['19', '14', 800], ['20', '15', 1800]] as const) s.formula(box, applyRate(s.get(of), bp), [of]);
  s.sum('21', range(16, 20));
  COLUMNS.forEach((c, i) => {
    const total = paid[c].find((b) => b.box === 'A56');
    s.formula(String(22 + i), total?.amountMinor ?? 0, ['A56'], total?.confirmed ?? true);
  });
  s.sum('25', ['22', '23', '24']);
  const result = s.get('21') - s.get('25');
  s.formula('26', Math.max(result, 0), ['21', '25']);
  s.formula('27', Math.max(-result, 0), ['21', '25']);
  s.input('28', input.authorizedMinor ?? 0);
  s.input('29', input.previousCreditMinor ?? 0);
  s.formula('30', a.get('A33'), ['A33']);
  s.input('31', input.paidOnAccountMinor ?? 0);
  s.input('32', input.compensationsMinor ?? 0);
  const balance = result - s.get('28') - s.get('29') - s.get('30') - s.get('31') - s.get('32');
  s.formula('33', Math.max(balance, 0), ['26', ...range(28, 32)]);
  s.formula('34', Math.max(-balance, 0), range(26, 32));
  s.input('35', input.surchargeMinor ?? 0);
  s.input('36', input.interestMinor ?? 0);
  s.input('37', input.sanctionsMinor ?? 0);
  s.sum('38', ['33', '35', '36', '37']);
}

/** Lo que el formulario calcula sobre cada base. Las casillas 39 y 40 se suman en la 41. */
const TAX_OF: Readonly<Record<'41' | '42' | '43' | '44' | '45' | '47' | '48', (base: Minor) => Minor>> = {
  '41': (b) => applyRate(b, 1800),
  '42': (b) => applyRate(b, 1800),
  '43': (b) => mulDiv(b, 1800 * 3000, 100_000_000),
  '44': (b) => applyRate(b, 1800),
  '45': (b) => applyRate(b, 1600),
  '47': (b) => applyRate(b, 1800),
  '48': (b) => applyRate(b, 1600),
};

/**
 * La 60 sale del total de cada base y lo retenido, factura a factura: por medio centavo de cada una puede quedar corta, y
 * así no se puede enviar. Se suman a una base los centavos justos, y se dice cuántos.
 */
function roundUp(s: SheetBuilder, withheld: Minor, most: number, checks: It1Check[]): void {
  const tax = () => TAX_OF['41'](s.get('39') + s.get('40')) + (['42', '43', '44', '45', '47', '48'] as const).reduce((n, b) => n + TAX_OF[b](s.get(b)), 0);
  const short = withheld - tax();
  const rows = ['39', '40', '42', '43', '44', '45', '47', '48'].filter((b) => s.get(b) > 0);
  // Más que un centavo por retención no es redondeo: se avisa y no se toca.
  if (short <= 0 || short > most || rows.length === 0) return;
  const box = rows.reduce((a, b) => (s.get(b) > s.get(a) ? b : a));
  let added = 0;
  while (tax() < withheld) {
    s.entry(box, 1);
    added += 1;
  }
  checks.push({ code: 'withheld_rounded', box, addedMinor: added });
}

/** Las casillas del 16 %. Las demás calculan con el 18 %, sea cual sea el ITBIS de la compra. */
const REDUCED: ReadonlySet<string> = new Set(['45', '48']);

/**
 * La base que da el ITBIS sobre el que se retuvo a la tasa que supone la casilla: la mitad si se pagó la mitad, y solo los
 * servicios si solo se retuvo por ellos. Si es la compra entera se pone su monto, que no pierde centavos.
 */
function heldBase(p: It1Purchase, box: string): Minor {
  const rate = REDUCED.has(box) ? 1600 : 1800;
  const vat = p.vatHeldOn.reduce((n, v) => n + v, 0);
  const net = p.servicesMinor + p.goodsMinor;
  return Math.abs(applyRate(net, rate) - vat) <= 1 ? net : mulDiv(vat, 10_000, rate);
}

/** Sección A: lo que se le retuvo a otros. */
function withheldFromOthers(input: It1Input, s: SheetBuilder, checks: It1Check[]): void {
  for (const n of [39, 40, 42, 43, 44, 45, 47, 48]) s.entry(String(n), 0);
  let withheld = 0;
  let times = 0;
  for (const p of input.purchases) {
    if (p.vatWithheldMinor === 0 || p.paidOn?.startsWith(input.period) !== true) continue;
    const sign = isCredit(p.voucher) ? -1 : 1;
    withheld += sign * p.vatWithheldMinor;
    if (p.withholdingBox === null) {
      checks.push({ code: 'withholding_box_missing', id: p.id });
      continue;
    }
    // RST y comprobante de compras tienen una casilla por tasa.
    const box = String(p.reduced && (p.withholdingBox === 44 || p.withholdingBox === 47) ? p.withholdingBox + 1 : p.withholdingBox);
    s.entry(box, sign * heldBase(p, box), p.id);
    times += p.vatHeldOn.length;
    if (p.reduced && !REDUCED.has(box)) checks.push({ code: 'withheld_reduced', box, id: p.id });
  }
  const unplaced = checks.some((c) => c.code === 'withholding_box_missing');
  if (!unplaced) roundUp(s, withheld, times, checks);
  s.sum('41', ['39', '40']);
  s.sum('46', ['44', '45']);
  s.sum('49', ['47', '48']);
  for (const [box, of] of [['50', '41'], ['51', '42'], ['52', '43'], ['53', '44'], ['54', '45'], ['56', '47'], ['57', '48']] as const) s.formula(box, TAX_OF[of](s.get(of)), [of]);
  s.sum('55', ['53', '54']);
  s.sum('58', ['56', '57']);
  s.input('59', 0); // percepción: no habilitada
  s.sum('60', ['50', '51', '52', '55', '58', '59']);
  // Si la 60 es menor que el ITBIS retenido del 606, la Oficina Virtual no deja enviar.
  const short = s.get('60') < withheld;
  if (short || s.get('60') - withheld > NOTABLE) checks.push({ code: 'withheld_differs', boxMinor: s.get('60'), withheldMinor: withheld, blocks: short });
  s.input('61', input.withholdingPaidMinor ?? 0);
  const balance = s.get('60') - s.get('61');
  s.formula('62', Math.max(balance, 0), ['60', '61']);
  s.formula('63', Math.max(-balance, 0), ['60', '61']);
  s.input('64', input.withholdingSurchargeMinor ?? 0);
  s.input('65', input.withholdingInterestMinor ?? 0);
  s.input('66', input.withholdingSanctionsMinor ?? 0);
  s.sum('67', ['62', '64', '65', '66']);
}
