import { describe, expect, it } from 'vitest';
import { BUNDLED_TEMPLATES } from '../../templates';
import { chartKindOf, compareCodes, defaultChart, ENGINE_KEYS, isLedgerCode, nextCode, type ChartKind } from './catalog';
import { buildChart, stableId, type ChartCategory, type ChartInput } from './chart';
import { fiscalYearOf, lastYearRange } from './fiscal';
import { proposeAccount } from './propose';

const KINDS: ChartKind[] = ['business', 'professional', 'organization', 'personal'];
const category = (over: Partial<ChartCategory> & Pick<ChartCategory, 'id' | 'label'>): ChartCategory => ({ fieldId: 'cat', key: null, appliesTo: 'both', active: true, mergedIntoId: null, ...over });
const input = (over: Partial<ChartInput> = {}): ChartInput => ({
  workspaceId: 'w', templateId: 'negocio', money: [{ id: 'caja', name: 'Caja', type: 'cash' }, { id: 'visa', name: 'Visa', type: 'card' }], categories: [], taxes: [], stored: [], links: [], ...over,
});
const ANY = '2026-06-15';

describe('catálogo de serie', () => {
  it.each(KINDS)('%s: códigos y claves únicos, válidos, en su clase y con todo lo que pide el motor', (kind) => {
    const chart = defaultChart(kind);
    expect(new Set(chart.map((a) => a.code)).size).toBe(chart.length);
    expect(new Set(chart.map((a) => a.key)).size).toBe(chart.length);
    expect(new Set(chart.map((a) => a.name)).size).toBe(chart.length);
    for (const a of chart) expect(isLedgerCode(a.code), a.code).toBe(true);
    for (const key of ENGINE_KEYS) expect(chart.some((a) => a.key === key), key).toBe(true);
  });
  it('códigos: orden por tramos, el siguiente libre y la forma', () => {
    expect(['1.1.10', '1.1.2', '1.1', '2'].sort(compareCodes)).toEqual(['1.1', '1.1.2', '1.1.10', '2']);
    expect(nextCode('1.1.1', ['1.1.1.01', '1.1.1.09', '1.1.10.40'])).toBe('1.1.1.10');
    expect(nextCode('9', [])).toBe('9.01');
    for (const bad of ['', '0.1', '1.', '1..2', 'a', ' 1', '1.x']) expect(isLedgerCode(bad), bad).toBe(false);
  });
});

describe('propuesta para las categorías', () => {
  it('toda categoría de toda plantilla tiene cuenta, y ninguna va a sin clasificar', () => {
    for (const t of BUNDLED_TEMPLATES) {
      const keys = new Set(defaultChart(chartKindOf(t.id)).map((a) => a.key));
      for (const f of t.fields.filter((x) => x.role === 'category')) {
        for (const o of f.options ?? []) {
          for (const d of o.appliesTo === 'in' || o.appliesTo === 'out' ? [o.appliesTo] : (['in', 'out'] as const)) {
            expect(proposeAccount({ key: o.key, label: o.label, appliesTo: 'both' }, d, keys), `${t.id}.${o.key}`).toMatch(/^(?!unclassified)/);
          }
        }
      }
    }
  });
  it('las que crea la persona, por sus palabras; lo desconocido no se adivina', () => {
    const keys = new Set(defaultChart('business').map((a) => a.key));
    const guess = (label: string, d: 'in' | 'out') => proposeAccount({ key: null, label, appliesTo: d }, d, keys);
    expect(guess('Gasolina de la motora', 'out')).toBe('transport');
    expect(guess('Pago préstamo Ademi', 'out')).toBe('loans');
    expect(guess('Intereses del préstamo', 'out')).toBe('interest_expense');
    expect(guess('NÓMINA', 'out')).toBe('payroll');
    expect(guess('Comisiones del banco', 'out')).toBe('bank_fees');
    expect(guess('Ventas al por mayor', 'in')).toBe('sales');
    expect(guess('Fulano', 'in')).toBeNull();
    expect(guess('San Juan', 'out')).toBeNull();
  });
});

describe('catálogo de un espacio', () => {
  it('sin nada guardado: ids estables, cada cuenta de dinero en la suya y la tarjeta en el pasivo', () => {
    const a = buildChart(input());
    const b = buildChart(input());
    expect(a.accounts).toEqual(b.accounts);
    expect(a.started).toBe(false);
    expect(a.resolve({ to: 'money', id: 'caja' }, ANY)).toMatchObject({ code: '1.1.1.01', name: 'Caja', class: 'asset', moneyAccountIds: ['caja'], stored: false });
    expect(a.resolve({ to: 'money', id: 'visa' }, ANY)).toMatchObject({ code: '2.1.2.01', name: 'Visa', class: 'liability' });
    expect(stableId('w', 'x')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(stableId('w', 'x')).not.toBe(stableId('v', 'x'));
  });
  it('una devolución va a la misma cuenta que la compra; lo fusionado, a donde su destino', () => {
    const chart = buildChart(input({ categories: [
      category({ id: 'merc', label: 'Mercancía', appliesTo: 'out' }), category({ id: 'vieja', label: 'Fulano', appliesTo: 'out', mergedIntoId: 'merc' }), category({ id: 'rara', label: 'Fulano' }),
    ] }));
    const name = (id: string, direction: 'in' | 'out') => chart.resolve({ to: 'option', id, direction }, ANY).systemKey;
    expect(name('merc', 'out')).toBe('cost_of_sales');
    expect(name('merc', 'in')).toBe('cost_of_sales');
    expect(name('vieja', 'out')).toBe('cost_of_sales');
    expect(name('rara', 'in')).toBe('unclassified_in');
    expect(name('no existe', 'out')).toBe('unclassified_out');
  });
  it('manda el enlace más reciente que no pase de la fecha del apunte', () => {
    const base = buildChart(input());
    const id = (key: string) => base.accounts.find((a) => a.systemKey === key)!.id;
    const chart = buildChart(input({
      categories: [category({ id: 'luz', label: 'Luz', appliesTo: 'out' })],
      links: [{ source: 'option_out', sourceId: 'luz', ledgerAccountId: id('rent'), fromDate: '2026-04-01' }, { source: 'option_out', sourceId: 'luz', ledgerAccountId: id('supplies'), fromDate: null }],
    }));
    const at = (date: string) => chart.resolve({ to: 'option', id: 'luz', direction: 'out' }, date).systemKey;
    expect([at('2026-03-31'), at('2026-04-01'), at('2027-01-01')]).toEqual(['supplies', 'rent', 'rent']);
    expect(chart.boundaries).toEqual(['2026-04-01']);
  });
  it('un código de serie que ya usa otra cuenta no choca: toma el siguiente', () => {
    const chart = buildChart(input({ stored: [{ id: 'mia', workspaceId: 'w', code: '1.1.2.01', name: 'La mía', class: 'asset', systemKey: null, archivedAt: null }] }));
    expect(chart.system('receivable').code).toBe('1.1.2.02');
    expect(new Set(chart.accounts.map((a) => a.code)).size).toBe(chart.accounts.length);
  });
});

it('año fiscal y el mismo tramo del año pasado', () => {
  expect(fiscalYearOf('2026-06-15', 1)).toEqual({ from: '2026-01-01', to: '2026-12-31', label: '2026' });
  expect(fiscalYearOf('2026-06-15', 7)).toEqual({ from: '2025-07-01', to: '2026-06-30', label: '2025-2026' });
  expect(fiscalYearOf('2026-07-01', 7)).toEqual({ from: '2026-07-01', to: '2027-06-30', label: '2026-2027' });
  expect(lastYearRange('2025-02-01', '2025-02-28')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
  // Un año que va por el 28 de febrero se compara con los mismos días: el 29 del bisiesto no entra.
  expect(lastYearRange('2025-01-01', '2025-02-28', true)).toEqual({ from: '2024-01-01', to: '2024-02-28' });
  expect(lastYearRange('2026-01-01', '2026-06-15')).toEqual({ from: '2025-01-01', to: '2025-06-15' });
});
