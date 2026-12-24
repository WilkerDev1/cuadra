import { describe, expect, it } from 'vitest';
import { fiscalKit, ncf, type FiscalKit } from '../../test/fiscalKit';

const AUGUST = '2026-08';
const formOf = async (k: FiscalKit, key: string) => (await k.cuadra.fiscal.month(k.ws, AUGUST)).obligations.find((o) => o.key === key)!;

describe('el 607 de quien solo vende a consumidor final', () => {
  it('no está vacío: lleva el resumen, y otra factura de consumo cambia lo presentado', async () => {
    const k = await fiscalKit({ today: '2026-09-10' });
    expect((await formOf(k, '607')).figures).toMatchObject({ count: 0, consumers: 0, consumersMinor: 0 });
    await k.sell(100_000, { voucher: ncf('B02', 1), date: '2026-08-05' });
    expect((await formOf(k, '607')).figures).toMatchObject({ count: 0, consumers: 1, consumersMinor: 118_000 });

    await k.cuadra.fiscal.file(k.ws, { obligation: '607', period: AUGUST });
    expect((await formOf(k, '607')).state).toBe('filed');
    await k.sell(50_000, { voucher: ncf('B02', 2), date: '2026-08-20' });
    expect(await formOf(k, '607')).toMatchObject({
      state: 'changed', changes: [{ figure: 'consumers', before: 1, after: 2 }, { figure: 'consumersMinor', before: 118_000, after: 177_000 }],
    });
  });

  it('una venta que era en efectivo y no por el banco también cambia lo presentado', async () => {
    const k = await fiscalKit({ today: '2026-09-10' });
    const sale = await k.sell(100_000, { voucher: ncf('B02', 1), date: '2026-08-05' });
    await k.cuadra.fiscal.file(k.ws, { obligation: '607', period: AUGUST });
    await k.cuadra.transactions.moveToAccount(sale, k.acc['caja']!);
    // Las cifras son las mismas; lo que se declara por forma de venta, no.
    expect(await formOf(k, '607')).toMatchObject({ state: 'changed', figures: { consumers: 1, consumersMinor: 118_000 } });
  });
});

describe('el 609 de un mes sin pagos al exterior', () => {
  const open = async (k: FiscalKit) => (await k.cuadra.attention.list(k.ws)).filter((i) => i.kind === 'filing_due').map((i) => i.facts['obligation']);

  it('se da por hecho al decir que no toca, y con lo demás marcado se pasa al mes siguiente', async () => {
    const k = await fiscalKit({ today: '2026-09-10', profile: { paysAbroad: true } });
    expect(await formOf(k, '609')).toMatchObject({ state: 'pending', whenEmpty: 'skip', figures: { count: 0 } });
    expect(await k.cuadra.fiscal.monthToFile(k.ws)).toBe(AUGUST);
    for (const { key, period } of (await k.cuadra.fiscal.month(k.ws, AUGUST)).obligations) {
      await k.cuadra.fiscal.file(k.ws, { obligation: key, period, status: key === '609' ? 'not_applicable' : 'filed' });
    }
    expect(await formOf(k, '609')).toMatchObject({ state: 'filed', filing: { status: 'not_applicable' } });
    expect(await k.cuadra.fiscal.monthToFile(k.ws)).toBe('2026-09');
    expect(await open(k)).not.toContain('609');
  });

  it('vuelve a tocar si luego aparece uno, sin hablar de rectificar', async () => {
    const k = await fiscalKit({ today: '2026-09-10', profile: { paysAbroad: true } });
    await k.cuadra.fiscal.file(k.ws, { obligation: '609', period: AUGUST, status: 'not_applicable' });
    expect(await open(k)).not.toContain('609');
    k.clock.advance(60_000);
    await k.buy(1_000_000, { who: await k.contact('Foreign Cloud Inc'), voucher: ncf('B17', 1), date: '2026-08-12', category: 'contador', taxes: ['ret_isr_27'] });
    expect(await formOf(k, '609')).toMatchObject({ state: 'pending', figures: { count: 1 }, changes: [] });
    expect(await open(k)).toContain('609');
    // Decir que no toca con uno en el libro no lo da por hecho en ningún sitio.
    await k.cuadra.fiscal.file(k.ws, { obligation: '609', period: AUGUST, status: 'not_applicable' });
    expect(await formOf(k, '609')).toMatchObject({ state: 'pending' });
    expect(await open(k)).toContain('609');
    // Al presentarlo queda hecho, aunque la marca de antes siga en el historial.
    await k.cuadra.fiscal.file(k.ws, { obligation: '609', period: AUGUST });
    expect(await formOf(k, '609')).toMatchObject({ state: 'filed', filing: { status: 'filed' } });
    expect(await open(k)).not.toContain('609');
  });

  it('toca si el libro trae uno, aunque se haya dicho que no se paga fuera, y en todas partes a la vez', async () => {
    const k = await fiscalKit({ today: '2026-09-10', profile: { paysAbroad: false } });
    const everywhere = async () => ({
      month: (await k.cuadra.fiscal.month(k.ws, AUGUST)).obligations.some((o) => o.key === '609' && o.state !== 'filed'),
      alerts: (await open(k)).includes('609'),
      closing: (await k.cuadra.attention.closing(k.ws, { from: null, to: '2026-08-31' })).items.some((i) => i.facts['obligation'] === '609'),
      outlook: (await k.cuadra.fiscal.outlook(k.ws, { paysAbroad: false }, AUGUST)).obligations.some((o) => o.key === '609'),
    });
    expect(await everywhere()).toEqual({ month: false, alerts: false, closing: false, outlook: false });
    await k.buy(1_000_000, { who: await k.contact('Foreign Cloud Inc'), voucher: ncf('B17', 1), date: '2026-08-12', category: 'contador', taxes: ['ret_isr_27'] });
    expect(await everywhere()).toEqual({ month: true, alerts: true, closing: true, outlook: true });

    // Con todo lo demás presentado sigue abierto agosto, y el 609 es lo próximo que vence.
    for (const { key, period } of (await k.cuadra.fiscal.month(k.ws, AUGUST)).obligations) if (key !== '609') await k.cuadra.fiscal.file(k.ws, { obligation: key, period });
    expect(await k.cuadra.fiscal.monthToFile(k.ws)).toBe(AUGUST);
    expect(await k.cuadra.fiscal.nextDue(k.ws)).toMatchObject({ key: '609', period: AUGUST });
    await k.cuadra.fiscal.file(k.ws, { obligation: '609', period: AUGUST });
    expect(await k.cuadra.fiscal.monthToFile(k.ws)).toBe('2026-09');
    expect(await everywhere()).toMatchObject({ month: false, alerts: false, closing: false });
  });
});
