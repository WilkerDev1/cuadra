// Una compra pagada en dos movimientos sueltos con el mismo comprobante: se dice que son la misma factura y se separan.
import { beforeEach, describe, expect, it } from 'vitest';
import { fiscalKit, ncf, type FiscalKit } from '../../test/fiscalKit';
import type { Id } from '../types';

let k: FiscalKit;
let supplier: Id;
const NUMBER = ncf('B01', 7);

beforeEach(async () => {
  k = await fiscalKit();
  supplier = await k.contact('Almacén Ficticio', '999000012');
});

const buy = (net: number, date: string) => k.buy(net, { who: supplier, voucher: NUMBER, date });
const voucherOf = async (id: Id) => (await k.cuadra.vouchers.list(k.ws, { target: { transactionId: id } }));
const month = (m = '2026-06') => k.cuadra.fiscal.month(k.ws, m);
const repeated = async (m = '2026-06') => (await month(m)).issues.filter((i) => i.code === 'repeated');
const clean = async () => expect((await k.cuadra.integrity.verify(k.ws)).problems).toEqual([]);
const columns = (text: string | null) => text!.split('\r\n')[1]!.split('|');
const unite = async (keeper: Id, other: Id) => (await k.cuadra.vouchers.link((await voucherOf(keeper))[0]!.id, { transactionId: other })).value;

describe('una compra pagada en dos movimientos sueltos', () => {
  it('sin unir sale repetida en los dos meses y el 606 no se baja', async () => {
    await buy(10_000, '2026-06-10');
    await buy(5_000, '2026-07-02');
    expect(await repeated('2026-06')).toHaveLength(1);
    expect(await repeated('2026-07')).toHaveLength(1);
    await buy(5_000, '2026-06-20');
    expect((await k.cuadra.fiscal.preview(k.ws, '606', '2026-06')).text).toBeNull();
  });

  it('unida es un renglón con todo, en el mes de la fecha del comprobante, y la otra mitad no vuelve a salir', async () => {
    const a = await buy(10_000, '2026-06-10');
    const b = await buy(5_000, '2026-07-02');
    await unite(a, b);
    expect([...(await repeated('2026-06')), ...(await repeated('2026-07'))]).toEqual([]);
    const file = await k.cuadra.fiscal.preview(k.ws, '606', '2026-06');
    expect(file.count).toBe(1);
    const cells = columns(file.text);
    expect([cells[3], cells[5], cells[9], cells[10]]).toEqual([NUMBER, '20260610', '150.00', '27.00']);
    expect((await k.cuadra.fiscal.preview(k.ws, '606', '2026-07')).count).toBe(0);
    for (const m of ['2026-06', '2026-07']) {
      const { vat } = await month(m);
      expect(vat.bridge.reduce((s, x) => s + x.effectMinor, vat.byDateMinor)).toBe(vat.bySheetMinor);
    }
    await clean();
  });

  it('al separar, cada uno recupera su comprobante tal como estaba', async () => {
    const a = await buy(10_000, '2026-06-10');
    const b = await buy(5_000, '2026-07-02');
    const [mine] = await voucherOf(b);
    await k.cuadra.vouchers.update(mine!.id, { tipMinor: 100 });
    const before = [await voucherOf(a), await voucherOf(b)];
    const shared = await unite(a, b);
    await k.cuadra.vouchers.unlink(shared.id, { transactionId: b });
    expect([await voucherOf(a), await voucherOf(b)]).toEqual(before.map((list) => list.map((v) => expect.objectContaining({ id: v.id, docDate: v.docDate, tipMinor: v.tipMinor, links: v.links }))));
    expect(await repeated('2026-06')).toHaveLength(1);
    await clean();
  });

  it('separar el movimiento cuyo papel quedó da lo mismo', async () => {
    const a = await buy(10_000, '2026-06-10');
    const b = await buy(5_000, '2026-07-02');
    const shared = await unite(a, b);
    const left = (await k.cuadra.vouchers.unlink(shared.id, { transactionId: a })).value;
    expect(left.links).toEqual([expect.objectContaining({ transactionId: a })]);
    expect((await voucherOf(b))[0]).toMatchObject({ docDate: '2026-07-02', links: [{ transactionId: b }] });
    await clean();
  });

  it('dos parejas ya unidas se juntan en una sola, y deshacer las devuelve', async () => {
    const [a, b, c, d] = [await buy(1_000, '2026-06-01'), await buy(1_000, '2026-06-02'), await buy(1_000, '2026-06-03'), await buy(1_000, '2026-06-04')];
    await unite(a, b);
    await unite(c, d);
    const all = await unite(a, c);
    expect(all.links).toHaveLength(4);
    expect(await voucherOf(d)).toMatchObject([{ id: all.id }]);
    expect((await k.cuadra.fiscal.preview(k.ws, '606', '2026-06')).count).toBe(1);
    await k.cuadra.vouchers.unlink(all.id, { transactionId: c });
    expect((await voucherOf(a))[0]!.links).toHaveLength(2);
    expect((await voucherOf(c))[0]!.links).toHaveLength(2);
    expect(await voucherOf(d)).toEqual(await voucherOf(c));
    await clean();
  });

  it('un movimiento que se corrige después de separarlo lleva su comprobante consigo', async () => {
    const a = await buy(10_000, '2026-06-10');
    const b = await buy(5_000, '2026-06-20');
    const shared = await unite(a, b);
    await k.cuadra.vouchers.unlink(shared.id, { transactionId: b });
    await k.cuadra.transactions.update(b, { values: { [k.field.reference]: { type: 'text', value: ncf('B01', 8) } } });
    expect(await voucherOf(b)).toMatchObject([{ number: ncf('B01', 8), docDate: '2026-06-20' }]);
    expect(await repeated()).toEqual([]);
  });

  it('la incidencia trae cada sitio, y solo ofrece unir lo del mismo suplidor', async () => {
    const b = await buy(5_000, '2026-06-20');
    const a = await buy(10_000, '2026-06-10');
    const [issue] = await repeated();
    expect(issue!.unite).toBe(true);
    expect(issue!.copies!.map((c) => [c.ref.id, c.date, c.totalMinor])).toEqual([[a, '2026-06-10', 11_800], [b, '2026-06-20', 5_900]]);
    // El mismo número propio (compra a un informal) con dos personas: solo se corrige.
    const other = await k.contact('Otro de Ejemplo', '999000038');
    await k.buy(1_000, { who: supplier, voucher: ncf('B11', 1) });
    await k.buy(1_000, { who: other, voucher: ncf('B11', 1) });
    expect((await repeated()).filter((i) => i.data['number'] === ncf('B11', 1)).map((i) => i.unite)).toEqual([false, false]);
  });

  it('cada movimiento dice con qué otros va; las partes de su recibo no cuentan', async () => {
    const a = await buy(10_000, '2026-06-10');
    const b = await buy(5_000, '2026-07-02');
    expect(await k.cuadra.vouchers.companions(a)).toBeNull();
    const shared = await unite(a, b);
    expect(await k.cuadra.vouchers.companions(a)).toEqual({
      voucherId: shared.id, closed: false, items: [{ target: { transactionId: b }, ref: { type: 'movement', id: b }, label: 'Compra de ejemplo', date: '2026-07-02', amountMinor: 5_900 }],
    });
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-06-30' });
    expect((await k.cuadra.vouchers.companions(b))!.closed).toBe(true);
  });

  it('unir varios es una sola acción del historial', async () => {
    const [a, b, c] = [await buy(1_000, '2026-06-01'), await buy(1_000, '2026-06-02'), await buy(1_000, '2026-06-03')];
    const actions = async () => (await k.cuadra.integrity.verify(k.ws)).actions;
    const before = await actions();
    await k.cuadra.vouchers.link((await voucherOf(a))[0]!.id, [{ transactionId: b }, { transactionId: c }]);
    expect(await actions()).toBe(before + 1);
    expect((await voucherOf(a))[0]!.links).toHaveLength(3);
  });
});
