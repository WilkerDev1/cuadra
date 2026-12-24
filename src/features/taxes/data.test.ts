import { expect, it } from 'vitest';
import type { QueryDef } from '../../app/data/useCuadraQuery';
import { fiscalKit, ncf } from '../../test/fiscalKit';
import { recordTables } from '../../test/tablesRead';
import { taxDefs } from './data';

it('cada consulta declara todas las tablas que lee: cerrar un mes o cambiar un comprobante la vuelve a leer', async () => {
  const k = await fiscalKit();
  const who = await k.contact('Almacén Ficticio', '101000001');
  const buy = await k.buy(100_000, { who, voucher: ncf('B01', 1), date: '2026-05-10', taxes: ['itbis_18', 'ret_isr_2'] });
  await k.sell(200_000, { who, voucher: ncf('B01', 900), date: '2026-05-12' });
  await k.buy(1_000_000, { who, voucher: ncf('B17', 1), date: '2026-05-12', taxes: ['ret_isr_27'] });
  const voucher = (await k.cuadra.vouchers.list(k.ws, { target: { transactionId: buy } }))[0]!.id;
  const [ws, month] = [k.ws, '2026-05'];
  const defs: { [K in keyof typeof taxDefs]: QueryDef<unknown> } = {
    profile: taxDefs.profile(ws), start: taxDefs.start(ws), next: taxDefs.next(ws), outlook: taxDefs.outlook(ws, {}, month), month: taxDefs.month(ws, month), documents: taxDefs.documents(ws, month),
    filings: taxDefs.filings(ws, '606', month), preview: taxDefs.preview(ws, '606', month), ir17: taxDefs.ir17(ws, month), consumers: taxDefs.consumers(ws, month), categories: taxDefs.categories(ws),
    paper: taxDefs.paper(ws, buy), voucher: taxDefs.voucher(ws, voucher, who), newReceipts: taxDefs.newReceipts(ws, [who]), sequences: taxDefs.sequences(ws),
  };
  const read = recordTables(k.driver);
  const missing: Record<string, string[]> = {};
  for (const [name, d] of Object.entries(defs)) {
    const tables = await read(() => d.fn(k.cuadra));
    expect(tables.length, name).toBeGreaterThan(0);
    const left = tables.filter((t) => !(d.tables as readonly string[]).includes(t));
    if (left.length > 0) missing[name] = left;
  }
  expect(missing).toEqual({});
});

it('el papel de varios movimientos dice cuánto suma lo demás que respalda', async () => {
  const k = await fiscalKit();
  const small = await k.buy(1_000, { voucher: ncf('B01', 1), date: '2026-05-10' });
  const rest = await k.buy(20_000, { date: '2026-05-11' });
  const others = async (id: string) => (await taxDefs.paper(k.ws, id).fn(k.cuadra)).others;
  expect(await others(small)).toEqual({ amountMinor: 0, vatMinor: 0 });
  const paper = (await k.cuadra.vouchers.list(k.ws, { target: { transactionId: small } }))[0]!.id;
  await k.cuadra.vouchers.link(paper, { transactionId: rest });
  expect(await others(small)).toEqual({ amountMinor: 23_600, vatMinor: 3_600 });
  expect(await others(rest)).toEqual({ amountMinor: 1_180, vatMinor: 180 });
});
