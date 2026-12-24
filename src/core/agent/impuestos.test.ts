// Las cifras de consultar_impuestos que no salen en los libros de ejemplo: con qué datos se contó el mes, de dónde viene
// el saldo, lo declarado contra lo de hoy y lo retenido que la hoja no puede llevar bien. Contra `fiscal.month`, que es lo
// que pinta la pantalla.
import { afterEach, describe, expect, it } from 'vitest';
import { fiscalKit, ncf, type FiscalKit } from '../../test/fiscalKit';
import type { Minor } from '../types';
import { strictSession, type Json } from './session.testkit';

let k: FiscalKit;
afterEach(() => k.driver.close());

const cash = (minor: Minor) => `${minor < 0 ? '-' : ''}${Math.trunc(Math.abs(minor) / 100)}.${String(Math.abs(minor) % 100).padStart(2, '0')} DOP`;
const open = async (profile: Parameters<typeof fiscalKit>[0] = {}) => {
  k = await fiscalKit({ today: '2026-07-10', ...profile });
  await k.cuadra.settings.setWs(k.ws, 'modules', { taxes: true });
  const session = strictSession(k, () => [k.ws]);
  return async (input: object) => {
    const reply = await session.call('consultar_impuestos', input);
    expect(reply.ok, reply.text).toBe(true);
    return JSON.parse(reply.text.replace(/[⟦⟧]/gu, '')) as Json;
  };
};
const rowsOf = (reply: Json, key: string) => (reply[key] as { filas: Json[] } | undefined)?.filas ?? [];
const obligation = (reply: Json, name: string) => rowsOf(reply, 'que_declarar').find((r) => String(r['que']).startsWith(name))!;

describe('consultar_impuestos', () => {
  it('dice con qué datos contó ese mes, aunque hoy sean otros', async () => {
    const ask = await open({ profile: { billing: 'unknown' } });
    await k.cuadra.fiscal.saveProfile(k.ws, { person: 'natural' }, { from: '2026-07-01' });
    const june = await ask({ mes: '2026-06' });
    expect(june['datos_fiscales_del_mes']).toMatchObject({ valen_desde: 'siempre', quien_declara: 'una empresa', regimen: 'ordinario', comprobantes_que_da: 'no se sabe' });
    expect((await ask({ mes: '2026-07' }))['datos_fiscales_del_mes']).toMatchObject({ valen_desde: '2026-07-01', quien_declara: 'una persona' });
  });

  it('lo retenido que la hoja no lleva bien se avisa como en la pantalla', async () => {
    const ask = await open();
    const who = await k.contact('Servicios Inventados', '999000039');
    await k.buy(1_000_000, { who, voucher: ncf('B01', 1), category: 'contador', taxes: ['itbis_16', 'ret_itbis_30'] });
    await k.buy(1_000_000, { who, category: 'contador', taxes: ['itbis_18', 'ret_itbis_30'] });
    const checks = (await k.cuadra.fiscal.month(k.ws, '2026-06')).vat.sheet.checks;
    expect(checks.map((c) => c.code).sort()).toEqual(['withheld_no_voucher', 'withheld_reduced']);
    const said = rowsOf(await ask({ mes: '2026-06' }), 'avisos_de_la_hoja_del_it1');
    expect(said).toHaveLength(2);
    expect(said).toContainEqual({ aviso: expect.stringContaining('16 %'), casilla: '43' });
    expect(said).toContainEqual({ aviso: expect.stringContaining('sin comprobante'), retenido_que_no_entra: cash(54_000) });
  });

  it('el saldo que arrastra, de dónde viene, y lo declarado contra lo de hoy', async () => {
    const ask = await open();
    const who = await k.contact('Almacén Ficticio', '999000012');
    await k.buy(100_000, { who, voucher: ncf('B01', 1), date: '2026-05-04' });
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-05' });
    await k.buy(100_000, { who, voucher: ncf('B01', 2), date: '2026-06-04' });
    await k.cuadra.fiscal.file(k.ws, { obligation: '606', period: '2026-06' });
    const filed = await k.cuadra.fiscal.month(k.ws, '2026-06');
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-06' });
    // Junio cambia (el 606 ya no coincide) y mayo también: el IT-1 de junio solo se movió por el saldo que arrastra.
    await k.buy(50_000, { who, voucher: ncf('B01', 3), date: '2026-06-05' });
    await k.buy(30_000, { who, voucher: ncf('B01', 4), date: '2026-05-05' });
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-05' });

    const m = await k.cuadra.fiscal.month(k.ws, '2026-06');
    const reply = await ask({ mes: '2026-06' });
    const vat = reply['itbis'] as Json;
    expect((vat['de_donde_sale'] as Json)['menos_saldo_a_favor_de_antes']).toBe(cash(m.vat.carried.amountMinor));
    expect(vat['saldo_a_favor_de_antes_viene_de']).toEqual({ como: 'lo que quedó a favor en el IT-1 de ese mes', mes: expect.anything() });
    expect(filed.vat.carried.amountMinor).not.toBe(m.vat.carried.amountMinor);

    const shown = obligation(reply, '606');
    const changes = m.obligations.find((o) => o.key === '606')!;
    expect(changes.state).toBe('changed');
    expect(rowsOf(shown, 'declarado_frente_a_hoy')).toEqual(changes.changes.map((c) => ({ cifra: expect.any(String), se_declaro: c.figure === 'count' ? c.before : cash(c.before), hoy: c.figure === 'count' ? c.after : cash(c.after) })));

    const it1 = m.obligations.find((o) => o.key === 'it1')!;
    expect(it1.state).toBe('changed');
  });

  it('un IT-1 que solo cambió por el saldo de antes enseña las dos cifras que se declaran', async () => {
    const ask = await open();
    const who = await k.contact('Almacén Ficticio', '999000012');
    await k.buy(100_000, { who, voucher: ncf('B01', 1), date: '2026-05-04' });
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-05' });
    await k.sell(1_000_000, { voucher: ncf('B02', 1), date: '2026-06-04' });
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-06' });
    await k.buy(30_000, { who, voucher: ncf('B01', 4), date: '2026-05-05' });
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-05' });
    const o = (await k.cuadra.fiscal.month(k.ws, '2026-06')).obligations.find((x) => x.key === 'it1')!;
    expect(o.state).toBe('filed');
    const said = obligation(await ask({ mes: '2026-06' }), 'IT-1');
    expect(said['aviso']).toContain('Hoy saldría otra cifra');
    const declared = o.changes.filter((c) => c.figure === 'totalMinor' || c.figure === 'newCreditMinor');
    expect(declared.length).toBeGreaterThan(0);
    expect(rowsOf(said, 'declarado_frente_a_hoy').map((r) => [r['se_declaro'], r['hoy']])).toEqual(declared.map((c) => [cash(c.before), cash(c.after)]));
  });
});
