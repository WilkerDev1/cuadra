// El camino a cero: cuándo acaba una deuda, y cuándo no se puede decir.
import { describe, expect, it } from 'vitest';
import { debtOutlook, debtPlan, extraScale, payoffWith, type PlanInput } from './debt-path';

const TODAY = '2026-06-15';
/** El día 5 de cada mes desde julio. */
const months = (n: number, from = 6): string[] => Array.from({ length: n }, (_, i) => `${2026 + Math.floor((from + i) / 12)}-${String(((from + i) % 12) + 1).padStart(2, '0')}-05`);
const paid = (n: number, totalMinor: number, principalMinor: number) => months(n, 0).map((date) => ({ date, totalMinor, principalMinor }));
const plan = (over: Partial<PlanInput> = {}) =>
  debtPlan({
    debtId: 'd', name: 'Carro', side: 'owe', contactId: null, schedules: [{ id: 's', amountMinor: 920_000, paused: false }],
    chargedMinor: 19_600_000, paidMinor: 4_200_000, balanceMinor: 15_400_000, startDate: '2025-12-20', installments: paid(6, 920_000, 700_000), dates: months(601), finite: false, ...over,
  }, TODAY);

describe('cuándo queda en cero', () => {
  it('con interés, al ritmo de lo que de verdad baja cada cuota', () => {
    // 154,000 entre 7,000 son 22 cuotas, no las 17 que saldrían con los 9,200 enteros.
    expect(plan()).toMatchObject({ done: 6, total: 28, interestMinor: 220_000, next: '2026-07-05', late: 0, end: '2028-04-05', why: null });
    expect(plan().ahead).toHaveLength(22);
  });
  it('el interés sale del de en medio de las tres últimas: una sin apartar no lo cambia', () => {
    expect(plan({ installments: [...paid(5, 920_000, 700_000), { date: '2026-06-05', totalMinor: 920_000, principalMinor: 920_000 }] }).interestMinor).toBe(220_000);
  });
  it('sin pagar ninguna y sin número de cuotas, no se inventa', () => {
    expect(plan({ installments: [] })).toMatchObject({ end: null, total: null, why: 'unpaid', interestMinor: null, next: '2026-07-05' });
  });
  it('un número de cuotas que suma la deuda no lleva interés', () => {
    const p = plan({ balanceMinor: 1_000_000, installments: [], schedules: [{ id: 's', amountMinor: 333_400, paused: false }], dates: months(3), finite: true });
    expect(p).toMatchObject({ done: 0, total: 3, interestMinor: 0, end: '2026-09-05' });
  });
  it('si las acordadas suman de más, la última es la acordada y no se sabe cuánto es interés', () => {
    const p = plan({ balanceMinor: 10_000_000, installments: [], dates: months(12), finite: true });
    expect(p).toMatchObject({ total: 12, interestMinor: null, end: '2027-06-05', why: null });
    expect(payoffWith(p, 100_000, TODAY)).toBeNull();
    expect(extraScale(p)).toBeNull();
  });
  it('un abono grande la acaba antes que lo acordado', () => {
    expect(plan({ balanceMinor: 1_400_000, dates: months(10), finite: true })).toMatchObject({ end: '2026-08-05', total: 8 });
  });
  it('al ritmo de ahora no llega, pero las acordadas la cubren: manda lo acordado', () => {
    expect(plan({ balanceMinor: 7_500_000, dates: months(10), finite: true })).toMatchObject({ end: '2027-04-05', total: 16, interestMinor: null });
  });
  it('si las que quedan no alcanzan, no hay fecha y se dice cuánto faltaría', () => {
    expect(plan({ balanceMinor: 10_000_000, dates: months(10), finite: true })).toMatchObject({ end: null, why: 'short', shortMinor: 800_000 });
  });
  it('con más cuotas acordadas de las que se leen, no se dice que no alcanzan', () => {
    // 700 cuotas de 100 para 70,000: la lista llega cortada en 601.
    const long = { chargedMinor: 7_010_000, paidMinor: 10_000, balanceMinor: 7_000_000, schedules: [{ id: 's', amountMinor: 10_000, paused: false }], dates: months(601), finite: true };
    expect(plan({ ...long, installments: paid(1, 10_000, 10_000) })).toMatchObject({ end: null, why: 'far', shortMinor: 0 });
    expect(plan({ ...long, installments: [] })).toMatchObject({ end: null, why: 'unpaid', shortMinor: 0 });
  });
  it('en pausa, con dos fijos, sin bajar nada o a siglos vista: sin fecha', () => {
    expect(plan({ schedules: [{ id: 's', amountMinor: 920_000, paused: true }] })).toMatchObject({ end: null, why: 'paused' });
    expect(plan({ schedules: [{ id: 's', amountMinor: 920_000, paused: false }, { id: 'z', amountMinor: 1, paused: false }] })).toMatchObject({ end: null, why: 'several' });
    expect(plan({ installments: paid(3, 920_000, 0) })).toMatchObject({ end: null, why: 'interest' });
    expect(plan({ installments: paid(3, 920_000, 100) })).toMatchObject({ end: null, why: 'far' });
  });
  it('las atrasadas cuentan primero, y lo que acaba con ellas acaba hoy', () => {
    const late = plan({ balanceMinor: 1_400_000, dates: ['2026-05-05', '2026-06-05', ...months(3)] });
    expect(late).toMatchObject({ late: 2, next: '2026-05-05', end: TODAY });
  });
});

describe('poniendo más en cada cuota', () => {
  it('lo de más baja la deuda entero', () => {
    // 7,000 + 4,000 = 11,000: 14 cuotas en vez de 22.
    expect(payoffWith(plan(), 400_000, TODAY)).toEqual({ end: '2027-08-05', left: 14, fewer: 8 });
    expect(payoffWith(plan(), 0, TODAY)).toEqual({ end: '2028-04-05', left: 22, fewer: 0 });
  });
  it('nunca promete de más: con el interés sobre lo que queda se acaba ese día o antes', () => {
    // El mismo préstamo por dentro, al 1.43 % mensual sobre el saldo.
    for (const extra of [0, 100_000, 400_000, 920_000]) {
      let left = 15_400_000;
      let n = 0;
      while (left > 0) { left -= 920_000 + extra - left * (220_000 / 15_400_000); n++; }
      expect(n).toBeLessThanOrEqual(payoffWith(plan(), extra, TODAY)!.left);
    }
  });
  it('los pasos son redondos y llegan hasta otra cuota', () => {
    expect(extraScale(plan())).toEqual({ stepMinor: 50_000, maxMinor: 950_000 });
    expect(payoffWith(plan(), 950_000, TODAY)!.left).toBe(10);
    // Queda poco: no se ofrece poner más de lo que se debe.
    const two = plan({ balanceMinor: 1_000_000 });
    expect(extraScale(two)).toEqual({ stepMinor: 20_000, maxMinor: 300_000 });
    expect(payoffWith(two, 300_000, TODAY)).toMatchObject({ left: 1, fewer: 1 });
    expect(extraScale(plan({ balanceMinor: 600_000 }))).toBeNull();
  });
});

describe('lo de cada lado', () => {
  const d = (id: string, over: object = {}) => ({ id, side: 'owe' as const, open: true, chargedMinor: 19_600_000, paidMinor: 4_200_000, balanceMinor: 15_400_000, overdueMinor: 0, ...over });
  it('lo que va en cuotas, lo suelto y hasta cuándo; las cerradas solo en lo que eran', () => {
    const out = debtOutlook([d('d'), d('suelta', { chargedMinor: 50_000, paidMinor: 0, balanceMinor: 50_000, overdueMinor: 50_000 }), d('cerrada', { open: false, balanceMinor: 0, paidMinor: 19_600_000 })], [plan()], TODAY);
    expect(out.owe).toEqual({ pendingMinor: 15_450_000, plannedMinor: 15_400_000, looseMinor: 50_000, overdueMinor: 50_000, until: '2028-04-05', chargedMinor: 39_250_000, paidMinor: 23_800_000 });
    expect(out.owed).toMatchObject({ pendingMinor: 0, until: null });
  });
  it('si de una no se sabe, no se dice cuándo se acaban', () => {
    expect(debtOutlook([d('d'), d('e')], [plan(), plan({ debtId: 'e', installments: [] })], TODAY).owe.until).toBeNull();
  });
});
