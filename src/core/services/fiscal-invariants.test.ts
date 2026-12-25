// Lo que tiene que cuadrar en cualquier libro. Cinco repasos seguidos encontraron fallos de la misma clase: dos sitios que
// calculaban lo mismo cada uno por su lado. Aquí no se mira ningún caso: se arman libros al azar con todo lo que ha fallado
// alguna vez y se comprueba que cada cifra es la misma en todas partes, y la misma que sale de leer las filas a pelo.
// Lo que ya falló entra en todos (`base`), para que no dependa de que el azar lo traiga; lo demás, al azar.
//
// Unos pocos van en la batería. Para muchos: SEMILLAS=170 DESDE=1000 vitest run fiscal-invariants
import { describe, expect, it } from 'vitest';
import { fiscalKit, ncf, type FiscalKit } from '../../test/fiscalKit';
import { prng } from '../../test/prng';
import { addDays, monthRange } from '../dates';
import { isDomainError } from '../errors';
import { fiscalPackToSheets } from '../export/fiscal';
import { shiftMonth } from '../fiscal/do/holidays';
import type { Obligation } from '../fiscal/do/obligations';
import type { TaxInput } from '../tax-math';
import type { Id, IsoDate, Minor, Voucher } from '../types';
import { DELIVERABLES, filesIt1, type FiscalMonth, type MonthObligation } from './fiscal-month';

const MONTHS = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08'] as const;
const START: IsoDate = '2026-08-12';
/** El mes de antes del primero: en él solo está lo que retuvo la tarjeta. */
const BEFORE = '2025-12';
const STEPS = 34;
const SEEDS = process.env['SEMILLAS'] === undefined ? [1, 2, 3, 4, 5, 6, 7, 8] : Array.from({ length: Number(process.env['SEMILLAS']) }, (_, i) => i + Number(process.env['DESDE'] ?? 100));
/** Lo que a una operación al azar se le puede contestar que no. */
// Lo que se tiene que negar: anular una factura cobrada, o el cargo de una factura emitida, cambiar de cuenta un dividido y
// devolver uno que pasó a otra cuenta y sigue vivo allí.
const REFUSED = ['period_closed', 'invalid_date', 'closing_date_invalid', 'already_voided', 'invoice_has_payments', 'invoice_issued', 'split_mismatch', 'movement_moved'];
/** Lo que de un papel es de una de sus mitades. */
type Own = Pick<Voucher, 'tipMinor' | 'vatToCostMinor' | 'otherTaxesMinor'>;
const ownOf = (v: Own): Own => ({ tipMinor: v.tipMinor, vatToCostMinor: v.vatToCostMinor, otherTaxesMinor: v.otherTaxesMinor });
const addUp = (list: readonly Own[]): Own => ({ tipMinor: sum(list.map((x) => x.tipMinor)), vatToCostMinor: sum(list.map((x) => x.vatToCostMinor)), otherTaxesMinor: sum(list.map((x) => x.otherTaxesMinor)) });

const sum = (list: readonly Minor[]): Minor => list.reduce((a, b) => a + b, 0);
const share = (v: Minor, bp: number): Minor => Math.round((v * bp) / 10_000);
/** La retención de ISR que valía ese día: las tasas cambiaron el 1 de julio de 2026 (Ley 30-26). */
const feesOn = (date: IsoDate) => (date < '2026-07-01' ? ['ret_isr_10', 1000] as const : ['ret_isr_15', 1500] as const);
const technicalOn = (date: IsoDate) => (date < '2026-07-01' ? ['ret_isr_2', 200] as const : ['ret_isr_3', 300] as const);
const keyOf = (o: Pick<Obligation, 'key' | 'period'>) => `${o.key}|${o.period}`;
const pendingOf = (m: FiscalMonth): MonthObligation[] => m.obligations.filter((o) => o.state === 'pending' || o.state === 'overdue');

/** Una compra a crédito que se pagó en partes, sola en la cuenta de su suplidor. */
interface InParts { debtId: Id; voucher: string; netMinor: Minor; vatMinor: Minor; abroad: boolean }

class Book {
  readonly abroad = new Set<Id>();
  readonly parts: InParts[] = [];
  readonly plain: Id[] = [];
  readonly invoices: Id[] = [];
  readonly foreignCash: Id[] = [];
  /** De cada papel unido, qué puso cada mitad; y las mitades que volvieron a ir por su cuenta. */
  readonly joined: Array<{ paper: Id; halves: Array<{ tx: Id; own: Own }> }> = [];
  readonly alone: Array<{ tx: Id; own: Own }> = [];
  /** Los que son el mismo en otra cuenta: de cada grupo, como mucho uno vivo. */
  readonly families: Set<Id>[] = [];
  /** De los papeles que se arman a sabiendas: monto e ITBIS que el 606 tiene que decir de ellos, se repitan las veces que se repitan. */
  readonly known = new Map<string, [netMinor: Minor, vatMinor: Minor]>();
  /** Desde cuándo declara y con qué saldo empezó, tal como se dijo la última vez. */
  start: { since?: string; openingCreditMinor?: Minor } = {};
  readonly done = new Set<string>();
  private n = 0;
  constructor(readonly k: FiscalKit, readonly rng: ReturnType<typeof prng>) {}

  get c() { return this.k.cuadra; }
  number(type: string) { return ncf(type, (this.n += 1)); }
  date(): IsoDate { return addDays('2026-01-05', this.rng.int(0, 200)); }
  /** Un suplidor nuevo: así su cuenta es una sola compra. El RNC es inventado y su dígito no cuadra. */
  supplier(kind: 'rnc' | 'cedula' | 'abroad' = 'rnc'): Promise<Id> { this.n += 1; return this.k.contact(`Suplidor ${this.n}`, kind === 'abroad' ? null : `999${String(this.n).padStart(kind === 'rnc' ? 6 : 8, '0')}`); }
  tax(key: string, baseMinor: Minor, amountMinor: Minor): TaxInput { return { taxId: this.k.tax[key]!, baseMinor, amountMinor }; }
  /** Los comprobantes a los que les falta algo de lo que respaldaban: ya no dicen la compra con la que se armaron. */
  async cut(): Promise<Set<string>> {
    const rows = await this.k.driver.all<{ number: string }>(
      `SELECT DISTINCT v.number FROM vouchers v JOIN voucher_links l ON l.voucher_id = v.id LEFT JOIN transactions t ON t.id = l.transaction_id LEFT JOIN debt_entries e ON e.id = l.debt_entry_id
       WHERE v.workspace_id = ? AND v.number IS NOT NULL AND (t.status = 'voided' OR e.voided_at IS NOT NULL)`, [this.k.ws]);
    return new Set(rows.map((r) => r.number));
  }
  async voucherOf(id: Id): Promise<Voucher | undefined> { return (await this.c.vouchers.list(this.k.ws, { target: { transactionId: id } }))[0]; }

  ops: Record<string, () => Promise<unknown>> = {
    compra: async () => {
      const date = this.date();
      this.plain.push(await this.k.buy(this.rng.int(1_000, 900_000), {
        who: await this.supplier(), date, voucher: this.number('B01'), category: this.rng.pick(['mercancia', 'contador', 'alquiler', 'electricidad']),
        taxes: this.rng.pick([['itbis_18'], ['itbis_16'], ['itbis_18', 'ret_itbis_30'], ['itbis_16', 'ret_itbis_30'], ['itbis_18', technicalOn(date)[0]]]),
      }));
    },
    // Todo el ITBIS se le retiene a una persona: con un RNC la casilla se pregunta.
    persona: async () => {
      const date = this.date();
      this.plain.push(await this.k.buy(this.rng.int(1_000, 900_000), { who: await this.supplier('cedula'), date, voucher: this.number(this.rng.pick(['B01', 'B11'])), category: 'contador', taxes: [this.rng.pick(['itbis_18', 'itbis_16']), 'ret_itbis_100', feesOn(date)[0]] }));
    },
    sinComprobante: async () => this.k.buy(this.rng.int(1_000, 90_000), { date: this.date(), taxes: ['itbis_18'] }),
    consumo: async () => this.k.buy(this.rng.int(1_000, 90_000), { who: await this.supplier(), date: this.date(), voucher: this.number('B02') }),
    mezclada: async () => {
      const id = await this.k.buy(this.rng.int(10_000, 900_000), { who: await this.supplier(), date: this.date(), voucher: this.number('B01'), taxes: this.rng.pick([['itbis_18'], ['itbis_18', 'ret_itbis_30']]) });
      const t = await this.c.transactions.get(id);
      const [vat, v] = [t.taxes[0]!, (await this.voucherOf(id))!];
      const goodsMinor = this.rng.int(1, vat.baseMinor);
      await this.c.vouchers.update(v.id, { goodsMinor, servicesMinor: vat.baseMinor - goodsMinor, vatToCostMinor: this.rng.pick([0, 0, vat.amountMinor, Math.floor(vat.amountMinor / 3)]), ...(this.rng.chance(0.3) ? { extra: { proportionalMinor: this.rng.int(1, vat.amountMinor) } } : {}) });
    },
    fuera: async () => {
      const date = this.date();
      const key = date < '2026-07-01' ? 'ret_isr_27' : this.rng.pick(['ret_isr_27', 'ret_isr_15']);
      const who = await this.supplier('abroad');
      this.abroad.add(who);
      const id = await this.k.buy(this.rng.int(10_000, 900_000), { who, date, voucher: this.number('B17'), category: 'contador', taxes: [key] });
      this.plain.push(id);
      this.foreignCash.push(id);
    },
    /** El suplidor devuelve dinero con su nota de crédito. */
    devolucion: async () => {
      const [who, date, voucher] = [await this.supplier(), this.date(), this.number('B01')];
      const net = this.rng.int(10_000, 900_000);
      await this.k.buy(net, { who, date, voucher });
      const id = await this.k.sell(this.rng.int(1_000, net), { who, date: addDays(date, this.rng.int(0, 40)), voucher: this.number('B04'), category: 'mercancia' });
      await this.c.vouchers.update((await this.voucherOf(id))!.id, { modifies: voucher, vatToCostMinor: this.rng.pick([0, 0, 50]) });
    },
    enPartes: async () => this.inParts(),
    // En dos meses seguro: al exterior, y a una persona a la que se le retiene todo.
    fueraEnPartes: async () => this.inParts('abroad'),
    personaEnPartes: async () => this.inParts('person'),
    /** Un papel de una compra a crédito y otra de contado, y lo del crédito se paga meses después con su retención. */
    papelDeVarios: async () => {
      const [who, date, voucher] = [await this.supplier(), this.date(), this.number('B01')];
      const [net, cash] = [this.rng.int(10_000, 900_000), this.rng.int(10_000, 900_000)];
      const vat = share(net, 1800);
      const { value } = await this.c.debts.chargeContact({
        workspaceId: this.k.ws, side: 'owe', contactId: who, amountMinor: net + vat, date, categoryOptionId: this.k.cat['contador']!, voucher, taxes: [this.tax('itbis_18', net, vat)],
      });
      const id = await this.k.buy(cash, { who, voucher, date: addDays(date, this.rng.int(0, 10)), category: 'contador' });
      const [paper] = await this.c.vouchers.list(this.k.ws, { target: { debtEntryId: value.entry.id } });
      await this.c.vouchers.link(paper!.id, { transactionId: id });
      const held = share(vat, 3000);
      await this.c.debts.addPayment(value.debt.id, { accountId: this.k.acc['banco']!, amountMinor: net + vat - held, date: addDays(date, this.rng.int(62, 90)), taxes: [this.tax('itbis_18', net, vat), this.tax('ret_itbis_30', vat, held)] });
      this.known.set(voucher, [net + cash, vat + share(cash, 1800)]);
    },
    /** El cargo no contó el ITBIS y lo trae el abono, con el mismo comprobante: es una compra, no dos. */
    abonoConItbis: async () => {
      const [who, date, voucher] = [await this.supplier(), this.date(), this.number('B01')];
      const net = this.rng.int(10_000, 900_000);
      const vat = share(net, 1800);
      const { value } = await this.c.debts.chargeContact({ workspaceId: this.k.ws, side: 'owe', contactId: who, amountMinor: net + vat, date, categoryOptionId: this.k.cat['contador']!, voucher });
      const paid = await this.c.debts.addPayment(value.debt.id, { accountId: this.k.acc['banco']!, amountMinor: net + vat, date: addDays(date, this.rng.int(0, 40)), taxes: [this.tax('itbis_18', net, vat)] });
      const [paper] = await this.c.vouchers.list(this.k.ws, { target: { debtEntryId: value.entry.id } });
      await this.c.vouchers.link(paper!.id, { transactionId: paid.value.entry.transactionId! });
      this.known.set(voucher, [net, vat]);
    },
    /** Se retuvo menos que el porcentaje de la tasa y se escribió a mano: detrás hay lo retenido entre su porcentaje. */
    porMano: async () => {
      const id = await this.k.buy(this.rng.int(10_000, 900_000), { who: await this.supplier(), date: this.date(), voucher: this.number('B01'), category: 'contador' });
      const [vat] = (await this.c.transactions.get(id)).taxes;
      const held = this.rng.int(100, share(vat!.amountMinor, 3000) - 100);
      await this.c.transactions.update(id, { amountMinor: vat!.baseMinor + vat!.amountMinor - held, taxes: [this.tax('itbis_18', vat!.baseMinor, vat!.amountMinor), this.tax('ret_itbis_30', vat!.amountMinor, held)] });
    },
    /** Se pagó de más, con su retención: lo segundo ya no salda nada y lo retenido hay que entregarlo igual. */
    deMas: async () => {
      const [who, date] = [await this.supplier(), this.date()];
      const { value } = await this.c.debts.chargeContact({ workspaceId: this.k.ws, side: 'owe', contactId: who, amountMinor: 118_000, date, categoryOptionId: this.k.cat['contador']!, voucher: this.number('B01'), taxes: [this.tax('itbis_18', 100_000, 18_000)] });
      for (const on of [date, addDays(date, this.rng.int(0, 60))]) {
        await this.c.debts.addPayment(value.debt.id, { accountId: this.k.acc['banco']!, amountMinor: 112_600, date: on, taxes: [this.tax('itbis_18', 100_000, 18_000), this.tax('ret_itbis_30', 18_000, 5_400)] });
      }
    },
    aCredito: async () => {
      const date = this.date();
      const { value } = await this.c.debts.chargeContact({
        workspaceId: this.k.ws, side: this.rng.pick(['owe', 'owed']), contactId: await this.supplier(), amountMinor: this.rng.int(10_000, 500_000), date, categoryOptionId: this.k.cat['mercancia']!, taxes: [{ taxId: this.k.tax['itbis_18']! }], voucher: this.number('B01'),
      });
      if (this.rng.chance(0.6)) await this.c.debts.addPayment(value.debt.id, { accountId: this.k.acc['caja']!, amountMinor: this.rng.int(1, 9_000), date: addDays(date, this.rng.int(0, 60)) });
    },
    /** El mismo papel, anotado dos veces y unido: a veces de dos meses, a veces con su retención y sus propios importes. */
    unComprobante: async () => {
      const [who, voucher, date] = [await this.supplier(), this.number('B01'), this.date()];
      const taxes = this.rng.pick([['itbis_18'], ['itbis_18', 'ret_itbis_30']]);
      const [a, b] = [await this.k.buy(this.rng.int(20_000, 400_000), { who, voucher, date, taxes }), await this.k.buy(this.rng.int(20_000, 400_000), { who, voucher, date: addDays(date, this.rng.int(0, 45)), taxes })];
      const read = async () => [await this.voucherOf(a), await this.voucherOf(b)];
      for (const v of await read()) await this.c.vouchers.update(v!.id, { tipMinor: this.rng.int(0, 1_000), vatToCostMinor: this.rng.int(0, 3_000), otherTaxesMinor: this.rng.int(0, 500) });
      const before = await read();
      await this.c.vouchers.link(before[0]!.id, { transactionId: b });
      if (this.rng.chance(0.3)) {
        await this.c.vouchers.unlink(before[0]!.id, { transactionId: this.rng.pick([a, b]) });
        expect(await read(), 'unir y separar deja los dos papeles como estaban').toEqual(before);
        await this.c.vouchers.link(before[0]!.id, { transactionId: b });
      }
      const [joined] = await read();
      expect(ownOf(joined!)).toEqual(addUp(before.map((v) => ownOf(v!))));
      this.joined.push({ paper: joined!.id, halves: [{ tx: a, own: ownOf(before[0]!) }, { tx: b, own: ownOf(before[1]!) }] });
    },
    // Anular lo que sea: un abono con su retención, un cobro, una mitad de un papel unido, una compra suelta.
    anularCualquiera: async () => {
      const id = await this.any('active');
      if (id !== undefined) await this.c.transactions.void(id, 'Prueba');
    },
    anularMitad: async () => {
      if (this.joined.length > 0) await this.c.transactions.void(this.rng.pick(this.rng.pick(this.joined).halves).tx, 'Prueba');
    },
    restaurar: async () => {
      const id = await this.any('voided');
      if (id !== undefined) await this.restore(id);
    },
    // Lo que más se prueba de eso: el que se fue, con el suyo vivo o ya anulado.
    restaurarMovido: async () => {
      if (this.families.length === 0) return;
      const gone = await this.k.driver.all<{ id: Id }>("SELECT id FROM transactions WHERE status = 'voided' AND id IN (SELECT value FROM json_each(?)) ORDER BY date, seq, id", [JSON.stringify([...this.rng.pick(this.families)])]);
      if (gone.length > 0) await this.restore(this.rng.pick(gone).id);
    },
    lote: async () => {
      const ids = [...new Set([await this.any('active'), await this.any('active'), ...(this.joined.length === 0 ? [] : [this.rng.pick(this.rng.pick(this.joined).halves).tx])])].filter((x) => x !== undefined);
      if (ids.length === 0) return;
      const m = await this.c.bulk.move({ workspaceId: this.k.ws, select: { ids }, change: { op: 'void' }, dryRun: false });
      if (m.auditActionId !== null && this.rng.chance(0.5)) await this.c.bulk.revert(m.auditActionId);
    },
    cuentaEnLote: async () => {
      const ids = [...new Set([await this.any('active'), await this.any('active')])].filter((x) => x !== undefined);
      if (ids.length === 0) return;
      const to = this.rng.pick([this.k.acc['banco']!, this.k.acc['caja']!]);
      const m = await this.c.bulk.move({ workspaceId: this.k.ws, select: { ids }, change: { op: 'account', accountId: to }, dryRun: false });
      if (m.auditActionId === null) return;
      await this.follow(m.auditActionId);
      if (this.rng.chance(0.4)) {
        const back = await this.c.bulk.revert(m.auditActionId);
        if (back.auditActionId !== null) await this.follow(back.auditActionId);
      }
    },
    /** La factura es de un mes y se anota en el pago de después: con el suyo cerrado, ese pago no la cambia. */
    papelTarde: async () => {
      const date = this.date();
      const id = await this.k.buy(this.rng.int(1_000, 900_000), { who: await this.supplier(), date, category: 'contador', taxes: this.rng.pick([['itbis_18'], ['itbis_18', 'ret_itbis_30']]) });
      await this.c.vouchers.attach({ transactionId: id }, { number: this.number('B01'), docDate: addDays(date, -this.rng.int(5, 60)) });
      this.plain.push(id);
      this.late.push(id);
    },
    tocarTarde: async () => {
      if (this.late.length === 0) return;
      const id = this.rng.pick(this.late);
      const t = await this.c.transactions.get(id);
      await this.rng.pick([
        () => this.c.transactions.void(id, 'Prueba'),
        () => this.c.transactions.update(id, { amountMinor: t.amountMinor + 100 }),
        () => this.c.transactions.update(id, { taxes: [] }),
        () => (t.status === 'voided' ? this.restore(id) : this.c.transactions.void(id, 'Prueba')),
      ])();
    },
    cambiarCuenta: async () => {
      const id = await this.any('active');
      if (id === undefined) return;
      const from = (await this.c.transactions.get(id)).accountId;
      this.renamed(id, (await this.c.transactions.moveToAccount(id, from === this.k.acc['banco'] ? this.k.acc['caja']! : this.k.acc['banco']!)).value.id);
    },
    cambiarFecha: async () => {
      const id = await this.any('active');
      if (id !== undefined) await this.c.transactions.update(id, { date: addDays((await this.c.transactions.get(id)).date, this.rng.int(-20, 20)) });
    },
    // Una mitad resulta ser de otro papel: se lleva lo suyo, y la otra se queda con lo suyo.
    renumerar: async () => {
      if (this.joined.length === 0) return;
      const i = this.rng.int(0, this.joined.length - 1);
      const { paper, halves } = this.joined[i]!;
      const half = this.rng.pick(halves);
      // Anulado entero con su motivo, sus importes se fueron con él: con otro número no vuelven.
      const gone = (await this.c.vouchers.get(paper)).voidedAt !== null;
      await this.c.transactions.update(half.tx, { values: { [this.k.field.reference]: { type: 'text', value: this.number('B01') } } });
      this.joined.splice(i, 1);
      if (!gone) this.alone.push(...halves);
    },
    // Con un RNC la casilla de lo retenido entero la dice quien declara: las tres, y la del 16 %.
    casilla: async () => {
      const date = this.date();
      const id = await this.k.buy(this.rng.int(1_000, 900_000), { who: await this.supplier(), date, voucher: this.number('B01'), category: 'contador', taxes: [this.rng.pick(['itbis_18', 'itbis_16']), 'ret_itbis_100', feesOn(date)[0]] });
      this.plain.push(id);
      await this.c.vouchers.update((await this.voucherOf(id))!.id, { extra: { withholdingBox: this.rng.pick([40, 42, 44]) } });
    },
    dividida: async () => {
      const [a, b] = [this.rng.int(1_000, 90_000), this.rng.int(1_000, 90_000)];
      const [who, vatA, vatB] = [await this.supplier(), share(a, 1800), share(b, 1800)];
      const part = (net: Minor, vat: Minor, category: string) => ({ amountMinor: net + vat, values: { [this.k.categoryField]: { type: 'list' as const, optionId: this.k.cat[category]! } }, taxes: [this.tax('itbis_18', net, vat)] });
      await this.c.transactions.createSplit({
        accountId: this.k.acc['banco']!, kind: 'expense', date: this.date(), description: 'Compra de ejemplo', amountMinor: a + vatA + b + vatB, parts: [part(a, vatA, 'mercancia'), part(b, vatB, 'contador')],
        values: { [this.k.field.contact]: { type: 'list', optionId: who }, [this.k.field.reference]: { type: 'text', value: this.number('B01') } },
      });
    },
    // El que sea: de un movimiento o de un cargo. Los propios se anulan desde su factura.
    anularPapel: async () => {
      const rows = await this.k.driver.all<{ id: Id }>("SELECT id FROM vouchers WHERE workspace_id = ? AND side = 'received' AND voided_at IS NULL ORDER BY doc_date, number, id", [this.k.ws]);
      if (rows.length > 0) await this.c.vouchers.void(this.rng.pick(rows).id, { reason: 'Prueba' });
    },
    anularCargo: async () => {
      const rows = await this.k.driver.all<{ id: Id }>("SELECT e.id FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE d.workspace_id = ? AND e.kind = 'charge' AND e.voided_at IS NULL ORDER BY e.id", [this.k.ws]);
      if (rows.length > 0) await this.c.debts.voidEntry(this.rng.pick(rows).id);
    },
    anularFactura: async () => {
      if (this.invoices.length > 0) await this.c.invoices.void(this.rng.pick(this.invoices), { reason: 'Prueba', code: 5 });
    },
    /** Se pagó, con su retención, antes de que la compra se informe: lo retenido no espera. */
    adelantado: async () => {
      const id = await this.k.buy(this.rng.int(10_000, 900_000), { who: await this.supplier(), date: this.date(), voucher: this.number('B01'), category: 'contador', taxes: ['itbis_18', 'ret_itbis_30'] });
      const v = (await this.voucherOf(id))!;
      await this.c.vouchers.update(v.id, { reportMonth: shiftMonth(v.reportMonth, 1) });
    },
    otroMes: async () => {
      const v = this.plain.length === 0 ? undefined : await this.voucherOf(this.rng.pick(this.plain));
      if (v !== undefined) await this.c.vouchers.update(v.id, { reportMonth: shiftMonth(v.docDate.slice(0, 7), this.rng.int(0, 2)) });
    },
    anular: async () => { if (this.plain.length > 0) await this.c.transactions.void(this.rng.pick(this.plain), 'Prueba'); },
    venta: async () => this.k.sell(this.rng.int(1_000, 900_000), { date: this.date(), who: await this.supplier(), taxes: this.rng.pick([['itbis_18'], ['itbis_18', 'ret_itbis_30']]) }),
    factura: async () => {
      const issueDate = this.date();
      const d = (await this.c.invoices.create({
        workspaceId: this.k.ws, contactId: await this.supplier(), issueDate, categoryOptionId: this.k.cat['ventas']!, fiscalNumber: this.number(this.rng.pick(['B01', 'B02'])),
        lines: Array.from({ length: this.rng.int(1, 3) }, () => ({ description: 'Artículo', unitPriceMinor: this.rng.int(100, 900_000), taxId: this.rng.pick([this.k.tax['itbis_18']!, this.k.tax['itbis_16']!, null]) })),
      })).value;
      const i = (await this.c.invoices.issue(d.id)).value;
      this.invoices.push(i.id);
      if (this.rng.chance(0.5)) await this.c.invoices.collect(i.id, { accountId: this.k.acc['banco']!, date: addDays(issueDate, this.rng.int(0, 40)), ...(i.taxMinor > 0 && this.rng.chance(0.6) ? { withhold: [this.k.tax['ret_itbis_30']!] } : {}) });
    },
    nota: async () => {
      if (this.invoices.length === 0) return;
      const i = await this.c.invoices.get(this.rng.pick(this.invoices));
      this.invoices.splice(this.invoices.indexOf(i.id), 1); // una nota por factura: devuelve entera la suya
      const note = (await this.c.invoices.creditNote(i.id)).value;
      await this.c.invoices.issue(note.id, { patch: { issueDate: addDays(i.issueDate, this.rng.int(0, 50)), fiscalNumber: this.number('B04') } });
    },
    tarjeta: async () => this.c.fiscal.setCardWithheld(this.k.ws, this.rng.pick(MONTHS), this.rng.pick([null, this.rng.int(1, 20_000)])),
    regimen: async () => this.c.fiscal.saveProfile(this.k.ws, this.rng.pick([
      { regime: 'rst_income' }, { regime: 'rst_purchases' }, { regime: 'ordinary' }, { regime: 'ordinary' }, { vatPayer: false }, { vatPayer: true }, { person: 'natural', soleProprietor: false }, { person: 'company' }, { billing: 'electronic' }, { billing: null },
      { hasEmployees: 'unknown' }, { hasEmployees: true }, { paysAbroad: 'unknown' }, { paysAbroad: true }, { paysAbroad: null }, { size: null }, { regime: null },
    ] as const), this.rng.chance(0.7) ? { from: `${this.rng.pick(MONTHS)}-${this.rng.pick(['01', '15'])}` } : {}),
    principio: async () => {
      const input = this.rng.pick([{ since: this.rng.pick(MONTHS), openingCreditMinor: this.rng.int(0, 90_000) }, { openingCreditMinor: this.rng.int(0, 90_000) }, { since: '2026-01', openingCreditMinor: null }, { since: null, openingCreditMinor: null }]);
      await this.c.fiscal.saveProfile(this.k.ws, input);
      for (const [key, value] of Object.entries(input)) {
        if (value === null) delete this.start[key as keyof Book['start']];
        else Object.assign(this.start, { [key]: value });
      }
    },
    presentar: async () => {
      const m = await this.c.fiscal.month(this.k.ws, this.rng.pick(MONTHS));
      for (const o of m.obligations) {
        if (!this.rng.chance(0.6)) continue;
        this.k.clock.advance(1_000);
        await this.c.fiscal.file(this.k.ws, { obligation: o.key, period: o.period, status: this.rng.pick(['filed', 'filed', 'filed', 'not_applicable']), ...(o.key === 'it1' && this.rng.chance(0.2) ? { newCreditMinor: this.rng.int(0, 40_000) } : {}) });
      }
    },
    quitar: async () => {
      const [f] = await this.c.fiscal.filings(this.k.ws);
      if (f === undefined) return;
      await this.c.fiscal.unfile(f.id, 'Prueba');
      if (this.rng.chance(0.5)) await this.c.fiscal.restoreFiling(f.id);
    },
    cerrar: async () => { if (this.rng.chance(0.4)) await this.c.closings.close(this.k.ws, { throughDate: monthRange(this.rng.pick(MONTHS.slice(0, 5))).to }); },
    reabrir: async () => {
      const last = await this.c.closings.current(this.k.ws);
      if (last !== null) await this.c.closings.reopen(last.id, 'Prueba');
    },
    dias: async () => this.k.clock.advance(this.rng.int(1, 12) * 86_400_000),
  };

  /** Un ingreso o un gasto cualquiera del libro. */
  private async any(status: 'active' | 'voided'): Promise<Id | undefined> {
    const rows = await this.k.driver.all<{ id: Id }>("SELECT id FROM transactions WHERE workspace_id = ? AND status = ? AND kind IN ('income', 'expense') ORDER BY date, seq, id", [this.k.ws, status]);
    return rows.length === 0 ? undefined : this.rng.pick(rows).id;
  }

  /** Las compras cuyo comprobante es de antes de su pago. */
  readonly late: Id[] = [];

  /** El que cambió de cuenta es otro movimiento: lo que se seguía, se sigue con él. */
  private renamed(from: Id, to: Id): void {
    let family = this.families.find((f) => f.has(from));
    if (family === undefined) this.families.push((family = new Set([from])));
    family.add(to);
    this.current(to, [from]);
  }

  private current(id: Id, others: readonly Id[]): void {
    const old = new Set(others);
    for (const list of [this.plain, this.foreignCash, this.late]) for (const [i, x] of list.entries()) if (old.has(x)) list[i] = id;
    for (const h of [...this.joined.flatMap((j) => j.halves), ...this.alone]) if (old.has(h.tx)) h.tx = id;
  }

  /** Devolver: si vuelve uno que se había ido (su sustituto estaba anulado), lo que se seguía vuelve con él. */
  private async restore(id: Id): Promise<void> {
    await this.c.transactions.restore(id);
    const family = this.families.find((f) => f.has(id));
    if (family !== undefined) this.current(id, [...family]);
  }

  /** Un pase en bloque, leído de su historial: cada anulado con el suyo de la otra cuenta, por su orden. */
  private async follow(actionId: Id): Promise<void> {
    const lines = await this.k.driver.all<{ entity_id: Id; path: string }>("SELECT entity_id, path FROM audit_log_changes WHERE action_id = ? AND path IN ('status', '*') ORDER BY ord", [actionId]);
    const left = lines.filter((l) => l.path === 'status').map((l) => l.entity_id);
    for (const [i, to] of lines.filter((l) => l.path === '*').map((l) => l.entity_id).entries()) this.renamed(left[i]!, to);
  }

  /** Una compra a crédito pagada en partes. Con `fixed`, en dos meses distintos: al exterior, o a una persona. */
  private async inParts(fixed?: 'abroad' | 'person'): Promise<void> {
    const abroad = fixed === 'abroad' || (fixed === undefined && this.rng.chance(0.3));
    const [vatBp, isrOn] =
      abroad ? ([0, () => ['ret_isr_27', 2700] as const] as const)
      : fixed === 'person' ? ([10_000, feesOn] as const)
      : this.rng.pick([[3000, () => null], [10_000, feesOn], [3000, technicalOn], [0, technicalOn]] as const);
    const [who, date, netMinor] = [await this.supplier(abroad ? 'abroad' : vatBp === 10_000 ? 'cedula' : 'rnc'), this.date(), this.rng.int(10_000, 2_000_000)];
    const vatMinor = abroad ? 0 : share(netMinor, 1800);
    const voucher = this.number(abroad ? 'B17' : 'B01');
    const { value } = await this.c.debts.chargeContact({
      workspaceId: this.k.ws, side: 'owe', contactId: who, amountMinor: netMinor + vatMinor, date, categoryOptionId: this.k.cat['contador']!, voucher, ...(abroad ? {} : { taxes: [this.tax('itbis_18', netMinor, vatMinor)] }),
    });
    if (abroad) this.abroad.add(who);
    const times = fixed === undefined ? this.rng.int(1, 3) : 2;
    let [net, vat, on] = [netMinor, vatMinor, date];
    for (let i = times; i > 0; i -= 1) {
      const [base, tax] = i === 1 ? [net, vat] : [Math.floor(net / i), Math.floor(vat / i)];
      [net, vat, on] = [net - base, vat - tax, addDays(on, fixed === undefined ? this.rng.int(0, 40) : this.rng.int(31, 40))];
      const isr = isrOn(on);
      const [heldVat, heldIsr] = [share(tax, vatBp), share(base, isr?.[1] ?? 0)];
      await this.c.debts.addPayment(value.debt.id, {
        accountId: this.k.acc['banco']!, amountMinor: base + tax - heldVat - heldIsr, date: on,
        taxes: [...(tax === 0 ? [] : [this.tax('itbis_18', base, tax)]), ...(heldVat === 0 ? [] : [this.tax(vatBp === 3000 ? 'ret_itbis_30' : 'ret_itbis_100', tax, heldVat)]), ...(isr === null || heldIsr === 0 ? [] : [this.tax(isr[0], base, heldIsr)])],
      });
    }
    if ((await this.c.debts.get(value.debt.id)).balanceMinor !== 0) throw new Error('no quedó pagada');
    this.parts.push({ debtId: value.debt.id, voucher, netMinor, vatMinor, abroad });
  }

  /** Lo que ha fallado alguna vez, en todos los libros: con montos y fechas al azar, pero que esté. */
  async base(): Promise<void> {
    const { c, k } = this;
    const profile = async (input: Parameters<typeof c.fiscal.saveProfile>[1], from?: IsoDate) => {
      k.clock.advance(1_000);
      await c.fiscal.saveProfile(k.ws, input, from === undefined ? {} : { from });
    };
    // Algo que declarar antes del primer movimiento, y una compra grande que deja saldo a favor.
    await c.fiscal.setCardWithheld(k.ws, BEFORE, this.rng.int(1, 20_000));
    await c.fiscal.setCardWithheld(k.ws, this.rng.pick(MONTHS), this.rng.int(1, 20_000));
    await k.buy(this.rng.int(2_000_000, 5_000_000), { who: await this.supplier(), date: '2026-01-10', voucher: this.number('B01') });
    for (const name of ['fuera', 'fueraEnPartes', 'personaEnPartes', 'papelDeVarios', 'abonoConItbis', 'porMano']) {
      k.clock.advance(1_000);
      await this.ops[name]!();
    }
    // Un mes sin IT-1 en medio, y una respuesta que se pone y se borra.
    const gap = this.rng.pick(MONTHS.slice(2, 5));
    await profile({ regime: 'rst_income' }, `${gap}-01`);
    await profile({ regime: 'ordinary' }, `${shiftMonth(gap, 1)}-01`);
    await profile({ paysAbroad: true });
    await profile({ paysAbroad: null });
    // Con enero cerrado, tocar el principio no puede mover lo que enero decía.
    await c.closings.close(k.ws, { throughDate: '2026-01-31' });
    this.closed = await this.readClosed();
    try {
      await profile({ since: '2026-01', openingCreditMinor: 77_777 });
    } catch (e) {
      if (!isDomainError(e) || !REFUSED.includes(e.code)) throw e;
    }
    await this.checkClosed('el principio, con enero cerrado');
    await c.closings.reopen((await c.closings.current(k.ws))!.id, 'Prueba');
    this.closed = [];

    const refused = async (what: Promise<unknown>, code: string, where: string) => {
      await expect(what, where).rejects.toSatisfy((e) => isDomainError(e) && e.code === code);
    };
    // Una persona física que no es único dueño retiene: ese mes pide el IR-17.
    const month = this.rng.pick(MONTHS.slice(5, 7));
    await profile({ person: 'natural', soleProprietor: false }, `${month}-01`);
    this.plain.push(await k.buy(this.rng.int(10_000, 900_000), { who: await this.supplier('cedula'), date: `${month}-12`, voucher: this.number('B01'), category: 'contador', taxes: ['itbis_18', feesOn(`${month}-12`)[0]] }));
    await profile({ person: 'company' }, `${shiftMonth(month, 1)}-01`);

    // Uno que pasó a otra cuenta no vuelve con el nuevo vivo; con él anulado, sí, y entonces no vuelve el nuevo.
    const old = await k.buy(this.rng.int(10_000, 900_000), { who: await this.supplier(), date: this.date(), voucher: this.number('B01') });
    const now = (await c.transactions.moveToAccount(old, k.acc['caja']!)).value.id;
    this.renamed(old, now);
    await refused(c.transactions.restore(old), 'movement_moved', 'devolver el que se pasó');
    await c.transactions.void(now, 'Prueba');
    await this.restore(old);
    await refused(c.transactions.restore(now), 'movement_moved', 'devolver el que lo sustituyó');

    // La factura es de enero y se pagó en marzo: con enero cerrado, ni el pago ni el comprobante lo mueven.
    const late = await k.buy(this.rng.int(10_000, 900_000), { who: await this.supplier(), date: '2026-03-05', category: 'contador' });
    const { value: paper } = await c.vouchers.attach({ transactionId: late }, { number: this.number('B01'), docDate: '2026-01-25' });
    this.late.push(late);
    await c.closings.close(k.ws, { throughDate: '2026-01-31' });
    this.closed = await this.readClosed();
    await refused(c.transactions.void(late, 'Prueba'), 'period_closed', 'anular el pago');
    await refused(c.transactions.update(late, { amountMinor: 1_234 }), 'period_closed', 'cambiar su monto');
    await refused(c.vouchers.void(paper.id, { reason: 'Prueba' }), 'period_closed', 'anular su comprobante');
    await this.checkClosed('el papel tardío, con enero cerrado');
    await c.closings.reopen((await c.closings.current(k.ws))!.id, 'Prueba');
    this.closed = [];
  }

  /** Lo que decían los meses cerrados. Solo lo mueven estas, y se vuelve a leer después de cada una. */
  private closed: unknown[] = [];
  private static readonly MOVES: readonly string[] = ['cerrar', 'reabrir', 'tarjeta', 'presentar', 'quitar'];
  private async readClosed(): Promise<unknown[]> {
    const through = (await this.c.closings.current(this.k.ws))?.throughDate ?? '';
    const months = await Promise.all(MONTHS.filter((m) => monthRange(m).to <= through).map((m) => this.c.fiscal.month(this.k.ws, m)));
    return Promise.all(months.map(async ({ month, vat, withheld }) => ({
      month, applies: vat.applies, boxes: vat.sheet.boxes.map((x) => [x.box, x.amountMinor]), held: [withheld.made.vatMinor, withheld.made.isrMinor],
      f606: (await this.c.fiscal.preview(this.k.ws, '606', month)).lines.map((l) => l.columns.join('|')).sort(),
    })));
  }
  async checkClosed(where: string): Promise<void> { expect(await this.readClosed(), `${where}: lo cerrado no se mueve`).toEqual(this.closed); }

  async step(where: string): Promise<string> {
    const name = this.rng.pick(Object.keys(this.ops));
    this.k.clock.advance(1_000); // nada se anota en el mismo instante que lo anterior
    const moves = Book.MOVES.includes(name);
    if (moves) await this.checkClosed(where);
    try {
      await this.ops[name]!();
      this.done.add(name);
    } catch (e) {
      if (!isDomainError(e) || !REFUSED.includes(e.code)) throw e;
    }
    if (moves) this.closed = await this.readClosed();
    return name;
  }
}

interface Held { month: string; abroad: boolean; vat: boolean; amountMinor: Minor; rateBp: number; paper: boolean }
/** Con qué comprobante vigente puede ir al 606: el suyo o el de un cargo de la deuda que paga. El de consumo, no. */
const ON_606 = "JOIN vouchers v ON v.id = l.voucher_id AND v.voided_at IS NULL AND substr(v.number, 2, 2) IN ('01', '11', '14', '15', '17', '31', '41', '44', '45', '47')";
/** Lo retenido a otros, leído de las filas: sin comprobantes, sin formatos y sin perfil. */
async function heldRows(b: Book): Promise<Held[]> {
  const rows = await b.k.driver.all<{ date: IsoDate; key: string; amount: number; rate: number; who: Id | null; paper: 0 | 1 }>(
    `SELECT t.date, x.key, tt.amount_minor AS amount, x.rate_bp AS rate,
       EXISTS (SELECT 1 FROM voucher_links l ${ON_606} WHERE l.transaction_id = t.id)
       OR EXISTS (SELECT 1 FROM debt_entries p JOIN debt_entries e ON e.debt_id = p.debt_id AND e.kind = 'charge' AND e.voided_at IS NULL JOIN voucher_links l ON l.debt_entry_id = e.id ${ON_606}
         WHERE p.transaction_id = t.id AND p.voided_at IS NULL) AS paper,
       COALESCE((SELECT d.contact_option_id FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.transaction_id = t.id),
       (SELECT v.value_option_id FROM transaction_field_values v JOIN fields f ON f.id = v.field_id AND f.role = 'contact' WHERE v.transaction_id = t.id)) AS who
     FROM transactions t JOIN transaction_taxes tt ON tt.transaction_id = t.id JOIN taxes x ON x.id = tt.tax_id WHERE t.workspace_id = ? AND t.status = 'active' AND t.direction = 'out' AND x.kind = 'withholding'`, [b.k.ws]);
  return rows.map((r) => ({ month: r.date.slice(0, 7), abroad: r.who !== null && b.abroad.has(r.who), vat: r.key.startsWith('ret_itbis'), amountMinor: Number(r.amount), rateBp: Number(r.rate), paper: r.paper === 1 }));
}

const boxOf = (m: FiscalMonth, box: string): Minor => m.vat.sheet.boxes.find((x) => x.box === box)?.amountMinor ?? 0;
const columnOf = (lines: ReadonlyArray<{ columns: string[] }>, n: number): Minor => sum(lines.map((l) => Math.round(Number(l.columns[n - 1] || 0) * 100)));

/** Lo que cada compra en partes ha declarado hasta ahora. */
type Declared = Map<string, { vatMinor: Minor; isrMinor: Minor; presumedMinor: Minor }>;
/** Las columnas del 606 que dicen qué compra es: iguales cada vez que se repite. Las demás son de cómo y cuándo se pagó. */
const PAPER = [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14, 15, 19, 20, 21, 22];

async function checkMonth(b: Book, month: string, held: readonly Held[], declared: Declared, papers: Map<string, string[]>, where: string): Promise<FiscalMonth> {
  const { c, k } = b;
  const m = await c.fiscal.month(k.ws, month);
  const [position, pack, f606, f609, documents] = [await c.taxes.position(k.ws, month), await c.fiscal.pack(k.ws, month), await c.fiscal.preview(k.ws, '606', month), await c.fiscal.preview(k.ws, '609', month), await c.fiscal.documents(k.ws, month)];
  const mine = held.filter((h) => h.month === month);
  const total = (vat: boolean, abroad?: boolean) => sum(mine.filter((h) => h.vat === vat && (abroad === undefined || h.abroad === abroad)).map((h) => h.amountMinor));
  // Al 606 solo va lo que tiene comprobante: lo retenido sin él se entrega igual y la hoja lo dice aparte.
  const filed = (vat: boolean, abroad?: boolean) => sum(mine.filter((h) => h.paper && h.vat === vat && (abroad === undefined || h.abroad === abroad)).map((h) => h.amountMinor));
  // Un pago adelantado retuvo ya, y su compra se informa después: va al IT-1 y al IR-17 de este mes, y todavía no al 606.
  const early = documents.filter((d) => d.side === 'purchase' && d.reportMonth > month);
  const cents = 12 * (mine.length + 1);

  // Lo retenido a otros es una sola cifra.
  expect({
    position: position.toRemit.vatMinor, month: m.withheld.made.vatMinor, f606: columnOf(f606.lines, 12) + sum(early.map((d) => d.vatWithheldMinor)), pack: sum(pack.purchases.map((p) => p.vatWithheldMinor)) + sum(early.map((d) => d.vatWithheldMinor)),
  }, `${where}: ITBIS retenido`).toEqual({ position: total(true), month: total(true), f606: filed(true), pack: filed(true) });
  expect(Math.abs(boxOf(m, '60') - filed(true)), `${where}: casilla 60 (${boxOf(m, '60')}) y retenido (${filed(true)})`).toBeLessThanOrEqual(cents);
  // Lo retenido sin comprobante no cabe en la hoja, y ella lo dice.
  expect(m.vat.sheet.checks.some((x) => x.code === 'withheld_no_voucher'), `${where}: retenido sin comprobante`).toBe(total(true) > filed(true));
  // La base de la sección A es la que da lo retenido, por partes o de una vez: cada casilla, a la tasa que es.
  const behind = sum(mine.filter((h) => h.vat && h.paper).map((h) => (h.amountMinor * 10_000) / h.rateBp));
  const inBoxes = sum(['39', '40', '42', '43', '44', '47'].map((x) => boxOf(m, x))) * 0.18 + sum(['45', '48'].map((x) => boxOf(m, x))) * 0.16;
  expect(Math.abs(inBoxes - behind), `${where}: base de lo retenido`).toBeLessThanOrEqual(cents);
  // Si en el mes se retuvo renta, ese mes toca el IR-17: lo haya retenido quien lo haya retenido.
  const p = m.profile;
  if (p !== null && (p.since ?? month) <= month && total(false) > 0) expect(m.obligations.map((o) => o.key), `${where}: toca el IR-17`).toContain('ir17');

  // El ISR también.
  const ir17 = pack.ir17?.lines ?? [];
  const sheet = fiscalPackToSheets(pack).find((s) => s.columns.some((x) => x.key === 'expenseType'));
  const inSheet = sheet === undefined ? 0 : sum(sheet.rows.map((r) => Number(r[sheet.columns.findIndex((x) => x.key === 'isrWithheld')] ?? 0)));
  const isrEarly = sum(early.filter((d) => d.number?.startsWith('B17') !== true).map((d) => d.isrWithheldMinor)); // el del exterior va al 609
  expect({ position: position.toRemit.isrMinor, month: m.withheld.made.isrMinor, ir17: sum(ir17.map((l) => l.withheldMinor)), f606: columnOf(f606.lines, 18) + isrEarly, pack: inSheet + isrEarly, f609: columnOf(f609.lines, 13) }, `${where}: ISR retenido`).toEqual({
    position: total(false), month: total(false), ir17: total(false), f606: filed(false, false), pack: filed(false, false), f609: filed(false, true),
  });

  for (const l of f606.lines) {
    const paper = PAPER.map((n) => l.columns[n - 1]!);
    const key = `${paper[0]!}|${paper[3]!}`;
    expect(paper, `${where}: ${key} se informa entero`).toEqual(papers.get(key) ?? paper);
    papers.set(key, paper);
    const known = (await b.cut()).has(paper[3]!) ? undefined : b.known.get(paper[3]!);
    if (known !== undefined) expect([columnOf([l], 10), columnOf([l], 11)], `${where}: ${key} es esa compra`).toEqual(known);
  }
  for (const [lines, number, vat, isr, presumed] of [[f606.lines, 4, 12, 18, 0], [f609.lines, 8, 0, 13, 12]] as const) {
    for (const l of lines) {
      const d = declared.get(l.columns[number - 1]!);
      if (d === undefined) continue;
      if (vat > 0) d.vatMinor += columnOf([l], vat);
      d.isrMinor += columnOf([l], isr);
      if (presumed > 0) d.presumedMinor += columnOf([l], presumed);
    }
  }

  // El principio es uno, y lo que tocaría al contestar el perfil es lo que dice el mes: cada uno con el suyo.
  if (m.profile !== null) {
    expect({ since: m.profile.since, openingCreditMinor: m.profile.openingCreditMinor }, `${where}: el principio`).toEqual(b.start);
    const told = (await c.fiscal.outlook(k.ws, {}, month)).obligations.map(keyOf);
    const marked = new Set(m.obligations.filter((o) => o.filing !== null).map(keyOf));
    expect(m.obligations.filter((o) => o.filing === null).map(keyOf).sort(), `${where}: lo que tocaría`).toEqual(told.filter((x) => !marked.has(x)).sort());
  }

  // El puente explica la diferencia entera.
  expect(m.vat.byDateMinor, where).toBe(position.payableMinor);
  expect(m.vat.byDateMinor + sum(m.vat.bridge.map((s) => s.effectMinor)), where).toBe(m.vat.bySheetMinor);
  expect(m.vat.bridge.filter((s) => s.reason === 'other'), `${where}: puente`).toEqual([]);

  // Lo que está marcado se ve, toque o no toque hoy. De cada cosa manda la última marca, que viene primero.
  const live = (await c.fiscal.filings(k.ws, { period: month })).filter((f, i, all) => all.findIndex((x) => x.obligation === f.obligation) === i && f.status !== 'not_applicable' && (DELIVERABLES as readonly string[]).includes(f.obligation));
  if (m.profile !== null) expect(m.obligations.map((o) => o.key), `${where}: marcado`).toEqual(expect.arrayContaining(live.map((f) => f.obligation)));
  return m;
}

/** El saldo a favor que llega a un mes es el que sale del anterior. */
async function checkCredit(b: Book, months: readonly FiscalMonth[], where: string): Promise<void> {
  for (const [i, m] of months.entries()) {
    const before = months[i - 1];
    if (before === undefined || m.vat.carried.from === 'unknown') continue;
    const since = m.profile?.since;
    // Antes de empezar a declarar no hay saldo, y en el mes en que se empieza manda el que se puso.
    if (since !== undefined && since >= m.month && m.vat.carried.from !== 'filed') continue;
    const filed = (await b.c.fiscal.filings(b.k.ws, { obligation: 'it1', period: before.month }))[0];
    const declared = filed === undefined || filed.status === 'not_applicable' ? undefined : filed.figures?.['newCreditMinor'];
    const text = `${where}, ${m.month}: saldo que llega (${JSON.stringify(m.vat.carried)})`;
    if (declared !== undefined) expect(m.vat.carried, text).toMatchObject({ amountMinor: declared, from: 'filed', confirmed: true });
    else if (filesIt1(before.profile)) expect(m.vat.carried.amountMinor, text).toBe(before.vat.newCreditMinor);
    else expect(m.vat.carried, text).toMatchObject({ amountMinor: 0, confirmed: false });
  }
}

/** Lo que falta según el mes es lo que dicen los plazos, los avisos, el cierre y la cartera. */
async function checkPending(b: Book, months: readonly FiscalMonth[], where: string): Promise<void> {
  const { c, k } = b;
  const today = k.clock.today();
  const now = today.slice(0, 7);
  const seen = new Map(months.map((m) => [m.month, pendingOf(m)]));
  const pending = async (month: string) => {
    if (!seen.has(month)) seen.set(month, pendingOf(await c.fiscal.month(k.ws, month)));
    return seen.get(month)!;
  };
  const notices = (items: ReadonlyArray<{ kind: string; facts: Record<string, unknown> }>) => items.filter((i) => i.kind === 'filing_due').map((i) => `${String(i.facts['obligation'])}|${String(i.facts['period'])}`).sort();

  for (const m of months) {
    const text = `${where}, ${m.month}`;
    expect(notices((await c.attention.closing(k.ws, { from: null, to: m.to })).items), `${text}: cierre`).toEqual(pendingOf(m).map(keyOf).sort());
    const [row] = await c.clients.portfolio(m.month);
    let first: MonthObligation | undefined;
    for (let i = 0; first === undefined && i < 13; i += 1) first = (await pending(shiftMonth(m.month, i)))[0];
    expect(row!.next === null ? null : keyOf(row!.next), `${text}: cartera`).toBe(first === undefined ? null : keyOf(first));
    if (pendingOf(m).length > 0) expect(row!.step, text).not.toBe('filed');
  }

  const before = shiftMonth(now, -1);
  const ahead: MonthObligation[] = [];
  for (let i = 0; i < 13 && !ahead.some((o) => o.note !== 'profile_unknown'); i += 1) ahead.push(...(await pending(shiftMonth(before, i))).filter((o) => o.dueDate >= today));
  const next = ahead.find((o) => o.note !== 'profile_unknown') ?? ahead[0];
  const due = await c.fiscal.nextDue(k.ws);
  expect(due === null ? null : keyOf(due), `${where}: lo próximo`).toBe(next === undefined ? null : keyOf(next));
  expect(await c.fiscal.monthToFile(k.ws), `${where}: mes que se presenta`).toBe((await pending(before)).length > 0 ? before : now);
  const soon = [...(await pending(before)), ...(await pending(now))].filter((o) => o.nominalDate <= addDays(today, 7));
  expect(notices(await c.attention.list(k.ws)), `${where}: avisos`).toEqual(soon.map(keyOf).sort());
}

async function check(b: Book, where: string): Promise<FiscalMonth[]> {
  const held = await heldRows(b);
  const declared: Declared = new Map(b.parts.map((p) => [p.voucher, { vatMinor: 0, isrMinor: 0, presumedMinor: 0 }]));
  const papers = new Map<string, string[]>();
  const months: FiscalMonth[] = [];
  await b.checkClosed(where);
  // Los pagos pueden caer hasta en diciembre; lo que se compara entre pantallas, solo hasta agosto.
  for (let month = MONTHS[0] as string; month <= '2026-12'; month = shiftMonth(month, 1)) {
    const m = await checkMonth(b, month, held, declared, papers, `${where}, ${month}`);
    if (month <= MONTHS.at(-1)!) months.push(m);
  }
  // Lo que declaró cada mes de una compra pagada en partes es la compra, ni más ni menos.
  for (const p of b.parts) {
    // Con el cargo o su comprobante anulados ya no hay compra que declarar: lo que retuvieron sus pagos se entrega sin él.
    if (await b.k.driver.get("SELECT 1 FROM debt_entries WHERE debt_id = ? AND kind = 'charge' AND voided_at IS NOT NULL", [p.debtId])) continue;
    if ((await b.k.driver.get('SELECT 1 FROM vouchers WHERE workspace_id = ? AND number = ? AND voided_at IS NULL', [b.k.ws, p.voucher])) === undefined) continue;
    const paid = await b.k.driver.get<{ vat: number; isr: number; base: number }>(
      `SELECT COALESCE(SUM(CASE WHEN x.key LIKE 'ret_itbis%' THEN tt.amount_minor END), 0) AS vat, COALESCE(SUM(CASE WHEN x.key LIKE 'ret_isr%' THEN tt.amount_minor END), 0) AS isr,
         COALESCE(SUM(CASE WHEN x.key LIKE 'ret_isr%' THEN tt.base_minor END), 0) AS base
       FROM debt_entries e JOIN transactions t ON t.id = e.transaction_id AND t.status = 'active' JOIN transaction_taxes tt ON tt.transaction_id = t.id JOIN taxes x ON x.id = tt.tax_id WHERE e.debt_id = ? AND e.voided_at IS NULL`, [p.debtId]);
    expect(declared.get(p.voucher), `${where}: ${p.voucher} por partes`).toEqual({ vatMinor: Number(paid!.vat), isrMinor: Number(paid!.isr), presumedMinor: p.abroad ? Number(paid!.base) : 0 });
  }
  await checkJoined(b, where);
  await checkFamilies(b, where);
  await checkCredit(b, [await b.c.fiscal.month(b.k.ws, BEFORE), ...months], where);
  await checkPending(b, months, where);
  return months;
}

/** Un papel unido dice lo de sus mitades vivas, ni más ni menos, y la que se fue se llevó lo suyo. */
async function checkJoined(b: Book, where: string): Promise<void> {
  const rows = await b.k.driver.all<{ id: Id }>("SELECT id FROM transactions WHERE workspace_id = ? AND status = 'active'", [b.k.ws]);
  const active = new Set(rows.map((r) => r.id));
  for (const { paper, halves } of b.joined) {
    const v = await b.c.vouchers.get(paper);
    // Anulado entero con su motivo, ya no dice nada de sus mitades.
    if (v.voidedAt !== null) continue;
    expect(ownOf(v), `${where}: el papel unido ${v.number}`).toEqual(addUp(halves.filter((h) => active.has(h.tx)).map((h) => h.own)));
  }
  for (const h of b.alone) {
    const v = active.has(h.tx) ? await b.voucherOf(h.tx) : undefined;
    if (v !== undefined) expect(ownOf(v), `${where}: la mitad que se fue (${v.number})`).toEqual(h.own);
  }
}

/** El que pasó a otra cuenta y el que lo sustituye no cuentan a la vez. */
async function checkFamilies(b: Book, where: string): Promise<void> {
  const rows = await b.k.driver.all<{ id: Id }>("SELECT id FROM transactions WHERE workspace_id = ? AND status = 'active'", [b.k.ws]);
  const active = new Set(rows.map((r) => r.id));
  for (const family of b.families) expect([...family].filter((id) => active.has(id)).length, `${where}: el mismo, dos veces`).toBeLessThanOrEqual(1);
}

/** Los libros y Impuestos cuentan lo mismo, mes a mes y en el año. */
async function checkBooks(b: Book, where: string): Promise<void> {
  const { c, k } = b;
  const { accounts } = await c.books.catalog(k.ws);
  for (const month of MONTHS) {
    const position = await c.taxes.position(k.ws, month);
    const { rows } = await c.books.trialBalance(k.ws, { ...monthRange(month), exact: true });
    const moved = (key: string): Minor => {
      const r = rows.find((x) => x.accountId === accounts.find((a) => a.systemKey === key)!.id);
      return r === undefined ? 0 : r.debitMinor - r.creditMinor;
    };
    expect([0 - moved('vat_payable'), moved('vat_advance'), 0 - moved('withholding_payable')], `${where}, ${month}: libros`).toEqual([position.chargedMinor, position.advancedMinor, position.toRemit.vatMinor + position.toRemit.isrMinor]);
  }
  // El ITBIS al costo sale una sola vez, aunque el papel respalde cosas de dos meses.
  const cost = (await k.driver.get<{ n: number }>(
    `SELECT COALESCE(SUM(CASE WHEN v.number LIKE 'B04%' THEN -1 ELSE 1 END * v.vat_to_cost_minor), 0) AS n FROM vouchers v WHERE v.workspace_id = ? AND v.side = 'received' AND v.voided_at IS NULL
     AND EXISTS (SELECT 1 FROM voucher_links l LEFT JOIN transactions t ON t.id = l.transaction_id LEFT JOIN debt_entries e ON e.id = l.debt_entry_id WHERE l.voucher_id = v.id AND (t.status = 'active' OR (e.id IS NOT NULL AND e.voided_at IS NULL)))`, [k.ws]))!;
  let excluded = 0;
  for (let month = MONTHS[0] as string; month <= '2026-12'; month = shiftMonth(month, 1)) excluded += sum((await c.taxes.position(k.ws, month)).excluded.filter((x) => x.reason === 'to_cost').map((x) => x.amountMinor));
  expect(excluded, `${where}: ITBIS al costo`).toBe(Number(cost.n));
}

/** Recién marcado todo no hay nada pendiente ni cambiado, y quitar una marca y deshacerlo deja lo mismo. */
async function checkMarks(b: Book, where: string): Promise<void> {
  const { c, k } = b;
  const today = k.clock.today().slice(0, 7);
  for (const month of MONTHS) {
    if (month > today) continue;
    for (const o of (await c.fiscal.month(k.ws, month)).obligations) {
      if (o.period.slice(0, 7) > today) continue;
      k.clock.advance(1_000);
      await c.fiscal.file(k.ws, { obligation: o.key, period: o.period });
    }
  }
  const read = async () => Promise.all(MONTHS.filter((m) => m <= today).map((m) => c.fiscal.month(k.ws, m)));
  const months = await read();
  for (const m of months) expect(m.obligations.filter((o) => o.period <= today && o.state !== 'filed').map((o) => [o.key, o.state]), `${where}, ${m.month}: recién marcado`).toEqual([]);
  await checkPending(b, months, `${where}, todo marcado`);
  for (const f of (await c.fiscal.filings(k.ws)).filter(() => b.rng.chance(0.1)).slice(0, 3)) {
    await c.fiscal.unfile(f.id, 'Prueba');
    await c.fiscal.restoreFiling(f.id);
    // Queda anotado que se quitó y se devolvió; las cifras y el estado, no se mueven.
    const strip = (list: readonly FiscalMonth[]) => JSON.parse(JSON.stringify(list, (key, v: unknown) => (key === 'filing' ? undefined : v))) as unknown;
    expect(strip(await read()), `${where}: quitar y deshacer`).toEqual(strip(months));
  }
  // De cada mes manda la última marca: decir que no tocaba deja sin efecto el saldo declarado antes.
  const again = b.rng.pick(MONTHS.slice(0, 5));
  for (const input of [{ newCreditMinor: b.rng.int(1, 90_000) }, { status: 'not_applicable' as const }]) {
    k.clock.advance(1_000);
    await c.fiscal.file(k.ws, { obligation: 'it1', period: again, ...input });
  }
  await checkCredit(b, [await c.fiscal.month(k.ws, again), await c.fiscal.month(k.ws, shiftMonth(again, 1))], `${where}, ${again} vuelto a marcar`);
  // Con todo marcado cambia lo que toca: se anula lo de fuera y se pasa al RST. Lo marcado sigue a la vista.
  const marked = (await read()).map((m) => m.obligations.filter((o) => o.filing !== null && o.filing.status !== 'not_applicable').map(keyOf));
  for (const id of b.foreignCash) {
    k.clock.advance(1_000);
    try {
      await c.transactions.void(id, 'Prueba');
    } catch (e) {
      if (!isDomainError(e) || !REFUSED.includes(e.code)) throw e;
    }
  }
  k.clock.advance(1_000);
  await c.fiscal.saveProfile(k.ws, { regime: 'rst_income', paysAbroad: false });
  for (const [i, m] of (await read()).entries()) expect(m.obligations.map(keyOf), `${where}, ${m.month}: lo marcado no desaparece`).toEqual(expect.arrayContaining(marked[i]!));
}

/** Una copia da las mismas cifras. */
async function checkBackup(b: Book, where: string): Promise<void> {
  const { c, k } = b;
  const read = async () => ({ months: await Promise.all(MONTHS.map((m) => c.fiscal.month(k.ws, m))), position: await Promise.all(MONTHS.map((m) => c.taxes.position(k.ws, m))), next: await c.fiscal.nextDue(k.ws), history: await c.fiscal.profileHistory(k.ws) });
  const before = await read();
  await c.backup.restoreAll((await c.backup.export({ scope: 'all' })).blob, { confirm: true });
  expect(await read(), `${where}: la copia`).toEqual(before);
  expect((await c.integrity.verify(k.ws)).problems, `${where}: integridad`).toEqual([]);
}

describe('en cualquier libro, cada cifra es la misma en todas partes', () => {
  it.each(SEEDS)('semilla %i', async (seed) => {
    const rng = prng(seed * 7919);
    const k = await fiscalKit({ seed, today: START, profile: { person: 'company', ...(rng.chance(0.3) ? { since: '2026-01', openingCreditMinor: rng.int(0, 50_000) } : {}) } });
    const b = new Book(k, rng);
    const [first] = await k.cuadra.fiscal.profileHistory(k.ws);
    b.start = { ...(first?.since === undefined ? {} : { since: first.since }), ...(first?.openingCreditMinor === undefined ? {} : { openingCreditMinor: first.openingCreditMinor }) };
    await b.base();
    const steps: string[] = [];
    for (let i = 1; i <= STEPS; i += 1) {
      steps.push(await b.step(`semilla ${seed}, paso ${i} (${steps.join(' ')})`));
      if (i === STEPS / 2) await check(b, `semilla ${seed}, paso ${i}`);
    }
    const where = `semilla ${seed}, al final (${steps.join(' ')})`;
    await check(b, where);
    await checkBooks(b, where);
    await checkMarks(b, where);
    await checkBackup(b, where);
    await k.driver.close();
  }, 60_000);
});
