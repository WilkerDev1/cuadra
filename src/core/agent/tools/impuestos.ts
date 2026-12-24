import type { CarriedCredit, FiscalIssue, FiscalIssueCode, FiscalMonth, MonthObligation, ObligationState } from '../../services/fiscal-month';
import type { Obligation } from '../../fiscal/do/obligations';
import type { It1Check } from '../../fiscal/do/sheets/it1';
import type { FiscalProfile, ProfileQuestion } from '../../fiscal/do/types';
import { isCreditNote } from '../../fiscal/voucher';
import { readDay, readMonth } from '../filter';
import { count, day, dayOr, own, period, quote, quoteOr, rate, rows, wordOf, type OutObject } from '../out';
import { object, oneOf, text } from '../schema';
import { defineTool, type Desk } from '../tool';
import { entityRef } from './movements';
import { FILING_NAMES } from './words';

const TOPICS = ['mes', 'por_arreglar', 'comprobantes', 'tasas'] as const;
const STATES: Record<ObligationState, string> = {
  pending: 'por presentar',
  overdue: 'atrasado',
  filed: 'ya presentado',
  changed: 'ya presentado, pero el libro cambió después',
};
const ISSUES: Record<FiscalIssueCode, string> = {
  missing: 'falta el comprobante',
  repeated: 'el mismo comprobante está más de una vez',
  malformed: 'el número de comprobante está mal escrito',
  no_tax_id: 'falta el RNC o la cédula de la otra parte',
  no_credit: 'ese tipo de comprobante no deja descontar el ITBIS',
  vat_unusual: 'el ITBIS no es el que saldría de la tasa',
  own_gap: 'falta un número en la secuencia de comprobantes propios',
  notes_exceed: 'las notas de crédito suman más que la factura que corrigen',
  month_filed: 'es de un mes que ya se presentó',
  unconfirmed: 'el ITBIS se calculó y nadie lo ha confirmado',
  untyped: 'la categoría no dice qué tipo de gasto es',
  withholding_box: 'se retuvo todo el ITBIS y falta decir por qué',
  withheld_ecf: 'se retuvo ITBIS a una factura electrónica a la que ya no toca',
  card_withheld: 'se cobró con tarjeta y falta decir cuánto ITBIS retuvo',
  it1_check: 'una casilla del IT-1 no cuadra',
  file_blocked: 'falta un dato y el archivo no puede salir',
};

// Lo que dice la pantalla (i18n/es: taxes.* y fiscal.check.*), que desde el núcleo no se puede leer.
const CHECKS: Record<Exclude<It1Check['code'], 'withheld_rounded'>, string> = {
  treatment_mismatch: 'El reparto de una venta entre gravado y exento no suma su monto',
  charged_differs: 'El ITBIS cobrado no es la tasa sobre lo vendido',
  withheld_differs: 'La casilla 60 no cuadra con el ITBIS que retuviste',
  withheld_reduced: 'Retuviste sobre ITBIS del 16 % y esa casilla calcula con el 18 %: su base es la que da lo retenido, no la de la factura',
  withheld_no_voucher: 'Retuviste ITBIS en una compra sin comprobante y no está en la casilla 60: ponle el comprobante',
  withholding_box_missing: 'Falta decir qué servicio fue en una retención',
  withheld_by_missing: 'No se sabe quién te retuvo en una venta',
  note_date_missing: 'Una nota de crédito no dice de cuándo es la factura que corrige',
  late_note: 'Una nota de crédito pasa de 30 días: su ITBIS no se resta',
  proportion_exclusions: 'Vendiste un activo: la ley lo deja fuera del reparto y el formulario no',
  proportion_undefined: 'Hay ITBIS por repartir y ninguna venta en el mes',
};
const CARRIED: Record<CarriedCredit['from'], string> = {
  filed: 'lo que quedó a favor en el IT-1 de ese mes',
  opening: 'lo que la persona puso al empezar',
  book: 'calculado desde el principio del libro',
  unknown: 'no se sabe: hay muchos meses sin marcar como presentados',
};
const FIGURES: Record<string, string> = {
  count: 'comprobantes', consumers: 'facturas de consumo', consumersMinor: 'total de consumo', vatMinor: 'ITBIS', toPayMinor: 'a pagar',
  newCreditMinor: 'saldo a favor', withholdingToPayMinor: 'ITBIS que retuviste', totalMinor: 'total',
};
const PEOPLE: Record<FiscalProfile['person'], string> = { natural: 'una persona', company: 'una empresa' };
const REGIMES: Record<FiscalProfile['regime'], string> = { ordinary: 'ordinario', rst_income: 'RST por ingresos', rst_purchases: 'RST por compras', none: 'sin RNC' };
const BILLING: Record<FiscalProfile['billing'], string> = { none: 'ninguno', paper: 'de papel', electronic: 'electrónicos', mixed: 'de los dos' };
const SIZES: Record<NonNullable<FiscalProfile['size']>, string> = { micro: 'micro', small: 'pequeña', medium: 'mediana', large: 'grande' };
const QUESTIONS: Record<ProfileQuestion, string> = {
  person: 'quién declara', regime: 'régimen', size: 'tamaño de la empresa', fiscalYearEnd: 'cierre del año fiscal', billing: 'qué comprobantes da',
  hasEmployees: 'si tiene empleados', soleProprietor: 'si es un negocio de único dueño', vatPayer: 'si cobra ITBIS', commercialActivity: 'si vende o fabrica productos', paysAbroad: 'si paga servicios a alguien de fuera',
};

/** Las respuestas que valían ese mes, que pueden no ser las de hoy. */
function profileOf({ profile }: FiscalMonth): OutObject {
  if (profile === null) return {};
  const unknown = profile.unknown ?? [];
  const said = <K extends string>(question: ProfileQuestion, words: Readonly<Record<K, string>>, key: K) => (unknown.includes(question) ? own('no se sabe') : wordOf(words, key));
  return {
    datos_fiscales_del_mes: {
      valen_desde: profile.from === null ? own('siempre') : day(profile.from),
      quien_declara: said('person', PEOPLE, profile.person),
      regimen: said('regime', REGIMES, profile.regime),
      comprobantes_que_da: said('billing', BILLING, profile.billing),
      ...(profile.size === null ? {} : { tamano: said('size', SIZES, profile.size) }),
      ...(unknown.length === 0 ? {} : { contestado_no_se: rows(unknown.map((q) => ({ pregunta: wordOf(QUESTIONS, q) }))) }),
    },
  };
}

/** Lo que la hoja del IT-1 no ve claro, cada cosa una vez, como los avisos de la pantalla. */
function sheetNotes(desk: Desk, { vat }: FiscalMonth): OutObject {
  const seen = new Map(vat.sheet.checks.flatMap((c) => (c.code === 'withheld_rounded' ? [] : [[c.code, c] as const])));
  // Sin casilla para una retención, la 60 no cuadra por eso: se dice solo la causa.
  if (seen.has('withholding_box_missing')) seen.delete('withheld_differs');
  if (!vat.applies || seen.size === 0) return {};
  return {
    avisos_de_la_hoja_del_it1: rows(
      [...seen.values()].map((c) => ({
        aviso: wordOf(CHECKS, c.code),
        ...(c.code === 'withheld_no_voucher' ? { retenido_que_no_entra: desk.money(c.amountMinor) } : {}),
        ...(c.code === 'withheld_reduced' ? { casilla: quote(c.box) } : {}),
      })),
    ),
  };
}

/**
 * Lo declarado contra lo que sale hoy, con el criterio de la pantalla: si cambió algo del mes, todas las cifras; si solo se
 * movió el saldo que viene de antes, las dos que se declaran.
 */
function declared(desk: Desk, o: MonthObligation): OutObject {
  const shown = o.state === 'filed' ? o.changes.filter((c) => c.figure === 'totalMinor' || c.figure === 'newCreditMinor') : o.changes;
  if (shown.length === 0) return o.state === 'changed' ? { que_cambio: own('cambió un dato y no las cifras') } : {};
  const figure = (key: string, value: number) => (key === 'count' || key === 'consumers' ? count(value) : desk.money(value));
  return {
    ...(o.state === 'filed' ? { aviso: own('Hoy saldría otra cifra: cambió el saldo a favor que viene de antes.') } : {}),
    declarado_frente_a_hoy: rows(shown.map((c) => ({ cifra: wordOf(FIGURES, c.figure), se_declaro: figure(c.figure, c.before), hoy: figure(c.figure, c.after) }))),
  };
}

/** Un aviso de la hoja se dice con su frase, no con «una casilla no cuadra». */
const problem = (i: FiscalIssue) => (i.code === 'it1_check' ? wordOf(CHECKS, i.data['check'] as keyof typeof CHECKS) : wordOf(ISSUES, i.code));

/** Sin el día confirmado se dice el mes, como en la pantalla. */
const due = (o: Pick<Obligation, 'dueDate' | 'confirmed'>): OutObject =>
  o.confirmed ? { vence: day(o.dueDate) } : { vence_en: period(o.dueDate.slice(0, 7)), dia_sin_confirmar: true };

/** Las líneas de la cifra del mes, las mismas que enseña Impuestos. */
function itbis(desk: Desk, { vat }: FiscalMonth): OutObject {
  const inFavor = vat.newCreditMinor > 0;
  return {
    ...(vat.applies ? {} : { aviso: own('Según sus datos fiscales, este negocio no presenta el IT-1. Las cifras salen de lo anotado.') }),
    a_pagar: desk.money(vat.totalMinor),
    queda_a_favor: desk.money(vat.newCreditMinor),
    de_donde_sale: {
      cobrado_en_ventas: desk.money(vat.chargedMinor),
      menos_adelantado_en_compras: desk.money(vat.advancedMinor),
      menos_lo_que_le_retuvieron: desk.money(vat.withheldMinor),
      menos_saldo_a_favor_de_antes: desk.money(vat.carried.amountMinor),
      mas_lo_que_retuvo_a_otros: desk.money(vat.withholdingToPayMinor),
    },
    ...(inFavor && vat.withholdingToPayMinor > 0 ? { nota: own('Lo retenido a otros se paga aunque haya saldo a favor.') } : {}),
    ...(vat.carried.amountMinor !== 0 || vat.carried.from === 'unknown'
      ? { saldo_a_favor_de_antes_viene_de: { como: wordOf(CARRIED, vat.carried.from), ...(vat.carried.month === null ? {} : { mes: period(vat.carried.month) }) } }
      : {}),
    ...(vat.carried.confirmed ? {} : { saldo_a_favor_de_antes_sin_confirmar: own('Compáralo con la casilla 34 del último IT-1.') }),
  };
}

/** Lo mismo que cuenta la pantalla: lo que cambió después de presentar no es un dato que falte, y ya lo dice `que_declarar`. */
const fixes = (m: FiscalMonth) => m.issues.filter((i) => i.fix.do !== 'refile');
/** Sin el RNC del negocio no sale ningún archivo. Es suyo y no de un movimiento, así que no viene entre los problemas. */
const FILES: ReadonlySet<string> = new Set(['606', '607', '608', '609']);
const lacksTaxId = (m: FiscalMonth): boolean => m.profile !== null && m.profile.taxId === null && m.obligations.some((o) => FILES.has(o.key));

async function month(desk: Desk, key: string): Promise<OutObject> {
  const [m, next] = await Promise.all([desk.cuadra.fiscal.month(desk.ws, key), desk.cuadra.fiscal.nextDue(desk.ws)]);
  const { made, suffered } = m.withheld;
  return {
    mes: period(m.month),
    ...(m.profile === null ? { faltan_datos_fiscales: own('La persona no ha puesto sus datos fiscales en Impuestos. Sin ellos no se sabe qué le toca declarar.') } : {}),
    ...profileOf(m),
    itbis: itbis(desk, m),
    ...sheetNotes(desk, m),
    retuvo_a_otros: { itbis: desk.money(made.vatMinor), impuesto_sobre_la_renta: desk.money(made.isrMinor) },
    le_retuvieron: { itbis: desk.money(suffered.vatMinor), impuesto_sobre_la_renta: desk.money(suffered.isrMinor) },
    que_declarar: rows(
      m.obligations.map((o) => ({ que: wordOf(FILING_NAMES, o.key), de: period(o.period), estado: wordOf(STATES, o.state), ...due(o), presentado_el: dayOr(o.filing?.filedAt), ...declared(desk, o) })),
    ),
    cosas_por_arreglar: count(fixes(m).length + (lacksTaxId(m) ? 1 : 0)),
    lo_proximo_que_vence: next === null ? own('nada') : { que: wordOf(FILING_NAMES, next.key), de: period(next.period), ...due(next) },
    importes: own('El del IT-1 es itbis.a_pagar, que ya trae dentro el ITBIS retenido a otros: no lo sumes otra vez. La renta retenida a otros no va en el IT-1 y está en retuvo_a_otros. La app no calcula cuánto se paga de TSS: solo cuándo vence.'),
    nota: own('Son cuentas hechas con lo anotado en el libro. No se declara nada desde aquí.'),
  };
}

async function toFix(desk: Desk, key: string): Promise<OutObject> {
  const m = await desk.cuadra.fiscal.month(desk.ws, key);
  return {
    mes: period(m.month),
    ...(lacksTaxId(m) ? { falta_su_rnc: own('El negocio no ha puesto su RNC o cédula en Impuestos: sin eso no sale ningún archivo.') } : {}),
    por_arreglar: rows(
      fixes(m).map((i) => ({
        que_pasa: problem(i),
        fecha: day(i.date),
        de: quoteOr(i.description),
        persona: quoteOr(i.contact?.name),
        monto: desk.money(i.totalMinor),
        ref: entityRef(desk, i.ref),
      })),
    ),
  };
}

/**
 * Una nota de crédito resta, como en la pantalla. Y lo que se informó en un mes anterior vuelve en este solo por lo que se
 * retuvo: su ITBIS ya se contó, así que no va en la misma lista, donde alguien lo sumaría otra vez.
 */
async function vouchers(desk: Desk, key: string): Promise<OutObject> {
  const list = await desk.cuadra.fiscal.documents(desk.ws, key);
  const row = (d: (typeof list)[number]): OutObject => {
    const note = isCreditNote(d.number);
    const money = (minor: number) => desk.money(note ? -minor : minor);
    const again = d.reportMonth < key;
    return {
      fecha: day(d.date),
      comprobante: d.number === null ? own('no tiene') : quote(d.number),
      ...(note ? { es: own('nota de crédito: resta') } : {}),
      persona: quoteOr(d.contact?.name),
      de: quoteOr(d.description),
      ...(again ? { ya_informado_en: period(d.reportMonth) } : { sin_impuestos: money(d.baseMinor), itbis: money(d.vatMinor) }),
      ...(d.reportMonth > key ? { se_informa_en: period(d.reportMonth) } : {}),
      ...(d.vatWithheldMinor === 0 ? {} : { itbis_retenido: money(d.vatWithheldMinor) }),
      ...(d.isrWithheldMinor === 0 ? {} : { renta_retenida: money(d.isrWithheldMinor) }),
      total: money(d.totalMinor),
      ref: entityRef(desk, d.ref),
    };
  };
  const side = (which: 'sale' | 'purchase') => rows(list.filter((d) => d.side === which && d.reportMonth >= key).map(row));
  const again = list.filter((d) => d.reportMonth < key);
  return {
    mes: period(key),
    ventas: side('sale'),
    compras: side('purchase'),
    ...(again.length === 0 ? {} : { de_meses_anteriores_solo_por_la_retencion: rows(again.map(row)) }),
  };
}

async function rates(desk: Desk, date: string | undefined): Promise<OutObject> {
  const on = date === undefined ? desk.today : readDay(own('fecha'), date);
  const list = await desk.cuadra.taxes.list(desk.ws, { date: on });
  const applies = { in: own('ventas'), out: own('compras'), both: own('ventas y compras') };
  return {
    en_la_fecha: day(on),
    impuestos: rows(
      list.map((t) => ({ nombre: quote(t.name), tipo: t.kind === 'vat' ? own('se suma al precio') : own('se retiene: se resta de lo que se paga'), tasa: rate(t.rateBp), en: applies[t.appliesTo], vale_desde: dayOr(t.from), vale_hasta: dayOr(t.to) })),
    ),
  };
}

export const impuestos = defineTool({
  name: 'consultar_impuestos',
  title: 'Consultar impuestos',
  description:
    'Los impuestos de un negocio en República Dominicana según lo anotado: cuánto ITBIS (el impuesto a las ventas, 18 %) toca pagar un mes y de dónde sale, también el saldo a favor que arrastra, qué hay que declarar a la DGII (la oficina de impuestos), cuándo vence, si ya se presentó y en qué difiere hoy lo declarado, con qué datos fiscales se contó ese mes, qué comprobantes están mal y qué tasas se usan. No presenta ni paga nada. Para calcular el impuesto de un monto suelto usa calcular.',
  input: object({
    tema: oneOf(TOPICS, 'mes: ITBIS, retenciones y qué declarar. por_arreglar: comprobantes con problemas. comprobantes: ventas y compras del mes con su impuesto. tasas: los impuestos del libro. Por defecto, mes.'),
    mes: text('AAAA-MM. Por defecto, el mes que toca declarar ahora, que suele ser el pasado.'),
    fecha: text('Solo con tasas: las que valían ese día, AAAA-MM-DD. Por defecto, hoy.'),
  }),
  risk: 'read',
  modules: ['taxes'],
  async run(desk, { tema = 'mes', mes, fecha }) {
    if (tema === 'tasas') return { value: await rates(desk, fecha) };
    const key = mes === undefined ? await desk.cuadra.fiscal.monthToFile(desk.ws) : readMonth(own('mes'), mes);
    const value = tema === 'por_arreglar' ? await toFix(desk, key) : tema === 'comprobantes' ? await vouchers(desk, key) : await month(desk, key);
    return { value };
  },
});
