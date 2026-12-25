import { describe, expect, it } from 'vitest';
import type { DebtPlan, DebtStatus } from '../../../core';
import { t } from '../../../i18n';
import { formatMoney } from '../../../i18n/format';
import { comingOf, countText, endText, nextText, payoffText, roadScale, viewOf } from './debts';

const TODAY = '2026-06-15';
const money = (n: number) => formatMoney(n);
const plan = (over: Partial<DebtPlan> = {}): DebtPlan => ({
  debtId: 'd', name: 'Carro', side: 'owe', contactId: null, scheduleId: 's', chargedMinor: 19_600_000, paidMinor: 4_200_000, balanceMinor: 15_400_000, startDate: '2025-12-15',
  quotaMinor: 920_000, interestMinor: 220_000, done: 6, total: 28, next: '2026-07-05', late: 0, end: '2028-04-05', why: null, shortMinor: 0, ahead: [], ...over,
});

describe('la línea de meses', () => {
  it('va del que empezó antes al que acaba más tarde, con hoy en su sitio', () => {
    const s = roadScale([plan(), plan({ startDate: '2026-06-01', end: '2026-09-05' })], TODAY);
    expect(s.place('2025-12-15')).toBe(0);
    expect(s.place('2028-04-05')).toBe(1);
    expect(s.today).toBeCloseTo(6 / 27.7, 2);
    // Seis meses entre marcas; la de julio la tapa «Hoy».
    expect(s.ticks.map((x) => x.label)).toEqual(['2026', '2027', 'jul', '2028']);
  });
  it('corta: meses con su nombre, y al menos seis por delante', () => {
    expect(roadScale([plan({ startDate: '2026-06-01', end: '2026-10-05' })], TODAY).ticks.map((x) => x.label)).toEqual(['sep', 'nov']);
  });
  it('una hipoteca no aplasta a las demás: a los ocho años se corta, y lo viejo a uno', () => {
    const s = roadScale([plan({ startDate: '2015-01-01', end: '2046-01-01' })], TODAY);
    expect([s.place('2015-01-01'), s.place('2046-01-01')]).toEqual([0, 1]);
    expect(s.today).toBeCloseTo(12 / 108, 2);
    expect(s.ticks.map((x) => x.label)).toEqual(['2028', '2030', '2032']);
  });
});

describe('lo que dice su camino', () => {
  it('por cuál va, qué toca y cuándo acaba', () => {
    const p = plan();
    expect([countText(p, t), nextText(p, TODAY, t, money), endText(p, TODAY, t, money)]).toEqual(['Cuota 7 de 28', 'RD$9,200.00 el 5 jul', 'En cero en abril 2028']);
    expect(endText(plan({ end: '2026-07-05' }), TODAY, t, money)).toBe('En cero el 5 jul');
    expect(nextText(plan({ late: 2, next: '2026-05-05' }), TODAY, t, money)).toBe('2 cuotas atrasadas');
    expect(nextText(plan({ next: TODAY }), TODAY, t, money)).toBe('RD$9,200.00 hoy');
  });
  it('sin fecha final, dice qué falta para saberla', () => {
    const gap = (over: Partial<DebtPlan>) => endText(plan({ end: null, total: null, ...over }), TODAY, t, money);
    expect(gap({ why: 'unpaid' })).toBe('Con la primera cuota se sabrá cuándo acaba');
    expect(gap({ why: 'short', shortMinor: 800_000 })).toBe('Con estas cuotas faltarían RD$8,000.00');
    expect(countText(plan({ total: null, done: 0 }), t)).toBe('Ninguna cuota pagada');
  });
  it('poniendo más, con interés la fecha es la más tardía', () => {
    expect(payoffText(plan(), '2027-08-05', 8, TODAY, t)).toBe('En cero en agosto 2027 a más tardar, 8 cuotas menos');
    expect(payoffText(plan({ interestMinor: 0 }), '2027-08-05', 1, TODAY, t)).toBe('En cero en agosto 2027, una cuota menos');
    expect(payoffText(plan(), '2028-04-05', 0, TODAY, t)).toBe('En cero en abril 2028');
  });
});

describe('qué toca', () => {
  it('cuotas y vencimientos juntos, por su día; lo que no tiene fecha no sale', () => {
    const loose = (id: string, nextDueDate: string | null) => ({ id, side: 'owed', contactId: 'ana', name: id, nextDueDate, balanceMinor: 5_000 }) as DebtStatus;
    expect(comingOf([plan()], [loose('tarde', '2026-08-01'), loose('ayer', '2026-06-14'), loose('nunca', null)], TODAY).map((c) => [c.debtId, c.minor, c.late])).toEqual([['ayer', 5_000, true], ['d', 920_000, false], ['tarde', 5_000, false]]);
  });
  it('la última cuota no pide más de lo que falta', () => expect(comingOf([plan({ balanceMinor: 300_000 })], [], TODAY)[0]!.minor).toBe(300_000));
  it('lo que se mira sale de la dirección', () => expect(['cuotas', 'sueltas', 'x', null].map(viewOf)).toEqual(['plans', 'loose', null, null]));
});
