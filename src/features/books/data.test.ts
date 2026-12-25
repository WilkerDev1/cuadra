// Lo que las pantallas de Libros le piden al núcleo: «Todo» no tiene fin, así que lo ya fechado se dice aparte como en
// Cuentas o Resumen, y el paquete del contador trae las mismas fechas que la pantalla.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { booksKit, expense, income, type BooksKit } from '../../test/booksKit';
import { booksDefs, type Range } from './data';

const TODAY = '2026-12-23';
const ALL: Range = { from: null, to: TODAY, open: true };

let k: BooksKit;
beforeAll(async () => {
  k = await booksKit({ today: TODAY });
  await income(k, 200_000, 'ventas', { date: '2025-03-10', account: 'banco' });
  await income(k, 100_000, 'ventas', { date: '2026-12-05', account: 'banco' });
  await expense(k, 10_000, 'alquiler', { date: '2027-02-01', account: 'banco' });
});
afterAll(() => k.driver.close());

describe('«Todo» en Libros', () => {
  it('el resultado y el flujo cuentan hasta hoy y dicen lo posterior', async () => {
    const result = await booksDefs.income(k.ws, ALL, 'previous').fn(k.cuadra);
    expect([result.to, result.net.minor, result.scheduledMinor, result.compare]).toEqual([TODAY, 300_000, -10_000, null]);
    const flow = await booksDefs.cash(k.ws, ALL, 'previous').fn(k.cuadra);
    expect([flow.to, flow.closing.minor, flow.scheduledMinor]).toEqual([TODAY, 300_000, -10_000]);
  });

  it('unas fechas que acaban hoy no miran más allá', async () => {
    const until: Range = { from: null, to: TODAY };
    expect((await booksDefs.income(k.ws, until, 'none').fn(k.cuadra)).scheduledMinor).toBe(0);
  });

  it('el paquete empieza donde empieza la pantalla, no en el año en curso', async () => {
    const pack = await booksDefs.pack(k.ws, ALL)(k.cuadra);
    expect([pack.incomeStatement.net.minor, pack.incomeStatement.scheduledMinor, pack.incomeStatement.to]).toEqual([300_000, -10_000, TODAY]);
  });
});

describe('un periodo que aún no empieza', () => {
  const FEBRUARY: Range = { from: '2027-02-01', to: '2027-02-28' };

  it('el balance de la pantalla es el del paquete, con lo que cae en esas fechas', async () => {
    const sheet = await booksDefs.balance(k.ws, FEBRUARY, 'last_year', '2027-01-31').fn(k.cuadra);
    expect([sheet.to, sheet.assets.total.minor]).toEqual([FEBRUARY.to, 290_000]);
    expect((await booksDefs.pack(k.ws, FEBRUARY)(k.cuadra)).balanceSheet).toEqual(sheet);
  });

  it('la revisión mira también lo que entra en él', async () => {
    const id = await expense(k, 500, null, { date: '2027-02-02', account: 'banco' });
    try {
      const loose = async (range: Range) => (await booksDefs.check(k.ws, range).fn(k.cuadra)).issues.find((i) => i.code === 'unclassified_movements')?.count ?? 0;
      expect([await loose(FEBRUARY), await loose({ from: '2026-12-01', to: '2026-12-31' }), await loose(ALL)]).toEqual([1, 0, 0]);
    } finally {
      await k.cuadra.transactions.void(id, 'prueba');
    }
  });
});
