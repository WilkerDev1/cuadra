import { describe, expect, it } from 'vitest';
import { exemptionsFor, obligationsBetween, obligationsFor, type Obligation, type ObligationKey } from './obligations';
import type { FiscalProfile } from './types';

const profile = (more: Partial<FiscalProfile> = {}): FiscalProfile => ({
  legalName: 'Ejemplo Ficticio SRL',
  taxId: { kind: 'rnc', value: '900001239' },
  person: 'company',
  regime: 'ordinary',
  size: 'medium',
  fiscalYearEnd: '12-31',
  billing: 'mixed',
  hasEmployees: true,
  ...more,
});
const PROFESSIONAL = profile({ person: 'natural', size: null, hasEmployees: false });
const month = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;
const year = (p: FiscalProfile, y: number): Obligation[] => obligationsBetween(p, month(y, 1), month(y, 12));
const dates = (list: Obligation[], key: ObligationKey) => list.filter((o) => o.key === key).map((o) => o.dueDate);
const days = (list: Obligation[], key: ObligationKey) => dates(list, key).map((d) => Number(d.slice(8)));
const keys = (list: Obligation[]) => [...new Set(list.map((o) => o.key))].sort();

describe('calendario oficial de 2026 (DGII), sociedad con empleados', () => {
  const all = [...year(profile({ size: 'small' }), 2026), ...obligationsFor(profile(), '2027-01')];
  it.each<[ObligationKey, number[]]>([
    ['ir3', [12, 10, 10, 10, 11, 10, 10, 10, 10, 12, 10, 10, 11]],
    ['ir17', [12, 10, 10, 10, 11, 10, 10, 10, 10, 12, 10, 10, 11]],
    ['606', [15, 16, 16, 15, 15, 15, 15, 17, 15, 15, 16, 15, 15]],
    ['607', [15, 16, 16, 15, 15, 15, 15, 17, 15, 15, 16, 15, 15]],
    ['608', [15, 16, 16, 15, 15, 15, 15, 17, 15, 15, 16, 15, 15]],
    ['advance', [15, 16, 16, 15, 15, 15, 15, 17, 15, 15, 16, 15, 15]],
    ['it1', [20, 20, 20, 21, 20, 22, 20, 20, 21, 20, 20, 21, 20]], // abril: prorrogado del 20 al 21 (Aviso 05-26)
  ])('%s', (key, expected) => {
    expect(days(all, key)).toEqual(expected);
    expect(all.filter((o) => o.key === key).every((o) => o.confirmed && o.basis === 'official')).toBe(true);
  });
  it('la prórroga conserva la fecha de siempre y dice de dónde sale', () => {
    expect(all.find((o) => o.key === 'it1' && o.period === '2026-03')).toMatchObject({ nominalDate: '2026-04-20', dueDate: '2026-04-21', source: expect.stringContaining('05-26'), note: 'extended' });
  });
  it('resumen anual de salarios', () => {
    expect(dates(all, 'ir13')).toEqual(['2026-03-16']);
  });
});

describe('2027: enero oficial y el resto calculado', () => {
  const all = year(profile(), 2027);
  it.each<[ObligationKey, number[]]>([
    ['tss', [7, 3, 3, 5, 5, 3, 5, 4, 3, 5, 3, 3]],
    ['ir17', [11, 10, 10, 12, 10, 10, 12, 10, 10, 11, 10, 10]],
    ['606', [15, 15, 15, 15, 17, 15, 15, 17, 15, 15, 15, 15]],
    ['advance', [15, 15, 15, 15, 17, 15, 15, 17, 15, 15, 15, 15]],
    ['it1', [20, 22, 22, 20, 20, 21, 20, 20, 20, 20, 22, 20]],
  ])('%s', (key, expected) => {
    expect(days(all, key)).toEqual(expected);
  });
  it('dice cuáles se calcularon', () => {
    const vat = all.filter((o) => o.key === 'it1');
    expect(vat.map((o) => o.basis)).toEqual(['official', ...Array<string>(11).fill('calculated')]);
    expect(vat.every((o) => o.confirmed)).toBe(true); // el día 20 y los feriados sí están publicados
    expect(all.filter((o) => o.key === 'tss').every((o) => o.basis === 'official')).toBe(true);
  });
  it('un año sin feriados publicados no se da por confirmado', () => {
    expect(obligationsFor(profile(), '2029-05').every((o) => !o.confirmed)).toBe(true);
  });
});

describe('periodo que se declara', () => {
  it('lo de diciembre vence en enero', () => {
    const jan = obligationsFor(profile(), '2027-01');
    expect(jan.filter((o) => ['606', 'ir17', 'it1', 'tss'].includes(o.key)).map((o) => o.period)).toEqual(['2026-12', '2026-12', '2026-12', '2026-12']);
  });
  it('sale en orden de vencimiento y sin repetirse', () => {
    const all = year(profile(), 2026);
    expect(all.map((o) => o.dueDate)).toEqual(all.map((o) => o.dueDate).sort());
    const ids = all.map((o) => `${o.key}|${o.period}|${o.installment?.number ?? 0}`);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('el día 10 en domingo pasa al lunes', () => {
    expect(obligationsFor(profile(), '2027-01').find((o) => o.key === 'ir17')).toMatchObject({ nominalDate: '2027-01-10', dueDate: '2027-01-11' });
  });
  it('lo que salta de mes aparece en el mes en que vence', () => {
    // 30 de octubre de 2027 es sábado.
    expect(obligationsFor(profile(), '2027-10').some((o) => o.key === 'assets')).toBe(false);
    expect(obligationsFor(profile(), '2027-11').find((o) => o.key === 'assets')).toMatchObject({ nominalDate: '2027-10-30', dueDate: '2027-11-01', confirmed: false });
  });
  it('desde cuándo declara', () => {
    const p = profile({ since: '2026-11' });
    expect(obligationsFor(p, '2026-11')).toEqual([]);
    const dec = obligationsFor(p, '2026-12').map((o) => o.key);
    expect(dec).toContain('606');
    expect(dec).not.toContain('advance'); // el anticipo sale del impuesto del ejercicio anterior, y no hubo
    expect(obligationsFor(p, '2027-04').map((o) => o.key)).toEqual(expect.arrayContaining(['ir2', 'advance']));
  });
  it('un mes mal escrito es un error, no un calendario vacío', () => {
    expect(() => obligationsFor(profile(), '2026-13')).toThrow(RangeError);
    expect(() => obligationsFor(profile(), 'enero')).toThrow(RangeError);
  });
});

describe('quién tiene qué', () => {
  it.each<[string, FiscalProfile, ObligationKey[]]>([
    ['sociedad con empleados', profile(), ['606', '607', '608', 'advance', 'assets', 'infotep', 'ir13', 'ir17', 'ir2', 'ir3', 'it1', 'tss']],
    ['sociedad sin empleados', profile({ hasEmployees: false }), ['606', '607', '608', 'advance', 'assets', 'ir17', 'ir2', 'it1']],
    ['paga servicios al exterior', profile({ hasEmployees: false, paysAbroad: true }), ['606', '607', '608', '609', 'advance', 'assets', 'ir17', 'ir2', 'it1']],
    ['emisor electrónico: 606 sí, 607 y 608 no', profile({ hasEmployees: false, billing: 'electronic' }), ['606', 'advance', 'assets', 'ir17', 'ir2', 'it1']],
    ['no es contribuyente del ITBIS', profile({ hasEmployees: false, vatPayer: false }), ['606', '607', '608', 'advance', 'assets', 'ir17', 'ir2']],
    ['profesional: no retiene ISR ni paga activos', PROFESSIONAL, ['606', '607', '608', 'advance', 'ir1', 'it1']],
    ['negocio de único dueño: sí retiene', { ...PROFESSIONAL, soleProprietor: true, size: 'small' }, ['606', '607', '608', 'advance', 'assets', 'ir17', 'ir2', 'it1']],
    ['RST por compras, persona física', { ...PROFESSIONAL, regime: 'rst_purchases' }, ['rst', 'rst_quota']],
    ['RST por ingresos, persona física', { ...PROFESSIONAL, regime: 'rst_income' }, ['rst', 'rst_quota']],
    ['RST, sociedad con empleados', profile({ regime: 'rst_income' }), ['infotep', 'ir13', 'ir17', 'ir3', 'rst', 'rst_quota', 'tss']],
    ['sin régimen', { ...PROFESSIONAL, regime: 'none' }, []],
    ['sin régimen, con empleados', { ...PROFESSIONAL, regime: 'none', hasEmployees: true }, ['infotep', 'ir13', 'ir3', 'tss']],
  ])('%s', (_name, p, expected) => {
    expect(keys(year(p, 2026))).toEqual(expected);
  });

  it('lo que no toca también se explica', () => {
    expect(exemptionsFor(profile({ billing: 'electronic' }), '2026-12')).toEqual([
      expect.objectContaining({ key: '607', reason: 'electronic', confirmed: false }),
      expect.objectContaining({ key: '608', reason: 'electronic', confirmed: false }),
    ]);
    expect(exemptionsFor(profile({ regime: 'rst_purchases' }), '2026-12').map((e) => [e.key, e.reason])).toEqual([
      ['606', 'rst'],
      ['607', 'rst'],
      ['608', 'rst'],
      ['it1', 'rst'],
      ['advance', 'rst'],
      ['assets', 'rst'],
    ]);
    expect(exemptionsFor(profile({ size: 'micro' }), '2026-12')).toEqual([]);
    expect(exemptionsFor(profile({ size: 'micro' }), '2027-02')).toEqual([expect.objectContaining({ key: 'advance', reason: 'micro' })]);
    expect(exemptionsFor(profile(), '2026-12')).toEqual([]);
  });

  it('qué hacer con un mes sin nada', () => {
    const list = obligationsFor(profile({ paysAbroad: true }), '2026-12');
    expect(Object.fromEntries(list.map((o) => [o.key, o.whenEmpty]))).toMatchObject({ 606: 'file_zero', 607: 'file_zero', 608: 'file_zero', 609: 'skip', it1: 'file_zero', ir17: 'unknown' });
  });
});

describe('anuales, según el cierre', () => {
  // Calendario oficial de 2026: IR-2 y las dos cuotas del impuesto a los activos.
  it.each([
    ['09-30', '2026-01-28', '2026-07-30'],
    ['12-31', '2026-04-30', '2026-10-30'],
    ['03-31', '2026-07-29', '2026-01-30'],
    ['06-30', '2026-10-28', '2026-04-30'],
  ] as const)('cierre %s: IR-2 el %s y segunda cuota de activos el %s', (fiscalYearEnd, ir2, second) => {
    const all = year(profile({ fiscalYearEnd }), 2026);
    expect(dates(all, 'ir2')).toEqual([ir2]);
    const assets = all.filter((o) => o.key === 'assets');
    expect(assets.map((o) => [o.installment?.number, o.dueDate])).toEqual(expect.arrayContaining([[1, ir2], [2, second]]));
    expect(assets).toHaveLength(2);
  });
  it('periodo: el año en que cierra', () => {
    expect(year(profile({ fiscalYearEnd: '06-30' }), 2026).find((o) => o.key === 'ir2')).toMatchObject({ period: '2026', source: expect.stringContaining('120 días') });
    expect(year(profile(), 2026).find((o) => o.key === 'ir2')?.period).toBe('2025');
  });
  it('la segunda cuota de un cierre de marzo, en enero de 2027, no está en el calendario: se avisa antes', () => {
    expect(year(profile({ fiscalYearEnd: '03-31' }), 2027).find((o) => o.key === 'assets' && o.installment?.number === 2)).toMatchObject({ dueDate: '2027-01-29', confirmed: false });
  });
  it('persona física: 31 de marzo, sin mirar el cierre', () => {
    expect(year({ ...PROFESSIONAL, fiscalYearEnd: '06-30' }, 2026).find((o) => o.key === 'ir1')).toMatchObject({ dueDate: '2026-03-31', period: '2025' });
  });
  it('negocio de único dueño: 30 de abril; la fecha es oficial y el formulario no está claro', () => {
    expect(year({ ...PROFESSIONAL, soleProprietor: true }, 2026).find((o) => o.key === 'ir2')).toMatchObject({ dueDate: '2026-04-30', note: 'sole_proprietor_form', confirmed: true });
  });
});

describe('RST', () => {
  it('ingresos, persona física: declaración y dos cuotas', () => {
    const all = year({ ...PROFESSIONAL, regime: 'rst_income' }, 2026);
    expect(dates(all, 'rst')).toEqual(['2026-02-26']); // el 27 es feriado: se adelanta
    expect(dates(all, 'rst_quota')).toEqual(['2026-02-26', '2026-08-31']);
  });
  it.each([
    ['compras, persona física', { ...PROFESSIONAL, regime: 'rst_purchases' as const }],
    ['ingresos, sociedad', profile({ regime: 'rst_income', hasEmployees: false })],
  ])('%s: cuatro cuotas', (_name, p) => {
    expect(dates(year(p, 2026), 'rst_quota')).toEqual(['2026-03-31', '2026-06-30', '2026-09-30', '2026-12-31']);
  });
  it('desde 2027 pesa un reglamento que no ha salido', () => {
    expect(year({ ...PROFESSIONAL, regime: 'rst_income' }, 2027).filter((o) => o.key.startsWith('rst')).map((o) => [o.dueDate, o.confirmed, o.note])).toEqual([
      ['2027-02-26', false, 'rst_rules_pending'],
      ['2027-02-26', false, 'rst_rules_pending'],
      ['2027-08-31', false, 'rst_rules_pending'],
    ]);
  });
});

describe('anticipos', () => {
  const advance = (p: FiscalProfile, y: number) => year(p, y).filter((o) => o.key === 'advance');
  it('2026: sociedad de cualquier tamaño, doce', () => {
    for (const size of ['micro', 'small', 'medium', 'large', null] as const) expect(advance(profile({ size }), 2026)).toHaveLength(12);
  });
  it('2026: profesional, tres; con actividad comercial, doce', () => {
    expect(advance(PROFESSIONAL, 2026).map((o) => [o.dueDate, o.installment, o.confirmed])).toEqual([
      ['2026-06-30', { number: 1, of: 3, shareBp: 5000 }, true],
      ['2026-09-30', { number: 2, of: 3, shareBp: 3000 }, true],
      ['2026-12-31', { number: 3, of: 3, shareBp: 2000 }, true],
    ]);
    expect(advance({ ...PROFESSIONAL, commercialActivity: true }, 2026)).toHaveLength(12);
  });
  it('2027: micro ninguno, pequeña tres, mediana y grande doce', () => {
    expect(advance(profile({ size: 'micro' }), 2027)).toEqual([]);
    expect(advance(profile({ size: 'small' }), 2027).map((o) => [o.nominalDate, o.confirmed, o.note])).toEqual([
      ['2027-06-30', false, 'advance_day_pending'],
      ['2027-09-30', false, 'advance_day_pending'],
      ['2027-12-31', false, 'advance_day_pending'],
    ]);
    expect(advance(profile({ size: 'medium' }), 2027)).toHaveLength(12);
    expect(advance(profile({ size: 'large' }), 2027).every((o) => o.confirmed)).toBe(true);
  });
  it('2027: profesional, las mismas tres fechas y confirmadas; con negocio, por confirmar', () => {
    expect(advance(PROFESSIONAL, 2027).map((o) => [o.dueDate, o.confirmed])).toEqual([['2027-06-30', true], ['2027-09-30', true], ['2027-12-31', true]]);
    expect(advance({ ...PROFESSIONAL, commercialActivity: true }, 2027).map((o) => [o.dueDate, o.confirmed])).toEqual([['2027-06-30', false], ['2027-09-30', false], ['2027-12-31', false]]);
  });
  it('2027 sin saber el tamaño: se avisa de lo más exigente y se pide el dato', () => {
    const list = advance(profile({ size: null }), 2027);
    expect(list).toHaveLength(12);
    expect(list.every((o) => !o.confirmed && o.note === 'size_missing')).toBe(true);
  });
  it('otros cierres: el ejercicio 2027 empieza antes y nada de eso está confirmado', () => {
    const list = advance(profile({ size: 'small', fiscalYearEnd: '06-30' }), 2027);
    // Ejercicio de julio de 2026 a junio de 2027: meses 6, 9 y 12 son diciembre, marzo y junio.
    expect(list.map((o) => o.nominalDate)).toEqual(['2027-03-31', '2027-06-30', '2027-12-31']);
    expect(list.every((o) => !o.confirmed)).toBe(true);
  });
});

describe('INFOTEP', () => {
  const at = (month: string) => obligationsFor(profile(), month).find((o) => o.key === 'infotep');
  it('es el día 10, sin correrlo', () => {
    expect(at('2027-02')).toMatchObject({ dueDate: '2027-02-10', period: '2027-01', confirmed: true, basis: 'calculated', note: null });
    // El 10 de abril de 2027 es sábado.
    expect(at('2027-04')).toMatchObject({ dueDate: '2027-04-10', confirmed: false, note: 'infotep_weekend' });
  });
});

describe('un mes sin movimientos', () => {
  const empty = (billing: FiscalProfile['billing'], key: string) => obligationsFor(profile({ billing }), '2027-02').find((o) => o.key === key)?.whenEmpty;
  it('se envía en cero, salvo donde la DGII lo ha dicho sin citar la norma', () => {
    expect(empty('paper', '606')).toBe('file_zero');
    expect(empty('electronic', '606')).toBe('unknown');
    expect(empty('electronic', 'it1')).toBe('file_zero');
  });
});
