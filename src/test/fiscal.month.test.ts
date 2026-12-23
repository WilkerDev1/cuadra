// Que el mes cuadre: el ITBIS del IT-1, el del 606 contra el 607, el de los libros y el de Impuestos son el mismo número,
// y cuando no lo son, el puente dice por qué hasta el centavo. Primero dos negocios como los de verdad; después, al azar.
import { describe, expect, it } from 'vitest';
import { addDays } from '../core/dates';
import { isDomainError } from '../core/errors';
import type { FiscalMonth } from '../core/services/fiscal-month';
import type { Id, IsoDate, Minor } from '../core/types';
import { fiscalKit, ncf, type FiscalKit } from './fiscalKit';
import { prng } from './prng';

/** Lo que dice cada sitio del ITBIS de un mes. */
async function figures(k: FiscalKit, month: string) {
  const c = k.cuadra;
  const m = await c.fiscal.month(k.ws, month);
  const position = await c.taxes.position(k.ws, month);
  const [purchases, sales, consumers] = [await c.fiscal.preview(k.ws, '606', month), await c.fiscal.preview(k.ws, '607', month), await c.fiscal.consumers(k.ws, month)];
  if (purchases.totals === null || !('vatCreditMinor' in purchases.totals) || sales.totals === null || !('baseMinor' in sales.totals)) throw new Error('faltan totales');
  const { rows, balanced } = await c.books.trialBalance(k.ws, { from: m.from, to: m.to });
  expect(balanced).toBe(true);
  const catalog = await c.books.catalog(k.ws);
  const moved = (key: string, side: 'credit' | 'debit'): Minor => {
    const id = catalog.accounts.find((a) => a.systemKey === key)!.id;
    const r = rows.find((x) => x.accountId === id);
    return r === undefined ? 0 : side === 'credit' ? r.creditMinor - r.debitMinor : r.debitMinor - r.creditMinor;
  };
  return {
    m, position, purchases, sales, consumers,
    books: { charged: moved('vat_payable', 'credit'), advanced: moved('vat_advance', 'debit'), heldFromMe: moved('withholding_advance', 'debit'), heldByMe: moved('withholding_payable', 'credit') },
    /** 607 y su resumen, menos 606. */
    filed: sales.totals.vatMinor + consumers.vatMinor - purchases.totals.vatCreditMinor - sales.totals.vatWithheldMinor,
  };
}
const bridged = (m: FiscalMonth): Minor => m.vat.byDateMinor + m.vat.bridge.reduce((s, b) => s + b.effectMinor, 0);

/** Un mes sin nada raro: todo es el mismo número y solo se admiten los centavos de calcular sobre el total. */
async function agrees(k: FiscalKit, month: string) {
  const f = await figures(k, month);
  const { m, position, books } = f;
  expect(m.vat.byDateMinor).toBe(position.payableMinor);
  expect(books).toEqual({
    charged: position.chargedMinor, advanced: position.advancedMinor, heldFromMe: position.withheldMinor + position.isrWithheldMinor, heldByMe: position.toRemit.vatMinor + position.toRemit.isrMinor,
  });
  expect(f.filed).toBe(position.payableMinor);
  expect(m.vat.bridge.map((b) => b.reason).filter((r) => r !== 'rounding')).toEqual([]);
  expect(bridged(m)).toBe(m.vat.bySheetMinor);
  expect(Math.abs(m.vat.bySheetMinor - m.vat.byDateMinor)).toBeLessThanOrEqual(10);
  expect(m.vat.sheet.checks).toEqual([]);
  expect(m.withheld.made).toMatchObject({ vatMinor: position.toRemit.vatMinor, isrMinor: position.toRemit.isrMinor });
  expect(m.vat.withholdingToPayMinor).toBe(position.toRemit.vatMinor);
  const ir17 = await k.cuadra.fiscal.ir17(k.ws, month);
  expect((ir17?.lines ?? []).reduce((s, l) => s + l.withheldMinor, 0)).toBe(position.toRemit.isrMinor);
  return f;
}
const blocking = (f: { problems: Array<{ severity: string; code: string }> }) => f.problems.filter((p) => p.severity === 'blocks').map((p) => p.code);

const day = (n: number): IsoDate => `2026-06-${String(n).padStart(2, '0')}`;

describe('un mes de verdad', () => {
  it('un colmado: 30 compras y 30 ventas, con consumo, una nota y una mercancía al 16 %', async () => {
    const k = await fiscalKit();
    const rng = prng(11);
    const suppliers = [await k.contact('Distribuidora Ficticia', '999000012'), await k.contact('Almacén Inventado', '999000020')];
    const cafeteria = await k.contact('Cafetería de Ejemplo', '999000039');
    const anyone = await k.contact('Cliente de paso');
    for (const prefix of ['B01', 'B02', 'B04']) await k.cuadra.fiscal.addSequence(k.ws, { prefix, from: 1, to: 100 });

    for (let i = 1; i <= 30; i += 1) {
      const kind = i % 10 === 0 ? 'itbis_16' : 'itbis_18';
      const id = await k.buy(rng.int(50_000, 900_000), {
        who: suppliers[i % 2]!, date: day(rng.int(1, 30)), voucher: ncf(i % 15 === 0 ? 'B02' : 'B01', i), taxes: [kind], category: i % 7 === 0 ? 'electricidad' : 'mercancia', account: i % 3 === 0 ? 'caja' : 'banco', pay: i % 3 === 0 ? 'efectivo' : 'transferencia',
      });
      // Dos eran facturas de consumo: su ITBIS no se adelanta.
      if (i % 15 === 0) {
        const [v] = await k.cuadra.vouchers.list(k.ws, { target: { transactionId: id } });
        await k.cuadra.vouchers.update(v!.id, { vatToCostMinor: (await k.cuadra.transactions.get(id)).taxes[0]!.amountMinor });
      }
    }
    let last: Id = '';
    for (let i = 1; i <= 29; i += 1) {
      const known = i % 4 === 0;
      const draft = (await k.cuadra.invoices.create({
        workspaceId: k.ws, contactId: known ? cafeteria : anyone, issueDate: day(Math.min(i, 30)), categoryOptionId: k.cat['ventas']!,
        lines: [{ description: 'Víveres', quantityMilli: rng.int(1, 9) * 500, unitPriceMinor: rng.int(5000, 90_000), taxId: k.tax['itbis_18']! }, { description: 'Arroz', unitPriceMinor: rng.int(3000, 40_000) }],
      })).value;
      last = (await k.cuadra.invoices.issue(draft.id, known ? {} : { paid: { accountId: k.acc['caja']!, date: day(Math.min(i, 30)) } })).value.id;
      if (i === 28) {
        const note = (await k.cuadra.invoices.creditNote(last, { lines: [{ description: 'Víveres devueltos', unitPriceMinor: 2000, taxId: k.tax['itbis_18']! }] })).value;
        await k.cuadra.invoices.issue(note.id);
      }
    }
    const f = await agrees(k, '2026-06');
    expect(blocking(f.purchases)).toEqual([]);
    expect(blocking(f.sales)).toEqual([]);
    // Las dos de consumo no van al 606.
    expect([f.purchases.count, f.sales.count + f.consumers.count]).toEqual([28, 30]);
    expect(f.m.issues).toEqual([]);
    expect(f.m.vat.byDateMinor).not.toBe(0);
  }, 60_000);

  it('una empresa de servicios: a crédito, con retenciones en los dos sentidos y cobros del mes anterior', async () => {
    const k = await fiscalKit({ profile: { sells: 'services', legalName: 'Servicios de Ejemplo SRL' } });
    const rng = prng(23);
    const c = k.cuadra;
    const clients = [await k.contact('Empresa Ficticia', '999000012'), await k.contact('Constructora Inventada', '999000020')];
    const freelancer = await k.contact('Técnico de Ejemplo', '99900000011');
    const vendor = await k.contact('Oficina de Ejemplo', '999000039');
    await c.fiscal.addSequence(k.ws, { prefix: 'B01', from: 1, to: 100 });
    await c.fiscal.addSequence(k.ws, { prefix: 'B11', from: 1, to: 100 });

    // De mayo queda una factura por cobrar: se cobra en junio, con su retención.
    const bill = async (date: IsoDate, i: number) => {
      const d = (await c.invoices.create({ workspaceId: k.ws, contactId: clients[i % 2]!, issueDate: date, categoryOptionId: k.cat['servicios']!, lines: [{ description: 'Mantenimiento', unitPriceMinor: rng.int(200_000, 2_000_000), taxId: k.tax['itbis_18']! }] })).value;
      return (await c.invoices.issue(d.id)).value;
    };
    const may = await bill('2026-05-20', 0);
    expect(may.fiscalNumber).toBe('B0100000001');
    for (let i = 1; i <= 29; i += 1) {
      const b = await bill(day(i), i);
      if (i % 3 === 0) await c.invoices.collect(b.id, { accountId: k.acc['banco']!, date: day(30), withhold: [k.tax['ret_itbis_30']!] });
    }
    await c.invoices.collect(may.id, { accountId: k.acc['banco']!, date: day(15), withhold: [k.tax['ret_itbis_30']!] });

    for (let i = 1; i <= 20; i += 1) await k.buy(rng.int(20_000, 400_000), { who: vendor, date: day(i), voucher: ncf('B01', i), category: 'alquiler' });
    // Un informal: comprobante de compras propio, todo el ITBIS retenido y su ISR.
    for (let i = 1; i <= 5; i += 1) {
      await k.buy(rng.int(20_000, 400_000), { who: freelancer, date: day(i + 20), voucher: ncf('B11', i), category: 'contador', taxes: ['itbis_18', 'ret_itbis_100', 'ret_isr_2'] });
    }
    // Y a crédito: el ITBIS cuenta desde la compra, y la retención, al pagar.
    for (let i = 1; i <= 5; i += 1) {
      const { value } = await c.debts.chargeContact({
        workspaceId: k.ws, side: 'owe', contactId: vendor, amountMinor: 118_000 * i, date: day(i), categoryOptionId: k.cat['contador']!, taxes: [{ taxId: k.tax['itbis_18']! }], voucher: ncf('B01', 50 + i),
      });
      if (i === 5) await c.debts.addPayment(value.debt.id, { accountId: k.acc['banco']!, amountMinor: 118_000 - 5400, date: day(28), taxes: [{ taxId: k.tax['itbis_18']! }, { taxId: k.tax['ret_itbis_30']! }] });
    }
    const f = await agrees(k, '2026-06');
    expect(blocking(f.purchases)).toEqual([]);
    expect(blocking(f.sales)).toEqual([]);
    // 30 compras, 29 ventas y la de mayo, que vuelve por su retención.
    expect([f.purchases.count, f.sales.count]).toEqual([30, 30]);
    expect(f.m.vat.withheldMinor).toBeGreaterThan(0);
    expect(f.m.withheld.made.isrMinor).toBeGreaterThan(0);
    expect(f.m.issues).toEqual([]);
  }, 60_000);
});

const MONTHS = ['2026-04', '2026-05', '2026-06'] as const;
/** Lo que a una operación al azar se le puede contestar que no. */
const REFUSED = ['already_voided', 'fiscal_number_used', 'invalid_amount', 'invalid_date', 'invoice_not_issued', 'invoice_empty', 'debt_settled', 'not_found', 'invoice_has_payments', 'tax_not_applicable', 'fiscal_number_invalid', 'debt_has_balance'];

describe('libros al azar', () => {
  it.each(process.env['SEMILLAS'] === undefined ? [1, 2, 3, 4, 5, 6] : Array.from({ length: Number(process.env['SEMILLAS']) }, (_, i) => i + 100))('semilla %i: el puente explica la diferencia entera en cada mes', async (seed) => {
    const k = await fiscalKit({ seed });
    const c = k.cuadra;
    const rng = prng(seed * 7919);
    const people = [await k.contact('Uno', '999000012'), await k.contact('Dos', '99900000011'), await k.contact('Sin RNC')];
    const bought: Id[] = [];
    const invoices: Id[] = [];
    const reasons = new Set<string>();
    const done = new Set<number>();
    let n = 0;
    const date = () => addDays('2026-04-01', rng.int(0, 90));
    const ops: Array<() => Promise<unknown>> = [
      async () => bought.push(await k.buy(rng.int(1, 900_000), { who: rng.pick(people), date: date(), voucher: ncf(rng.pick(['B01', 'B01', 'B01', 'B02', 'B14', 'B11']), (n += 1)), taxes: rng.pick([['itbis_18'], ['itbis_16'], ['itbis_18', 'ret_itbis_30'], ['itbis_18', 'ret_itbis_100', 'ret_isr_2']]) })),
      async () => bought.push(await k.buy(rng.int(1, 900_000), { who: rng.pick(people), date: date(), taxes: rng.pick([['itbis_18'], ['itbis_18', 'ret_itbis_30'], []]) })),
      async () => k.sell(rng.int(1, 900_000), { who: rng.pick(people), date: date(), taxes: rng.pick([['itbis_18'], ['itbis_18', 'ret_itbis_30']]) }),
      async () => {
        const d = (await c.invoices.create({
          workspaceId: k.ws, contactId: rng.pick(people), issueDate: date(), categoryOptionId: k.cat['ventas']!, fiscalNumber: rng.chance(0.8) ? ncf(rng.pick(['B01', 'B02']), (n += 1)) : null,
          lines: Array.from({ length: rng.int(1, 3) }, () => ({ description: 'Artículo', unitPriceMinor: rng.int(1, 300_000), taxId: rng.pick([k.tax['itbis_18']!, k.tax['itbis_16']!, null]) })),
        })).value;
        invoices.push((await c.invoices.issue(d.id)).value.id);
      },
      async () => {
        if (invoices.length === 0) return;
        const i = await c.invoices.get(rng.pick(invoices));
        if (rng.chance(0.5)) await c.invoices.collect(i.id, { accountId: k.acc['banco']!, date: addDays(i.issueDate, rng.int(0, 40)), ...(i.taxMinor > 0 && rng.chance(0.6) ? { withhold: [k.tax['ret_itbis_30']!] } : {}) });
        else {
          const note = (await c.invoices.creditNote(i.id)).value;
          await c.invoices.issue(note.id, { patch: { issueDate: addDays(i.issueDate, rng.int(0, 50)), ...(i.fiscalNumber === null ? {} : { fiscalNumber: ncf('B04', (n += 1)) }) } });
        }
      },
      async () => {
        await c.debts.chargeContact({ workspaceId: k.ws, side: rng.pick(['owe', 'owed']), contactId: rng.pick(people), amountMinor: rng.int(1000, 500_000), date: date(), categoryOptionId: k.cat[rng.pick(['mercancia', 'contador'])]!, taxes: [{ taxId: k.tax['itbis_18']! }], ...(rng.chance(0.7) ? { voucher: ncf('B01', (n += 1)) } : {}) });
      },
      async () => {
        const [debt] = (await c.debts.list(k.ws, { side: 'owe' })).filter((d) => d.balanceMinor > 1000);
        if (debt !== undefined) await c.debts.addPayment(debt.id, { accountId: k.acc['banco']!, amountMinor: rng.int(1, Math.floor(debt.balanceMinor / 2)), date: date(), taxes: [{ taxId: k.tax['itbis_18']! }, { taxId: k.tax['ret_itbis_30']! }] });
      },
      async () => {
        const id = rng.pick(bought.length > 0 ? bought : ['']);
        const [v] = id === '' ? [] : await c.vouchers.list(k.ws, { target: { transactionId: id } });
        if (v === undefined) return;
        const vat = (await c.transactions.get(id)).taxes.find((t) => t.taxId === k.tax['itbis_18'])?.amountMinor ?? 0;
        await c.vouchers.update(v.id, rng.pick([{ vatToCostMinor: rng.pick([vat, Math.floor(vat / 3)]) }, { reportMonth: addDays(`${v.docDate.slice(0, 7)}-28`, 10).slice(0, 7) }, { extra: { proportionalMinor: Math.floor(vat / 2) } }]));
      },
      async () => {
        if (bought.length > 0 && rng.chance(0.3)) await c.transactions.void(rng.pick(bought), 'Prueba');
      },
    ];
    for (let i = 0; i < 70; i += 1) {
      const op = rng.int(0, ops.length - 1);
      try {
        await ops[op]!();
        done.add(op);
      } catch (e) {
        if (!isDomainError(e) || !REFUSED.includes(e.code)) throw e;
      }
      if (i % 23 !== 22 && i !== 69) continue;
      for (const month of MONTHS) {
        const { m, position, books } = await figures(k, month);
        const where = `semilla ${seed}, paso ${i}, ${month}: ${JSON.stringify(m.vat.bridge)}`;
        expect(m.vat.byDateMinor, where).toBe(position.payableMinor);
        expect(books, where).toEqual({
          charged: position.chargedMinor, advanced: position.advancedMinor, heldFromMe: position.withheldMinor + position.isrWithheldMinor, heldByMe: position.toRemit.vatMinor + position.toRemit.isrMinor,
        });
        expect(bridged(m), where).toBe(m.vat.bySheetMinor);
        for (const b of m.vat.bridge) reasons.add(b.reason);
      }
    }
    expect([...reasons]).not.toContain('other');
    expect(reasons.size).toBeGreaterThan(1);
    expect(done.size).toBe(ops.length);
  }, 60_000);
});
