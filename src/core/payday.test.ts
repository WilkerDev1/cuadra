// «Hasta que cobres»: lo que queda para gastar hasta el próximo ingreso fijo, y cuánto es por día.
import { describe, expect, it } from 'vitest';
import { untilPayday, type PaydayItem, type PaydayAccount } from './payday';
import { prng } from '../test/prng';

const TODAY = '2026-06-10';
const accounts: PaydayAccount[] = [
  { id: 'cash', type: 'wallet', availableMinor: 200_000 },
  { id: 'bank', type: 'bank', availableMinor: 1_300_000 },
  { id: 'save', type: 'savings', availableMinor: 5_000_000 },
  { id: 'card', type: 'card', availableMinor: null },
];
let n = 0;
const item = (date: string, kind: PaydayItem['kind'], amountMinor: number, extra: Partial<PaydayItem> = {}): PaydayItem => ({
  key: `k${(n += 1)}`, source: 'schedule', date, kind, amountMinor, amountIsEstimate: false, description: kind, accountId: 'bank', toAccountId: null, scheduleId: 's', reason: 'confirm', ...extra,
});
const salary = (date = '2026-06-15') => item(date, 'income', 2_100_000, { description: 'Sueldo' });
const run = (agenda: PaydayItem[], over = {}) => untilPayday({ today: TODAY, accounts, agenda, ...over });

describe('hasta que cobres', () => {
  it('lo que hay menos lo que sale antes de cobrar, entre los días que faltan', () => {
    const p = run([item('2026-06-12', 'expense', 230_000, { description: 'Luz' }), salary()]);
    expect(p).toMatchObject({ next: { date: '2026-06-15', description: 'Sueldo', amountMinor: 2_100_000 }, days: 5, availableMinor: 1_500_000, outMinor: 230_000, leftMinor: 1_270_000, perDayMinor: 254_000, approximate: false });
    expect(p.outs.map((i) => i.description)).toEqual(['Luz']);
  });
  it('lo del mismo día de cobro ya se paga con lo que entra', () => {
    expect(run([item('2026-06-15', 'expense', 900_000), salary()]).outMinor).toBe(0);
  });
  it('lo atrasado sigue haciendo falta; lo pausado no', () => {
    expect(run([item('2026-06-01', 'expense', 100_000), item('2026-05-01', 'expense', 700_000, { reason: 'paused' }), salary()]).outMinor).toBe(100_000);
  });
  it('un sueldo que ya tocaba y no se ha anotado no se cuenta: se pregunta, y se mira al siguiente', () => {
    const p = run([salary('2026-06-10'), salary('2026-06-25')]);
    expect(p.waiting).toHaveLength(1);
    expect(p).toMatchObject({ next: { date: '2026-06-25' }, days: 15, leftMinor: 1_500_000 });
  });
  it('el ahorro y la tarjeta no son dinero de gastar; pasar al ahorro sí lo baja', () => {
    const p = run([item('2026-06-11', 'transfer', 200_000, { toAccountId: 'save' }), item('2026-06-11', 'transfer', 50_000, { toAccountId: 'cash' }), item('2026-06-12', 'expense', 90_000, { accountId: 'card' }), salary()]);
    expect(p).toMatchObject({ availableMinor: 1_500_000, outMinor: 200_000 });
  });
  it('pagar la tarjeta y una deuda sin cuenta decidida salen de aquí', () => {
    const p = run([item('2026-06-14', 'transfer', 400_000, { source: 'card', accountId: null, toAccountId: 'card', scheduleId: null }), item('2026-06-13', 'expense', 100_000, { source: 'debt', accountId: null, scheduleId: null }), salary()]);
    expect(p.outMinor).toBe(500_000);
  });
  it('lo que entrará de otra parte no se suma, ni hace de cobro', () => {
    const p = run([item('2026-06-12', 'income', 800_000, { source: 'debt', accountId: null, scheduleId: null }), salary()]);
    expect(p).toMatchObject({ next: { date: '2026-06-15' }, leftMinor: 1_500_000 });
  });
  it('sin ingreso fijo no se inventa nada', () => {
    expect(run([item('2026-06-12', 'expense', 100_000)])).toMatchObject({ next: null, days: null, leftMinor: null, perDayMinor: null, availableMinor: 1_500_000 });
  });
  it('si no alcanza lo dice en negativo, y por día es cero', () => {
    expect(run([item('2026-06-12', 'expense', 1_600_000), salary()])).toMatchObject({ leftMinor: -100_000, perDayMinor: 0 });
  });
  it('una luz estimada hace la cifra aproximada; un sueldo estimado, no', () => {
    expect(run([item('2026-06-12', 'expense', 1, { amountIsEstimate: true }), salary()]).approximate).toBe(true);
    expect(run([{ ...salary(), amountIsEstimate: true }]).approximate).toBe(false);
  });
  it('el dinero de un san no está para gastar', () => {
    expect(run([salary()], { accounts: [...accounts, { id: 'san', type: 'other', availableMinor: 900_000, apart: true }] }).availableMinor).toBe(1_500_000);
  });
  it('propiedad: gastar lo de cada día hasta cobrar nunca pasa de lo que queda', () => {
    const r = prng(3);
    for (let i = 0; i < 200; i++) {
      const p = run([...Array.from({ length: r.int(0, 8) }, () => item(`2026-06-${r.int(1, 28)}`.replace(/-(\d)$/, '-0$1'), r.pick(['expense', 'transfer'] as const), r.int(1, 400_000), { toAccountId: 'save' })), salary(`2026-06-${r.int(11, 30)}`)]);
      expect(p.leftMinor).toBe(p.availableMinor - p.outMinor);
      expect(p.perDayMinor! * p.days!).toBeLessThanOrEqual(Math.max(0, p.leftMinor!));
      expect(Math.max(0, p.leftMinor!) - p.perDayMinor! * p.days!).toBeLessThan(p.days!);
    }
  });
});
