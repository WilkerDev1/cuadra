// Qué toca presentar y hasta cuándo, según el perfil. Puro: recibe el mes y devuelve las fechas.
//
// Fuentes: calendario del contribuyente 2026 y tabla de fechas de la DGII, calendario 2027 de la TSS, Código Tributario
// (arts. 314, 353 y 405), Ley 30-26 (art. 23), Decreto 265-19 y guías de la DGII. El calendario de la DGII llega hasta enero de
// 2027: lo que viene después es la misma regla con los feriados publicados, y sale con `basis: 'calculated'`.
import { addDays, monthRange } from '../../dates';
import { holidaysOf, isBusinessDay, lastBusinessDay, nthBusinessDay, onOrNextBusinessDay, shiftMonth } from './holidays';
import type { FiscalProfile, IsoDate, ProfileQuestion } from './types';

export const OBLIGATION_KEYS = [
  'tss', // seguridad social
  'infotep',
  'ir3', // retenciones de salarios
  'ir13', // su resumen anual
  'ir17', // otras retenciones
  '606',
  '607',
  '608',
  '609',
  'it1', // ITBIS
  'advance', // anticipo del ISR
  'ir1',
  'ir2',
  'assets', // impuesto a los activos
  'rst',
  'rst_quota',
] as const;
export type ObligationKey = (typeof OBLIGATION_KEYS)[number];

/** Lo que conviene explicar junto a la fecha. El texto lo pone la interfaz. */
export type ObligationNote =
  | 'extended' // la DGII la prorrogó
  | 'size_missing' // hace falta la categoría de la empresa para saber cuántos anticipos son
  | 'advance_day_pending' // la ley dice el mes y no el día, o no se sabe cómo empieza en ese cierre
  | 'assets_day_pending' // el día 30 sale del calendario de 2026, no de la ley
  | 'sole_proprietor_form' // la fecha es oficial; con qué formulario y tasa, hay que verlo con el contador
  | 'infotep_weekend' // cae en día no laborable y no se sabe si se corre: se recuerda sin correrlo
  | 'profile_unknown' // depende de algo del perfil a lo que se contestó «no sé»
  | 'rst_rules_pending'; // el reglamento de la Ley 30-26 puede cambiar cuotas y topes

export interface Installment {
  number: number;
  of: number;
  /** Qué parte del total, si la ley la fija. */
  shareBp?: number;
}

export interface Obligation {
  key: ObligationKey;
  /** Lo que se declara: 'AAAA-MM' en las mensuales y en las cuotas (mes en que tocan), 'AAAA' en las anuales. */
  period: string;
  /** El día que dice la regla. */
  nominalDate: IsoDate;
  /** El día en que vence de verdad, después de fines de semana, feriados y prórrogas. */
  dueDate: IsoDate;
  source: string;
  /** false: se enseña el mes, no el día. */
  confirmed: boolean;
  /** official: está en un calendario publicado. calculated: sale de aplicar la regla. */
  basis: 'official' | 'calculated';
  /** Si el mes no tuvo nada. file_zero: se presenta en cero. null: no aplica. */
  whenEmpty: 'file_zero' | 'skip' | 'unknown' | null;
  installment: Installment | null;
  note: ObligationNote | null;
}

const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const PAY_DATES = 'Fechas de pago y calendario del contribuyente, DGII';
const ART_314 = 'Código Tributario, art. 314';
const NEW_314 = 'Ley 30-26, art. 23, y Guía 12 de la DGII';
const RST_GUIDE = 'Decreto 265-19 y guía del RST de la DGII';
/** Primer ejercicio con los anticipos de la Ley 30-26. */
const NEW_ADVANCES = 2027;

/** Meses que cubre un calendario publicado: de la DGII para todo menos la TSS. */
const CALENDARS = {
  dgii: { from: '2026-01', to: '2027-01' },
  tss: { from: '2027-01', to: '2027-12' },
};

/** Fechas que una autoridad cambió, o que se adelantan por prudencia. Se añaden aquí, con su aviso. */
const OVERRIDES: ReadonlyArray<Pick<Obligation, 'key' | 'nominalDate' | 'dueDate' | 'source' | 'confirmed' | 'note'>> = [
  { key: 'it1', nominalDate: '2026-04-20', dueDate: '2026-04-21', source: 'Aviso 05-26 de la DGII', confirmed: true, note: 'extended' },
  // El calendario de 2026 llega a enero de 2027 y no la nombra. Seis meses exactos desde el IR-2 dan el 29.
  { key: 'assets', nominalDate: '2027-01-30', dueDate: '2027-01-29', source: 'Seis meses después del IR-2 (Código Tributario, art. 405); el calendario no la lista', confirmed: false, note: 'assets_day_pending' },
];

interface Draft {
  key: ObligationKey;
  period: string;
  nominalDate: IsoDate;
  /** Último mes del que trata: antes de `profile.since` no hay obligación. */
  covers: string;
  source: string;
  /** next: salta al siguiente laborable. last: ya viene como último laborable. */
  dueDate?: IsoDate;
  confirmed?: boolean;
  whenEmpty?: Obligation['whenEmpty'];
  installment?: Installment;
  note?: ObligationNote;
}

const isSole = (p: FiscalProfile): boolean => p.person === 'natural' && p.soleProprietor === true;
/** Quien retiene ISR y paga el impuesto a los activos: sociedades y negocios de único dueño. */
const isBusiness = (p: FiscalProfile): boolean => p.person === 'company' || isSole(p);
const isRst = (p: FiscalProfile): boolean => p.regime === 'rst_income' || p.regime === 'rst_purchases';
/** El año fiscal de una persona física es el calendario. */
/**
 * El IR-17 le toca seguro cada mes, haya retenido o no: en los demás hace falta saber en qué meses se retuvo.
 */
export const alwaysFilesIr17 = (p: FiscalProfile): boolean =>
  p.regime !== 'none' && isBusiness(p) && !p.unknown?.some((q) => q === 'person' || q === 'regime' || q === 'soleProprietor');
export const closingOf = (p: Pick<FiscalProfile, 'person' | 'fiscalYearEnd'>): string => (p.person === 'company' ? p.fiscalYearEnd : '12-31');

function monthly(p: FiscalProfile, month: string): Draft[] {
  const period = shiftMonth(month, -1);
  const on = (key: ObligationKey, day: number, whenEmpty: Obligation['whenEmpty'], source = PAY_DATES): Draft => ({
    key,
    period,
    covers: period,
    nominalDate: `${month}-${String(day).padStart(2, '0')}`,
    source,
    whenEmpty,
  });
  const out: Draft[] = [];
  if (p.hasEmployees) {
    const third = nthBusinessDay(month, 3);
    out.push({ key: 'tss', period, covers: period, nominalDate: third, dueDate: third, source: 'TSS: tercer día laborable del mes siguiente', whenEmpty: 'unknown' });
    out.push(on('ir3', 10, 'unknown'));
    const tenth = `${month}-10`;
    const pending = isBusinessDay(tenth) ? {} : { confirmed: false, note: 'infotep_weekend' as const };
    out.push({ ...on('infotep', 10, 'unknown', 'Ley 116-80, arts. 24 y 25: los primeros diez días del mes'), dueDate: tenth, ...pending });
  }
  // Lo retenido es de otro y hay que entregarlo, lo haya retenido quien lo haya retenido.
  if (p.withheldMonths?.has(period) === true || (p.regime !== 'none' && isBusiness(p))) out.push(on('ir17', 10, 'unknown'));
  if (p.regime !== 'ordinary') return out;
  // La DGII ha dicho en su comunidad de ayuda que un emisor electrónico no lo envía en cero. No citó la norma.
  out.push(on('606', 15, p.billing === 'electronic' ? 'unknown' : 'file_zero', 'Norma General 07-18, arts. 3 y 8'));
  if (p.billing !== 'electronic') {
    out.push(on('607', 15, 'file_zero', 'Normas Generales 07-18, arts. 4 y 8, y 10-18'));
    out.push(on('608', 15, 'file_zero', 'Norma General 07-18, arts. 5 y 8'));
  }
  if (p.paysAbroad === true || p.abroadMonths?.has(period) === true) out.push(on('609', 15, 'skip', 'Norma General 07-18, arts. 6 y 8'));
  if (p.vatPayer !== false) out.push(on('it1', 20, 'file_zero', 'Código Tributario, art. 353'));
  return out;
}

/** El ejercicio al que la DGII llama «2027» cierra entre junio de 2027 y marzo de 2028 (Aviso 10-26). */
function exercise(p: FiscalProfile, month: string): { number: number; index: number; previousClosing: string } {
  const end = Number(closingOf(p).slice(0, 2));
  const m = Number(month.slice(5));
  const closes = Number(month.slice(0, 4)) + (m > end ? 1 : 0);
  return { number: end === 3 ? closes - 1 : closes, index: (m - end + 12) % 12 || 12, previousClosing: `${closes - 1}-${String(end).padStart(2, '0')}` };
}

const SHARES: Readonly<Record<number, number>> = { 6: 5000, 9: 3000, 12: 2000 };

function advances(p: FiscalProfile, month: string): Draft[] {
  const { number, index, previousClosing } = exercise(p, month);
  const base = { key: 'advance', period: month, covers: previousClosing } as const;
  const twelve = (more: Partial<Draft> = {}): Draft[] => [
    { ...base, nominalDate: `${month}-15`, source: number >= NEW_ADVANCES ? NEW_314 : ART_314, installment: { number: index, of: 12 }, ...more },
  ];
  const three = (more: Partial<Draft> = {}): Draft[] => {
    const shareBp = SHARES[index];
    if (shareBp === undefined) return [];
    return [{ ...base, nominalDate: monthRange(month).to, source: number >= NEW_ADVANCES ? NEW_314 : ART_314, installment: { number: index / 3 - 1, of: 3, shareBp }, ...more }];
  };
  const pending = { confirmed: false, note: 'advance_day_pending' } as const;
  if (number < NEW_ADVANCES) return isBusiness(p) || p.commercialActivity === true ? twelve() : three();
  if (!isBusiness(p)) return three(p.commercialActivity === true ? pending : {});
  switch (p.size) {
    case 'micro':
      return [];
    case 'small':
      return three(pending);
    case 'medium':
    case 'large':
      return twelve();
    case null:
      return twelve({ confirmed: false, note: 'size_missing' });
  }
}

function annual(p: FiscalProfile, month: string): Draft[] {
  const y = Number(month.slice(0, 4));
  const last = { period: String(y - 1), covers: `${y - 1}-12` };
  const out: Draft[] = [];
  if (p.hasEmployees && month.endsWith('-03')) out.push({ key: 'ir13', ...last, nominalDate: `${month}-15`, source: PAY_DATES });

  if (isRst(p)) {
    const end = monthRange(month).to;
    // El RST vence el último día laborable del mes: se adelanta, no se atrasa.
    const rst = (key: 'rst' | 'rst_quota', more: Partial<Draft>): Draft => ({
      key,
      ...last,
      nominalDate: end,
      dueDate: lastBusinessDay(month),
      source: RST_GUIDE,
      ...(y >= 2027 ? { confirmed: false, note: 'rst_rules_pending' as const } : {}),
      ...more,
    });
    if (month.endsWith('-02')) out.push(rst('rst', {}));
    const months = p.regime === 'rst_income' && p.person === 'natural' ? ['02', '08'] : ['03', '06', '09', '12'];
    const i = months.indexOf(month.slice(5));
    if (i >= 0) out.push(rst('rst_quota', { period: month, installment: { number: i + 1, of: months.length } }));
  }
  if (p.regime !== 'ordinary') return out;

  out.push(...advances(p, month));
  if (!isBusiness(p)) {
    if (month.endsWith('-03')) out.push({ key: 'ir1', ...last, nominalDate: `${month}-31`, source: 'Guía 9 y calendario del contribuyente, DGII: 31 de marzo' });
    return out;
  }
  for (const closed of [y - 1, y]) {
    const closingDate = `${closed}-${closingOf(p)}`;
    const year = { period: String(closed), covers: closingDate.slice(0, 7) };
    const first = isSole(p) ? `${closed + 1}-04-30` : addDays(closingDate, 120);
    if (first.startsWith(month)) {
      const source = isSole(p) ? 'Calendario del contribuyente, DGII: negocios de único dueño' : 'Instructivo del IR-2, DGII: 120 días después del cierre';
      out.push({ key: 'ir2', ...year, nominalDate: first, source, ...(isSole(p) ? { note: 'sole_proprietor_form' as const } : {}) });
      out.push({ key: 'assets', ...year, period: month, nominalDate: first, source: 'Código Tributario, art. 405: con la declaración del ISR', installment: { number: 1, of: 2, shareBp: 5000 } });
    }
    const second = shiftMonth(closingDate.slice(0, 7), 10);
    if (second === month) {
      const official = month >= CALENDARS.dgii.from && month <= CALENDARS.dgii.to;
      out.push({
        key: 'assets',
        ...year,
        period: month,
        nominalDate: `${month}-30`,
        source: 'Código Tributario, art. 405, y calendario de 2026 de la DGII: el día 30 del décimo mes tras el cierre',
        installment: { number: 2, of: 2, shareBp: 5000 },
        ...(official ? {} : { confirmed: false, note: 'assets_day_pending' as const }),
      });
    }
  }
  return out;
}

function finish(d: Draft): Obligation {
  const override = OVERRIDES.find((o) => o.key === d.key && o.nominalDate === d.nominalDate);
  const dueDate = override?.dueDate ?? d.dueDate ?? onOrNextBusinessDay(d.nominalDate);
  const confirmed = (override?.confirmed ?? d.confirmed ?? true) && holidaysOf(Number(dueDate.slice(0, 4))).confirmed;
  const calendar = d.key === 'tss' ? CALENDARS.tss : CALENDARS.dgii;
  const published = d.key !== 'infotep';
  const month = d.nominalDate.slice(0, 7);
  return {
    key: d.key,
    period: d.period,
    nominalDate: d.nominalDate,
    dueDate,
    source: override?.source ?? d.source,
    confirmed,
    basis: published && confirmed && month >= calendar.from && month <= calendar.to ? 'official' : 'calculated',
    whenEmpty: d.whenEmpty ?? null,
    installment: d.installment ?? null,
    note: override?.note ?? d.note ?? null,
  };
}

const ORDER: readonly ObligationKey[] = ['tss', 'ir3', 'infotep', 'ir17', 'ir13', '606', '607', '608', '609', 'it1', 'advance', 'ir1', 'ir2', 'assets', 'rst', 'rst_quota'];

function assertMonth(month: string): void {
  if (!MONTH.test(month)) throw new RangeError(`mes inválido: ${month}`);
}

/** Lo que podría ser cada respuesta que falta. */
const ALTERNATIVES: { readonly [K in ProfileQuestion]: ReadonlyArray<FiscalProfile[K]> } = {
  person: ['natural', 'company'],
  regime: ['ordinary', 'rst_income', 'rst_purchases', 'none'],
  size: ['micro', 'small', 'medium', 'large'],
  fiscalYearEnd: ['12-31', '03-31', '06-30', '09-30'],
  billing: ['none', 'paper', 'electronic', 'mixed'],
  hasEmployees: [false, true],
  soleProprietor: [false, true],
  vatPayer: [false, true],
  commercialActivity: [false, true],
  paysAbroad: [false, true],
};
/** De estas se enseña también lo que solo tocaría con la otra respuesta: más vale preguntarlo que callarlo. */
const ASK: ReadonlySet<ProfileQuestion> = new Set(['hasEmployees', 'soleProprietor', 'paysAbroad']);
const sameDue = (a: Obligation, b: Obligation): boolean => a.key === b.key && a.period === b.period && a.dueDate === b.dueDate && a.installment?.of === b.installment?.of;

/**
 * Lo que vence en ese mes ('AAAA-MM'), en orden de fecha. Lo del mes anterior se declara en este. Lo que cambiaría con
 * alguna de las respuestas que faltan sale sin confirmar.
 */
export function obligationsFor(p: FiscalProfile, month: string): Obligation[] {
  assertMonth(month);
  const out = dueIn(p, month);
  for (const question of p.unknown ?? []) {
    for (const value of ALTERNATIVES[question]) {
      const other = dueIn({ ...p, [question]: value }, month);
      for (const o of out) if (!other.some((x) => sameDue(o, x))) Object.assign(o, { confirmed: false, basis: 'calculated', note: o.note ?? 'profile_unknown' } satisfies Partial<Obligation>);
      if (ASK.has(question)) out.push(...other.filter((o) => !out.some((x) => sameDue(o, x))).map((o): Obligation => ({ ...o, confirmed: false, basis: 'calculated', note: 'profile_unknown' })));
    }
  }
  return out.sort(byDue);
}

export const byDue = (a: Obligation, b: Obligation): number => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : ORDER.indexOf(a.key) - ORDER.indexOf(b.key));

function dueIn(p: FiscalProfile, month: string): Obligation[] {
  // Una fecha de fin de mes puede saltar al siguiente: se miran los dos y manda el día en que vence.
  return [shiftMonth(month, -1), month]
    .flatMap((m) => [...monthly(p, m), ...annual(p, m)])
    .filter((d) => p.since === undefined || d.covers >= p.since)
    .map(finish)
    .filter((o) => o.dueDate.startsWith(month))
    .sort(byDue);
}

/**
 * Todo lo que podría vencer ese mes con otras respuestas, cada cosa una vez y primero con lo más parecido a las suyas: para
 * poner fecha a algo que se presentó y que hoy ya no tocaría.
 */
export function obligationsAnyway(p: FiscalProfile, month: string): Obligation[] {
  assertMonth(month);
  const { since: _since, unknown: _unknown, ...rest } = p;
  const vary = (from: readonly FiscalProfile[], ...keys: ProfileQuestion[]): FiscalProfile[] =>
    keys.reduce((list, key) => list.flatMap((x) => [x, ...ALTERNATIVES[key].filter((v) => v !== x[key]).map((v): FiscalProfile => ({ ...x, [key]: v }))]), [...from]);
  const all: FiscalProfile = { ...rest, billing: 'paper', hasEmployees: true, vatPayer: true, paysAbroad: true };
  // El tamaño y el cierre solo mueven lo anual de una sociedad del régimen ordinario.
  const others = [...vary([all], 'regime', 'person', 'soleProprietor'), ...vary([{ ...all, regime: 'ordinary', person: 'company' }], 'size', 'fiscalYearEnd')];
  const out = new Map<string, Obligation>();
  for (const other of others) for (const o of dueIn(other, month)) if (!out.has(`${o.key}|${o.period}`)) out.set(`${o.key}|${o.period}`, o);
  return [...out.values()];
}

/** Lo mismo para varios meses, los dos incluidos. */
export function obligationsBetween(p: FiscalProfile, from: string, to: string): Obligation[] {
  assertMonth(from);
  assertMonth(to);
  const out: Obligation[] = [];
  for (let m = from; m <= to; m = shiftMonth(m, 1)) out.push(...obligationsFor(p, m));
  return out;
}

export interface Exemption {
  key: ObligationKey;
  reason: 'rst' | 'electronic' | 'micro';
  source: string;
  confirmed: boolean;
}

/** Lo que otros presentan y este perfil no, con el motivo: para poder decirlo en vez de callarlo. */
export function exemptionsFor(p: FiscalProfile, month: string): Exemption[] {
  assertMonth(month);
  if (isRst(p)) {
    const keys: ObligationKey[] = ['606', '607', '608', 'it1', 'advance', ...(isBusiness(p) ? (['assets'] as const) : [])];
    return keys.map((key) => ({ key, reason: 'rst', source: RST_GUIDE, confirmed: true }));
  }
  if (p.regime !== 'ordinary') return [];
  const out: Exemption[] = [];
  if (p.billing === 'electronic') {
    // Lo dijo la DGII el 30 de noviembre de 2026 y en su ayuda; la norma que lo respalde no se encontró.
    for (const key of ['607', '608'] as const) out.push({ key, reason: 'electronic', source: 'Comunicado de la DGII del 30 de noviembre de 2026', confirmed: false });
  }
  if (isBusiness(p) && p.size === 'micro' && exercise(p, month).number >= NEW_ADVANCES) out.push({ key: 'advance', reason: 'micro', source: `${NEW_314}: párr. III`, confirmed: true });
  return out;
}
