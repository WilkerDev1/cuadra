import { describe, expect, it } from 'vitest';
import { fiscalKit, OWN } from '../../test/fiscalKit';
import { backWithEcf, ecfAmong } from './ecfPhoto';
import { fitOf } from './useBackMovement';

const LINK = `https://ecf.dgii.gov.do/ecf/ConsultaTimbre?RncEmisor=999000012&RncComprador=${OWN}&ENCF=E310000000001&FechaEmision=05-06-2026&MontoTotal=11800.00&FechaFirma=05-06-2026%2010:00:00&CodigoSeguridad=abc123`;

describe('la factura electrónica de una foto', () => {
  it('se busca entre todos los QR que se ven', async () => {
    const k = await fiscalKit();
    expect(await ecfAmong(k.cuadra, k.ws, ['https://ejemplo.com/menu', LINK])).toMatchObject({ kind: 'expense', amountMinor: 1_180_000 });
    expect(await ecfAmong(k.cuadra, k.ws, ['https://ejemplo.com/menu', 'hola'])).toBeNull();
    await expect(ecfAmong(k.cuadra, k.ws, [LINK.replace('E310000000001', 'E31')])).rejects.toMatchObject({ code: 'ecf_invalid' });
  });

  it('queda de comprobante, sin inventar el ITBIS, y la ficha se queda con el RNC', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Almacén Ficticio');
    const id = await k.buy(1_180_000, { who, taxes: [], date: '2026-06-07' });
    const reading = (await ecfAmong(k.cuadra, k.ws, [LINK]))!;
    const { voucher, undo } = await backWithEcf(k.cuadra, id, reading, { contactId: who });
    expect(voucher).toMatchObject({ number: 'E310000000001', docDate: '2026-06-05', source: 'qr', contactId: who });
    expect(voucher.extra.estimated).toBeUndefined();
    const tx = await k.cuadra.transactions.get(id);
    expect(tx.taxes).toEqual([]);
    expect(tx.values[k.field.reference]).toEqual({ type: 'text', value: 'E310000000001' });
    expect((await k.cuadra.contacts.get(who)).taxId).toEqual({ kind: 'rnc', value: '999000012' });

    await undo();
    expect((await k.cuadra.transactions.get(id)).values[k.field.reference]).toBeUndefined();
    expect((await k.cuadra.contacts.get(who)).taxId).toBeNull();
    expect((await ecfAmong(k.cuadra, k.ws, [LINK]))!.known).toBeNull();
  });

  it('con el número ya anotado al guardar, solo se detalla; el ITBIS de costumbre queda por confirmar', async () => {
    const k = await fiscalKit();
    const id = await k.buy(1_000_000, { voucher: 'E310000000001' });
    const reading = { ...(await ecfAmong(k.cuadra, k.ws, [LINK]))!, known: null };
    const { voucher } = await backWithEcf(k.cuadra, id, reading, { contactId: null, vatIsGuess: true });
    expect(voucher).toMatchObject({ source: 'qr', docDate: '2026-06-05', extra: { estimated: ['vat'] } });
    expect((await k.cuadra.fiscal.month(k.ws, '2026-06')).issues.map((i) => i.code)).toContain('unconfirmed');
  });

  it('solo se pone sola si es de lo mismo', async () => {
    const k = await fiscalKit();
    const r = (await ecfAmong(k.cuadra, k.ws, [LINK]))!;
    const tx = { kind: 'expense', status: 'active', amountMinor: 1_180_000 } as const;
    expect(fitOf(tx, r, false)).toBe('same');
    expect(fitOf({ ...tx, amountMinor: 500 }, r, false)).toBe('other_amount');
    expect(fitOf(tx, r, true)).toBeNull();
    expect(fitOf({ ...tx, kind: 'income' }, r, false)).toBeNull();
    expect(fitOf({ ...tx, status: 'voided' }, r, false)).toBeNull();
    expect(fitOf(tx, { ...r, known: { voucherId: 'v', ref: null, upgrades: false } }, false)).toBe('known');
  });

  it('en una compra dividida el papel es de todas sus partes', async () => {
    const k = await fiscalKit();
    const part = (amountMinor: number, key: string) => ({ amountMinor, values: { [k.categoryField]: { type: 'list' as const, optionId: k.cat[key]! } } });
    const { value } = await k.cuadra.transactions.createSplit({
      accountId: k.acc['banco']!, kind: 'expense', amountMinor: 1_180_000, date: '2026-06-05', description: 'Compra de ejemplo',
      values: { [k.field.reference]: { type: 'text', value: 'E310000000001' } }, parts: [part(1_000_000, 'mercancia'), part(180_000, 'electricidad')],
    });
    const reading = (await ecfAmong(k.cuadra, k.ws, [LINK]))!;
    const { voucher } = await backWithEcf(k.cuadra, value.parts[0]!.id, reading, { contactId: null });
    expect(voucher).toMatchObject({ source: 'qr', number: 'E310000000001' });
    expect(voucher.links).toHaveLength(2);
  });
});
