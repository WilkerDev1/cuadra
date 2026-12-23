// Tarjeta: cuándo corta, hasta cuándo se paga y cuánto falta.
import { describe, expect, it } from 'vitest';
import { cardBill, cardCycle, closingOn, installments } from './card-cycle';
import { addDays, diffDays } from './dates';

describe('fechas', () => {
  it.each([
    // corte, límite, hoy → último corte, su límite, próximo corte
    [20, 14, '2026-06-25', '2026-06-20', '2026-07-14', '2026-07-20'],
    [20, 14, '2026-06-20', '2026-05-20', '2026-06-14', '2026-06-20'], // el día del corte aún entran compras
    [20, 14, '2026-06-21', '2026-06-20', '2026-07-14', '2026-07-20'],
    [5, 28, '2026-06-10', '2026-06-05', '2026-06-28', '2026-07-05'], // paga el mismo mes
    [31, 25, '2026-03-10', '2026-02-28', '2026-03-25', '2026-03-31'], // febrero
    [31, 25, '2028-03-01', '2028-02-29', '2028-03-25', '2028-03-31'], // bisiesto
    [30, 25, '2026-03-01', '2026-02-28', '2026-03-25', '2026-03-30'],
    [31, 20, '2026-05-01', '2026-04-30', '2026-05-20', '2026-05-31'], // mes de 30
    [10, 31, '2026-02-15', '2026-02-10', '2026-02-28', '2026-03-10'], // el límite también se acorta
    [28, 30, '2026-03-01', '2026-02-28', '2026-03-02', '2026-03-28'], // nunca paga antes ni el mismo día del corte
    [20, 14, '2027-01-02', '2026-12-20', '2027-01-14', '2027-01-20'], // cambia el año
  ])('corta el %i, paga el %i, hoy %s', (closingDay, dueDay, today, closedOn, dueOn, nextClosing) => {
    expect(cardCycle({ closingDay, dueDay }, today)).toMatchObject({ closedOn, dueOn, nextClosing });
  });
  it('propiedad: todos los días de tres años, para todos los cortes y límites', () => {
    for (const closingDay of [1, 5, 15, 20, 28, 29, 30, 31]) {
      for (const dueDay of [1, 10, 14, 25, 28, 30, 31]) {
        let before = '';
        for (let day = '2026-12-01'; day < '2030-01-01'; day = addDays(day, 3)) {
          const c = cardCycle({ closingDay, dueDay }, day);
          expect(c.closedOn < day && day <= c.nextClosing).toBe(true);
          expect(c.dueOn > c.closedOn).toBe(true);
          expect(diffDays(c.closedOn, c.nextClosing)).toBeGreaterThanOrEqual(28);
          expect(diffDays(c.closedOn, c.nextClosing)).toBeLessThanOrEqual(31);
          expect(diffDays(c.closedOn, c.dueOn)).toBeLessThanOrEqual(61);
          expect(c.closedOn >= before).toBe(true);
          before = c.closedOn;
        }
      }
    }
  });
  it('un día de corte que no existe ese mes es el último', () => {
    expect(closingOn('2026-02', 30)).toBe('2026-02-28');
    expect(closingOn('2026-02', 5)).toBe('2026-02-05');
  });
});

describe('cuánto falta por pagar', () => {
  const terms = { closingDay: 20, dueDay: 14 };
  const bill = (today: string, balanceAtClosingMinor: number, paidSinceMinor = 0) => cardBill({ terms, today, balanceAtClosingMinor, paidSinceMinor });
  it('es lo que se debía al cortar, menos lo pagado desde entonces', () => {
    expect(bill('2026-06-25', -1_230_000)).toMatchObject({ billMinor: 1_230_000, leftMinor: 1_230_000, state: 'open', daysLeft: 19 });
    expect(bill('2026-06-25', -1_230_000, 1_000_000)).toMatchObject({ leftMinor: 230_000, state: 'open' });
    expect(bill('2026-06-25', -1_230_000, 1_300_000)).toMatchObject({ leftMinor: 0, state: 'paid' });
  });
  it('si no se debía nada, no hay nada que pagar', () => {
    expect(bill('2026-06-25', 0)).toMatchObject({ billMinor: 0, state: 'none' });
    expect(bill('2026-06-25', 50_000)).toMatchObject({ billMinor: 0, leftMinor: 0, state: 'none' });
  });
  it('avisa la última semana y dice cuándo se pasó', () => {
    expect(bill('2026-07-07', -100).state).toBe('soon');
    expect(bill('2026-07-14', -100)).toMatchObject({ state: 'soon', daysLeft: 0 });
    expect(bill('2026-07-15', -100)).toMatchObject({ state: 'late', daysLeft: -1 });
  });
});

describe('compra en cuotas', () => {
  it('las cuotas suman la compra, y la diferencia va en la última', () => {
    expect(installments(1_000_000, 3)).toEqual({ amountMinor: 333_333, lastMinor: 333_334, times: 3 });
    expect(installments(1_200_000, 12)).toEqual({ amountMinor: 100_000, lastMinor: 100_000, times: 12 });
    for (const [total, times] of [[7, 3], [100, 7], [999_999, 48]] as const) {
      const p = installments(total, times);
      expect(p.amountMinor * (times - 1) + p.lastMinor).toBe(total);
    }
  });
  it('una compra que no da ni un centavo por cuota no se parte', () => expect(() => installments(2, 3)).toThrow(RangeError));
});
