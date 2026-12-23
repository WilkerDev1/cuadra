import { describe, expect, it } from 'vitest';
import { ir17Box, ir17Sheet, type WithheldEntry } from './ir17';

const entry = (id: string, box: number, baseMinor: number, withheldMinor: number, date = '2026-11-20'): WithheldEntry => ({ id, box, date, baseMinor, withheldMinor });
const boxOf = (sheet: ReturnType<typeof ir17Sheet>, box: string) => sheet?.boxes.find((b) => b.box === box);

describe('hoja del IR-17', () => {
  it('agrupa por casilla, con lo que forma cada una', () => {
    const sheet = ir17Sheet({ period: '2026-11', entries: [entry('a', 2, 2_000_000, 300_000), entry('b', 1, 5_000_000, 750_000), entry('c', 2, 1_000_000, 150_000), entry('d', 17, 1_000_000, 30_000)] });
    expect(sheet?.lines).toEqual([
      { box: 1, baseMinor: 5_000_000, rateBp: 1500, taxMinor: 750_000, withheldMinor: 750_000, ids: ['b'], confirmed: true },
      { box: 2, baseMinor: 3_000_000, rateBp: 1500, taxMinor: 450_000, withheldMinor: 450_000, ids: ['a', 'c'], confirmed: true },
      { box: 17, baseMinor: 1_000_000, rateBp: 300, taxMinor: 30_000, withheldMinor: 30_000, ids: ['d'], confirmed: true },
    ]);
    expect(boxOf(sheet, '2')).toMatchObject({ amountMinor: 450_000, ids: ['a', 'c'] });
    expect(boxOf(sheet, '25')).toMatchObject({ amountMinor: 1_230_000, of: ['1', '2', '17'] });
    expect(sheet).toMatchObject({ toPayMinor: 1_230_000, newCreditMinor: 0, checks: [] });
  });

  it('liquida con convenios, retribuciones, saldos y mora', () => {
    const sheet = ir17Sheet({
      period: '2026-11',
      entries: [entry('a', 1, 1_000_000, 150_000)],
      treatiesMinor: 10_000,
      complementaryMinor: 100_000,
      compensableMinor: 1_000,
      paidOnAccountMinor: 2_000,
      previousCreditMinor: 3_000,
      surchargeMinor: 500,
      interestMinor: 200,
    });
    expect(['27', '28', '29', '33', '34', '37'].map((b) => boxOf(sheet, b)?.amountMinor)).toEqual([160_000, 27_000, 187_000, 181_000, 0, 181_700]);
  });

  it('lo que sobra es saldo a favor', () => {
    expect(ir17Sheet({ period: '2026-11', entries: [entry('a', 1, 1000, 150)], previousCreditMinor: 200 })).toMatchObject({ toPayMinor: 0, newCreditMinor: 50 });
  });

  it('usa el formulario y la tasa de cada mes', () => {
    const june = ir17Sheet({ period: '2026-06', entries: [entry('a', 1, 1_000_000, 100_000, '2026-06-30')] });
    expect(june?.lines[0]).toMatchObject({ rateBp: 1000, taxMinor: 100_000 });
    expect(boxOf(june, '34')?.amountMinor).toBe(100_000);
    expect(boxOf(june, '37')).toBeUndefined();
    expect(ir17Sheet({ period: '2025-05', entries: [] })).toBeNull();
  });

  it('dice lo que no cuadra', () => {
    const sheet = ir17Sheet({ period: '2026-11', entries: [entry('a', 2, 1_000_000, 100_000), entry('b', 99, 1, 1), entry('c', 1, 1, 0, '2026-10-31')] });
    expect(sheet?.checks).toEqual([
      { code: 'other_month', ids: ['c'] },
      { code: 'box_unknown', box: 99, ids: ['b'] },
      { code: 'withheld_differs', box: 2, taxMinor: 150_000, withheldMinor: 100_000, ids: ['a'] },
    ]);
  });

  it('una casilla sin tasa en Cuadra lleva lo retenido, sin confirmar', () => {
    expect(ir17Sheet({ period: '2026-11', entries: [entry('a', 3, 1_000_000, 250_000)] })?.lines[0]).toMatchObject({ rateBp: null, taxMinor: 250_000, confirmed: false });
  });

  it('traduce el tipo de retención del 606', () => {
    expect(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'].map(ir17Box)).toEqual([1, 2, 16, 17, 19, 11, 12, 13, 21, null]);
  });
});
