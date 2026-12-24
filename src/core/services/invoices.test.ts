import { beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { isDomainError } from '../errors';
import { computeLine, type InvoiceLineInput } from '../invoice-math';
import { paperOf } from '../invoice-paper';
import { insertSql, recordValues } from '../sql/rows';
import type { Id, Tax } from '../types';
import type { InvoiceContent, InvoiceDetail, InvoiceFilter, InvoicePaymentInput } from './invoices';
import { prng } from './ledger.fixture';
import { seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';

let t: TestCuadra;
let ws: Id;
let caja: Id;
let cat: SeededField;
let who: SeededField;
let tax: Record<string, Tax>;
const I = () => t.cuadra.invoices;

const failure = async (p: Promise<unknown>): Promise<{ code: string; [k: string]: unknown } | null> => {
  try {
    await p;
  } catch (e) {
    if (isDomainError(e)) return { code: e.code, ...e.details };
    throw e;
  }
  return null;
};
const codeOf = async (p: Promise<unknown>) => {
  const f = await failure(p);
  return f === null ? null : (f['reason'] ?? f.code);
};
const ana = () => who.options['Ana']!;
const item = (unitPriceMinor: number, more: Partial<InvoiceLineInput> = {}): InvoiceLineInput => ({ description: 'Asesoría', unitPriceMinor, ...more });
const vat = (unitPriceMinor: number, more: Partial<InvoiceLineInput> = {}) => item(unitPriceMinor, { taxId: tax['itbis_18']!.id, ...more });
const draft = async (content: InvoiceContent = {}, kind: 'invoice' | 'quote' = 'invoice') => (await I().create({ workspaceId: ws, kind, contactId: ana(), lines: [vat(10_000)], ...content })).value;
const issued = async (content: InvoiceContent = {}, paid?: InvoicePaymentInput): Promise<InvoiceDetail> => (await I().issue((await draft(content)).id, paid === undefined ? {} : { paid })).value;
const setContact = (id: Id, columns: Record<string, unknown>) =>
  t.driver.run(insertSql('contacts'), recordValues('contacts', {
    option_id: id, workspace_id: ws, kind: 'customer', legal_name: '', tax_id_kind: null, tax_id: null, phone: '', email: '', address: '', notes: '', credit_days: null, credit_limit_minor: null,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', ...columns,
  }));
const audits = async (id: Id) => (await t.cuadra.audit.forEntity('invoice', id)).map((a) => a.message).reverse();

beforeEach(async () => {
  t = await createTestCuadra(); // 2026-06-15
  ws = await seedWorkspace(t);
  caja = await seedAccount(t, ws);
  cat = await seedField(t, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Ventas', 'Servicios'] });
  who = await seedField(t, ws, { key: 'contacto', type: 'list', role: 'contact', options: ['Ana', 'Luis'] });
  await t.cuadra.taxes.enable(ws);
  tax = Object.fromEntries((await t.cuadra.taxes.list(ws, { includeInactive: true })).map((x) => [x.key, x]));
});

describe('borrador', () => {
  it('se escribe, se cambia y se tira; tirado no sale en ningún sitio', async () => {
    const d = await draft({ lines: [vat(10_000, { quantityMilli: 1500, discountBp: 1000 }), item(500)], notes: ' gracias ' });
    expect(d).toMatchObject({ status: 'draft', state: 'draft', number: null, issueDate: '2026-06-15', dueDate: null, notes: 'gracias', contact: { id: ana(), name: 'Ana' }, pendingMinor: 0 });
    expect(d).toMatchObject({ subtotalMinor: 15_500, discountMinor: 1_500, taxMinor: 2_430, totalMinor: 16_430 });
    const e = (await I().update(d.id, { lines: [item(700)] })).value;
    expect(e).toMatchObject({ totalMinor: 700, contactId: ana() });
    expect((await I().update(d.id, { notes: 'gracias' })).auditActionId).toBeNull();
    expect((await I().list(ws)).count).toBe(1);
    expect(await codeOf(I().update(d.id, { contactId: null, lines: [] }))).toBe('content');
    await I().discard(d.id);
    expect((await I().list(ws)).count).toBe(0);
    expect(await codeOf(I().get(d.id))).toBe('not_found');
    expect(await codeOf(I().issue(d.id))).toBe('not_found');
    expect(await audits(d.id)).toEqual(['audit.invoice.create', 'audit.invoice.edit', 'audit.invoice.discard']);
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('el vencimiento sale de los días de crédito y sigue a la fecha', async () => {
    await setContact(ana(), { credit_days: 30 });
    await setContact(who.options['Luis']!, { credit_days: 15 });
    const d = await draft();
    expect(d.dueDate).toBe('2026-07-15');
    expect((await I().update(d.id, { issueDate: '2026-06-20' })).value.dueDate).toBe('2026-07-20');
    expect((await I().update(d.id, { contactId: who.options['Luis']! })).value.dueDate).toBe('2026-07-05');
    // Puesto a mano: diez días. Mover la fecha conserva los diez.
    expect((await I().update(d.id, { dueDate: '2026-06-30' })).value.dueDate).toBe('2026-06-30');
    expect((await I().update(d.id, { issueDate: '2026-06-25' })).value.dueDate).toBe('2026-07-05');
    expect((await I().update(d.id, { dueDate: null })).value.dueDate).toBeNull();
    expect((await I().update(d.id, { issueDate: '2026-06-10' })).value.dueDate).toBeNull();
    expect(await codeOf(I().update(d.id, { dueDate: '2026-06-01' }))).toBe('before_issue');
  });

  it('dice por qué no', async () => {
    expect(await codeOf(I().create({ workspaceId: ws }))).toBe('content');
    expect(await codeOf(draft({ lines: [item(100, { description: ' ' })] }))).toBe('description_required');
    expect(await codeOf(draft({ lines: [item(100, { taxId: tax['ret_isr_10']!.id })] }))).toBe('on_payment');
    expect(await codeOf(draft({ lines: [item(100, { taxId: 'x' })] }))).toBe('not_found');
    expect(await codeOf(draft({ contactId: cat.options['Ventas']! }))).toBe('not_found');
    expect(await codeOf(draft({ categoryOptionId: ana() }))).toBe('not_found');
    expect(await codeOf(draft({ fiscalNumber: 'B01-1' }, 'quote'))).toBe('kind');
    expect(await codeOf(draft({ fiscalNumber: 'B0400000001' }))).toBe('kind');
    expect(await codeOf(draft({ fiscalNumber: 'B11-1' }))).toBe('kind'); // lo emite quien compra
    expect(await codeOf(draft({ fiscalNumber: 'hola' }))).toBe('series');
    for (const [content, reason] of [[{ contactId: null }, 'contact'], [{ lines: [] }, 'lines'], [{ lines: [item(0)] }, 'total']] as const) {
      expect(await codeOf(I().issue((await draft(content)).id))).toBe(reason);
    }
  });

  it('cambiar la fecha pone la tasa de ese día', async () => {
    const { current } = (await t.cuadra.taxes.changeRate(tax['itbis_18']!.id, { rateBp: 2000, from: '2026-07-01' })).value;
    const d = await draft();
    const e = (await I().update(d.id, { issueDate: '2026-07-01' })).value;
    expect(e.lines[0]).toMatchObject({ taxId: current.id, taxMinor: 2_000, totalMinor: 12_000 });
    expect((await I().update(d.id, { issueDate: '2026-06-30' })).value.totalMinor).toBe(11_800);
  });
});

describe('emitir', () => {
  it('da el número siguiente de su tipo, suma el cargo a la libreta del cliente y queda fija', async () => {
    const a = await issued({ categoryOptionId: cat.options['Ventas']! });
    const b = await issued({ lines: [item(5_000)] });
    const q = (await I().issue((await draft({}, 'quote')).id)).value;
    const c = await issued({ contactId: who.options['Luis']! });
    expect([a.number, b.number, q.number, c.number]).toEqual([1, 2, 1, 3]);
    expect(a).toMatchObject({ status: 'issued', state: 'open', paidMinor: 0, pendingMinor: 11_800 });
    // Una libreta por contacto, con las dos dentro. La cotización no debe nada.
    expect([a.debtId === b.debtId, a.debtId === c.debtId, q.debtId]).toEqual([true, false, null]);
    expect(await t.cuadra.debts.totals(ws, { contactId: ana() })).toMatchObject({ owedMinor: 16_800 });
    expect((await t.cuadra.debts.get(a.debtId!)).name).toBe('Ana');
    expect(await codeOf(I().update(a.id, { notes: 'x' }))).toBe('invoice_issued');
    expect(await codeOf(I().discard(a.id))).toBe('invoice_issued');
    expect(await codeOf(I().issue(a.id))).toBe('invoice_issued');
    expect(await failure(t.cuadra.debts.voidEntry(a.debtEntryId!))).toMatchObject({ code: 'invoice_issued', reason: 'debt_line', invoiceId: a.id, number: 1 });
    expect((await t.cuadra.debts.get(a.debtId!)).entries.map((e) => e.invoice)).toEqual([{ id: a.id, kind: 'invoice', number: 1 }, { id: b.id, kind: 'invoice', number: 2 }]);
    expect(await codeOf(t.cuadra.debts.update(a.debtId!, { contactId: who.options['Luis']! }))).toBe('debt_contact');
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('usa la libreta que ya tenía por fiado, y lo que había a favor paga la factura', async () => {
    const debt = (await t.cuadra.debts.chargeContact({ workspaceId: ws, side: 'owed', contactId: ana(), amountMinor: 1_000, date: '2026-06-01' })).value.debt;
    await t.cuadra.debts.addPayment(debt.id, { accountId: caja, amountMinor: 5_000 });
    const a = await issued();
    expect(a).toMatchObject({ debtId: debt.id, state: 'partial', paidMinor: 4_000, pendingMinor: 7_800 });
    expect(a.payments).toMatchObject([{ amountMinor: 4_000, entryMinor: 5_000, explicit: false }]);
  });

  it('quien viene de un talonario sigue su cuenta, y después ya no hay saltos', async () => {
    await t.cuadra.settings.setWs(ws, 'invoices.start', { invoice: 43 });
    expect((await I().defaults(ws)).nextNumber).toBe(43);
    expect((await issued()).number).toBe(43);
    await t.cuadra.settings.setWs(ws, 'invoices.start', { invoice: 900 });
    expect((await issued()).number).toBe(44);
    expect((await I().defaults(ws, { kind: 'quote' })).nextNumber).toBe(1);
  });

  it('de contado: el cobro entra en el mismo paso, con su categoría y una sola acción', async () => {
    const d = await draft({ categoryOptionId: cat.options['Ventas']! });
    const m = await I().issue(d.id, { paid: { accountId: caja } });
    expect(m.value).toMatchObject({ state: 'paid', paidMinor: 11_800, pendingMinor: 0 });
    const cobro = await t.cuadra.transactions.get(m.value.payments[0]!.transactionId!);
    expect(cobro).toMatchObject({ kind: 'income', amountMinor: 11_800, date: '2026-06-15', description: 'Ana', taxes: [] });
    expect(cobro.values).toEqual({ [who.id]: { type: 'list', optionId: ana() }, [cat.id]: { type: 'list', optionId: cat.options['Ventas'] } });
    expect(await audits(d.id)).toEqual(['audit.invoice.create', 'audit.invoice.issue']);
    // El ITBIS cuenta una vez, por la factura.
    expect(await t.cuadra.taxes.position(ws, '2026-06')).toMatchObject({ chargedMinor: 1_800, salesBaseMinor: 10_000 });
  });

  it('el comprobante pegado queda en `vouchers`, y no se repite', async () => {
    const m = await I().issue((await draft({ fiscalNumber: 'b01-7' })).id);
    expect(m.value.fiscalNumber).toBe('B0100000007');
    expect(m.warnings).toEqual([{ code: 'contact_needs_tax_id', contactId: ana() }]);
    const [v] = await t.cuadra.vouchers.list(ws, { target: { invoiceId: m.value.id } });
    expect(v).toMatchObject({ side: 'issued', number: 'B0100000007', docDate: '2026-06-15', reportMonth: '2026-06', source: 'invoice', contactId: ana() });
    expect(await failure(I().issue((await draft({ fiscalNumber: 'B0100000007' })).id))).toMatchObject({ code: 'fiscal_number_used', invoiceId: m.value.id });
    await I().void(m.value.id, { reason: 'Error', code: 4 });
    expect((await t.cuadra.vouchers.list(ws, { target: { invoiceId: m.value.id }, includeVoided: true }))[0]).toMatchObject({ voidCode: 4, voidReason: 'Error' });
  });

  it('avisa si pasa del límite de crédito y no lo impide', async () => {
    await setContact(ana(), { credit_limit_minor: 20_000 });
    expect((await I().issue((await draft()).id)).warnings).toEqual([]);
    expect((await I().issue((await draft()).id)).warnings).toEqual([{ code: 'credit_limit_exceeded', contactId: ana(), limitMinor: 20_000, balanceMinor: 23_600 }]);
  });

  it('no se emite en un periodo cerrado, y una cotización sí', async () => {
    const d = await draft({ issueDate: '2026-05-20' });
    const q = await draft({ issueDate: '2026-05-20' }, 'quote');
    await t.cuadra.closings.close(ws, { throughDate: '2026-05-31' });
    expect(await codeOf(I().issue(d.id))).toBe('period_closed');
    expect((await I().issue(q.id)).value.number).toBe(1);
    expect((await I().issue(d.id, { patch: { issueDate: '2026-06-01' } })).value.number).toBe(1);
  });
});

describe('cobrar', () => {
  it('en partes, desde la factura o desde la deuda: da lo mismo', async () => {
    const a = await issued({ issueDate: '2026-06-01' });
    const b = await issued({ issueDate: '2026-06-05' });
    expect((await I().collect(b.id, { accountId: caja, amountMinor: 1_800 })).value).toMatchObject({ state: 'partial', paidMinor: 1_800, pendingMinor: 10_000 });
    // Desde la deuda, sin decir a cuál: a la más vieja.
    await t.cuadra.debts.addPayment(a.debtId!, { accountId: caja, amountMinor: 12_000 });
    expect(await I().get(a.id)).toMatchObject({ state: 'paid', pendingMinor: 0 });
    expect(await I().get(b.id)).toMatchObject({ state: 'partial', pendingMinor: 9_800 });
    expect((await I().collect(b.id, { accountId: caja })).value).toMatchObject({ state: 'paid' });
    expect(await codeOf(I().collect(b.id, { accountId: caja }))).toBe('nothing_pending');
    expect(await audits(b.id)).toEqual(['audit.invoice.create', 'audit.invoice.issue', 'audit.invoice.collect', 'audit.invoice.collect']);
  });

  it('el evento dice qué facturas quedaron cobradas: una vez, y no por una nota de crédito', async () => {
    const a = await issued({ issueDate: '2026-06-01' });
    const b = await issued({ issueDate: '2026-06-05' });
    const seen: string[][] = [];
    const off = t.cuadra.subscribe((e) => seen.push((e.facts ?? []).map((f) => (f.fact === 'invoice_paid' ? `${f.fact}:${f.number}` : f.fact))));
    await I().collect(a.id, { accountId: caja, amountMinor: 1_800 });
    await I().collect(a.id, { accountId: caja });
    await t.cuadra.debts.addPayment(a.debtId!, { accountId: caja, amountMinor: 11_800 });
    const c = await issued();
    const note = (await I().creditNote(c.id)).value;
    expect((await I().issue(note.id)).value.state).not.toBe('draft');
    expect((await I().get(c.id)).pendingMinor).toBe(0);
    const d = await issued({}, { accountId: caja });
    expect(seen).toEqual([[], [`invoice_paid:${a.number}`], [`invoice_paid:${b.number}`, 'debt_cleared'], [], [], [], [], [], [`invoice_paid:${d.number}`]]);
    off();
  });

  it('cobrar desde la factura lo último que se debía da cada hecho una sola vez', async () => {
    const a = await issued();
    const seen: string[] = [];
    const off = t.cuadra.subscribe((e) => seen.push(...(e.facts ?? []).map((f) => f.fact)));
    await I().collect(a.id, { accountId: caja });
    expect(seen).toEqual(['invoice_paid', 'debt_cleared']);
    off();
  });

  it('un fiado anotado después con fecha anterior no cambia qué factura quedó cobrada', async () => {
    const a = await issued();
    await t.cuadra.debts.addPayment(a.debtId!, { accountId: caja, amountMinor: 11_800 });
    await t.cuadra.debts.addCharge(a.debtId!, { amountMinor: 3_000, date: '2026-01-01' });
    expect((await I().get(a.id)).state).toBe('paid');
  });

  it('anular el cobro la devuelve sola a por cobrar, y restaurarlo la vuelve a cobrar', async () => {
    const a = await issued({}, { accountId: caja });
    const movement = a.payments[0]!.transactionId!;
    expect((await t.cuadra.transactions.void(movement)).warnings).toContainEqual({ code: 'invoice_unpaid', invoiceId: a.id, number: 1 });
    expect(await I().get(a.id)).toMatchObject({ state: 'open', pendingMinor: 11_800, payments: [] });
    await t.cuadra.transactions.restore(movement);
    expect((await I().get(a.id)).state).toBe('paid');
  });

  it('con un cobro que ya estaba anotado', async () => {
    const a = await issued();
    const tx = (await t.cuadra.transactions.create({ accountId: caja, kind: 'income', amountMinor: 11_800, date: '2026-06-15', description: 'Depósito' })).value;
    expect((await I().collect(a.id, { transactionId: tx.id })).value).toMatchObject({ state: 'paid', payments: [{ transactionId: tx.id }] });
  });

  it('con retenciones calculadas sobre la base y el ITBIS de la factura', async () => {
    const withhold = [tax['ret_itbis_30']!.id, tax['ret_isr_10']!.id];
    const a = await issued({ lines: [vat(10_000), item(5_000)] }); // 168.00
    const paid = (await I().collect(a.id, { accountId: caja, withhold })).value;
    expect(paid).toMatchObject({ state: 'paid', paidMinor: 16_800 });
    expect(await t.cuadra.transactions.get(paid.payments[0]!.transactionId!)).toMatchObject({ amountMinor: 14_760 });
    expect(await t.cuadra.taxes.position(ws, '2026-06')).toMatchObject({ chargedMinor: 1_800, withheldMinor: 540, isrWithheldMinor: 1_500, payableMinor: 1_260 });
    // Se sabe lo que entró: se encuentra de cuánto era.
    const b = await issued();
    const half = (await I().collect(b.id, { accountId: caja, amountMinor: 5_130, withhold })).value; // la mitad: 59.00 − 2.70 − 5.00
    expect(half).toMatchObject({ paidMinor: 5_900, pendingMinor: 5_900 });
    // Y lo que diga su certificación manda.
    const rest = (await I().collect(b.id, { accountId: caja, taxes: [{ taxId: tax['ret_isr_10']!.id, amountMinor: 501 }] })).value;
    expect(rest).toMatchObject({ state: 'paid' });
    expect(await t.cuadra.transactions.get(rest.payments.at(-1)!.transactionId!)).toMatchObject({ amountMinor: 5_399 });
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('se corrige a qué factura fue, y el reparto anterior deja de contar', async () => {
    const a = await issued({ issueDate: '2026-06-01' });
    const b = await issued({ issueDate: '2026-06-05' });
    await t.cuadra.debts.addPayment(a.debtId!, { accountId: caja, amountMinor: 11_800 });
    const { entryId } = (await I().get(a.id)).payments[0]!;
    expect(await codeOf(I().applyPayment(entryId, [{ invoiceId: b.id, amountMinor: 11_801 }]))).toBe('over_payment');
    await I().applyPayment(entryId, [{ invoiceId: b.id, amountMinor: 11_800 }]);
    expect([(await I().get(a.id)).state, (await I().get(b.id)).state]).toEqual(['open', 'paid']);
    expect(await codeOf(I().applyPayment(entryId, []))).toBe('not_found');
    expect((await t.cuadra.debts.get(a.debtId!)).balanceMinor).toBe(11_800);
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('perdonar la deuda la deja incobrable, no cobrada', async () => {
    const a = await issued();
    await t.cuadra.debts.settle(a.debtId!, 'forgiven');
    expect(await I().get(a.id)).toMatchObject({ state: 'uncollectible', pendingMinor: 11_800 });
    expect((await I().list(ws)).totals.pendingMinor).toBe(0);
    expect(await codeOf(I().collect(a.id, { accountId: caja }))).toBe('forgiven');
    expect(await codeOf(I().void(a.id, { reason: 'x' }))).toBe('forgiven');
  });
});

describe('anular y corregir', () => {
  it('deshace el cargo, pide motivo y no se vuelve a usar su número', async () => {
    const a = await issued();
    expect(await codeOf(I().void(a.id, { reason: ' ' }))).toBe('reason_required');
    expect((await I().void(a.id, { reason: 'Se repitió' })).value).toMatchObject({ status: 'voided', state: 'voided', voidReason: 'Se repitió', pendingMinor: 0 });
    expect((await t.cuadra.debts.totals(ws)).owedMinor).toBe(0);
    expect(await codeOf(I().void(a.id, { reason: 'x' }))).toBe('already_voided');
    expect((await issued()).number).toBe(2);
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('con cobros no se anula y dice cuáles; sin ellos, sí', async () => {
    const a = await issued({}, { accountId: caja });
    const transactionId = a.payments[0]!.transactionId!;
    expect(await failure(I().void(a.id, { reason: 'x' }))).toMatchObject({ code: 'invoice_has_payments', transactionIds: [transactionId], creditNoteIds: [] });
    await t.cuadra.transactions.void(transactionId);
    expect((await I().void(a.id, { reason: 'x' })).value.status).toBe('voided');
  });

  it('la que se pagó sola con lo que había a favor se anula, y lo pagado vuelve a quedar a favor', async () => {
    const debt = (await t.cuadra.debts.chargeContact({ workspaceId: ws, side: 'owed', contactId: ana(), amountMinor: 1_000 })).value.debt;
    await t.cuadra.debts.addPayment(debt.id, { accountId: caja, amountMinor: 12_800 });
    await t.cuadra.debts.addCharge(debt.id, { amountMinor: 11_800 });
    await t.cuadra.debts.settle(debt.id, 'paid');
    const a = await issued({ lines: [item(500)] });
    expect(a.debtId).not.toBe(debt.id); // la otra está cerrada
    await t.cuadra.debts.addPayment(a.debtId!, { accountId: caja, amountMinor: 700 });
    const b = await issued({ lines: [item(200)] });
    expect(b.state).toBe('paid');
    await I().void(b.id, { reason: 'x' });
    expect(await t.cuadra.debts.totals(ws)).toMatchObject({ owedMinor: 0, owedCreditMinor: 200 });
  });

  it('ni en un periodo cerrado', async () => {
    const a = await issued({ issueDate: '2026-05-20' });
    await t.cuadra.closings.close(ws, { throughDate: '2026-05-31' });
    expect(await codeOf(I().void(a.id, { reason: 'x' }))).toBe('period_closed');
  });

  it('corregir anula y abre un borrador igual, en una sola acción', async () => {
    const a = await issued({ issueDate: '2026-06-01', dueDate: '2026-06-11', fiscalNumber: 'B02-5', notes: 'Gracias' });
    const actions = async () => (await t.cuadra.audit.list(ws, { limit: 100 })).items.length;
    const before = await actions();
    const d = (await I().correct(a.id, { reason: 'Precio mal' })).value;
    expect(d).toMatchObject({ status: 'draft', contactId: ana(), issueDate: '2026-06-15', dueDate: '2026-06-25', fiscalNumber: null, notes: 'Gracias', totalMinor: 11_800 });
    expect((await I().get(a.id)).state).toBe('voided');
    expect(await actions()).toBe(before + 1);
    expect((await I().issue(d.id, { patch: { lines: [vat(9_000)], fiscalNumber: 'B0200000006' } })).value).toMatchObject({ number: 2, totalMinor: 10_620 });
  });
});

describe('recuperar un borrador tirado', () => {
  it('vuelve el mismo, con su cotización: al emitirlo queda aceptada', async () => {
    const q = (await I().issue((await draft({}, 'quote')).id)).value;
    const d = (await I().fromQuote(q.id)).value;
    await I().discard(d.id);
    expect(await codeOf(I().fromQuote(q.id).then(async (r) => I().discard(r.value.id)))).toBeNull();
    const back = (await I().restoreDraft(d.id, { contactId: ana(), issueDate: d.issueDate, dueDate: '2026-07-01', notes: 'Gracias', lines: [vat(9_000)] })).value;
    expect(back).toMatchObject({ id: d.id, status: 'draft', quoteId: q.id, quote: { id: q.id, number: 1 }, contactId: ana(), dueDate: '2026-07-01', notes: 'Gracias', totalMinor: 10_620 });
    expect((await I().list(ws, { kinds: ['invoice'] })).count).toBe(1);
    expect(await audits(d.id)).toEqual(['audit.invoice.create', 'audit.invoice.discard', 'audit.invoice.undiscard']);
    await I().issue(d.id);
    expect((await I().get(q.id)).state).toBe('accepted');
    expect((await t.cuadra.integrity.verify(ws))).toMatchObject({ ok: true, problems: [] });
    // Tirar no es anular: con 'void' la verificación daría el documento por anulado.
    expect((await t.cuadra.audit.forEntity('invoice', d.id)).map((a) => a.action).reverse()).toEqual(['create', 'discard', 'restore', 'issue']);
  });

  it('tirado y recuperado dos veces, y anulado después: cuadra en cada paso', async () => {
    const d = await draft({}, 'quote');
    for (let i = 0; i < 2; i++) {
      await I().discard(d.id);
      await I().restoreDraft(d.id, { contactId: ana(), lines: [vat(10_000)] });
    }
    await I().issue(d.id);
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
    await I().void(d.id, { reason: 'x' });
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('una nota de crédito vuelve a su factura y su cliente', async () => {
    const f = await issued({ lines: [vat(10_000)] });
    const n = (await I().creditNote(f.id)).value;
    await I().discard(n.id);
    const back = (await I().restoreDraft(n.id, { contactId: ana(), lines: [vat(4_000)], notes: 'Devolvió una' })).value;
    expect(back).toMatchObject({ id: n.id, kind: 'credit_note', relatedInvoiceId: f.id, contactId: ana(), totalMinor: 4_720 });
    expect((await I().issue(n.id)).value.status).toBe('issued');
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('lo que está a medio escribir no vale para recuperarlo, y sigue pudiéndose con lo guardado', async () => {
    const d = await draft();
    await I().discard(d.id);
    // Un precio sin concepto, o un comprobante a medias: el formulario lo permite mientras se escribe.
    expect(await codeOf(I().restoreDraft(d.id, { contactId: ana(), lines: [item(500, { description: '' })] }))).toBe('description_required');
    expect(await codeOf(I().restoreDraft(d.id, { contactId: ana(), lines: [vat(10_000)], fiscalNumber: 'B0' }))).not.toBeNull();
    expect((await I().restoreDraft(d.id, { contactId: ana(), lines: [vat(10_000)] })).value.totalMinor).toBe(11_800);
  });

  it('solo lo tirado se recupera, y con algo dentro', async () => {
    const d = await draft();
    expect(await codeOf(I().restoreDraft(d.id, { contactId: ana(), lines: [] }))).toBe('not_found');
    await I().discard(d.id);
    expect(await codeOf(I().restoreDraft(d.id, { contactId: null, lines: [] }))).toBe('content');
    expect((await I().list(ws)).count).toBe(0);
    expect(await codeOf(I().restoreDraft((await issued()).id, { lines: [] }))).toBe('not_found');
  });
});

describe('cotización, copia y nota de crédito', () => {
  it('una cotización no se factura dos veces, en el orden que sea', async () => {
    const q = (await I().issue((await draft({}, 'quote')).id)).value;
    const first = (await I().fromQuote(q.id)).value;
    // Pedirlo otra vez lleva al mismo borrador, no abre otro.
    expect((await I().fromQuote(q.id)).value.id).toBe(first.id);
    // Tirado, facturado de nuevo y «Deshacer» del primero: saldrían dos.
    await I().discard(first.id);
    const second = (await I().fromQuote(q.id)).value;
    expect(await codeOf(I().restoreDraft(first.id, { contactId: ana(), lines: [vat(10_000)] }))).toBe('quote_billed');
    await I().issue(second.id);
    expect(await codeOf(I().fromQuote(q.id))).toBe('quote_billed');
    expect(await codeOf(I().restoreDraft(first.id, { contactId: ana(), lines: [vat(10_000)] }))).toBe('quote_billed');
    // Corregirla deja un borrador que sigue siendo el de la cotización.
    const fixed = (await I().correct(second.id, { reason: 'precio' })).value;
    expect(fixed.quoteId).toBe(q.id);
    expect((await I().fromQuote(q.id)).value.id).toBe(fixed.id);
    // Anulada o tirada, la cotización vuelve a estar libre.
    await I().discard(fixed.id);
    const third = (await I().issue((await I().fromQuote(q.id)).value.id)).value;
    await I().void(third.id, { reason: 'x' });
    expect((await I().issue((await I().fromQuote(q.id)).value.id)).value.status).toBe('issued');
    expect((await t.cuadra.debts.totals(ws)).owedMinor).toBe(11_800);
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('la cotización pasa a factura y queda aceptada cuando se emite', async () => {
    const q = (await I().issue((await draft({ dueDate: '2026-06-20', categoryOptionId: cat.options['Servicios']! }, 'quote')).id)).value;
    expect(q.state).toBe('open');
    expect(await codeOf(I().fromQuote((await draft({}, 'quote')).id))).toBe('invoice_not_issued');
    const d = (await I().fromQuote(q.id)).value;
    expect(d).toMatchObject({ kind: 'invoice', status: 'draft', quoteId: q.id, categoryOptionId: cat.options['Servicios'], totalMinor: 11_800, dueDate: null, quote: { id: q.id, number: 1 } });
    expect((await I().get(q.id)).state).toBe('open');
    const f = (await I().issue(d.id)).value;
    expect(await I().get(q.id)).toMatchObject({ state: 'accepted', invoices: [{ id: f.id, number: 1 }] });
    await I().void(f.id, { reason: 'x' });
    expect((await I().get(q.id)).state).toBe('open');
    t.clock.set('2026-06-21T12:00:00.000Z');
    expect((await I().get(q.id)).state).toBe('expired');
  });

  it('duplicar: igual, con fecha de hoy y las tasas de hoy', async () => {
    const a = await issued({ issueDate: '2026-06-01', fiscalNumber: 'B02-1' });
    await t.cuadra.taxes.changeRate(tax['itbis_18']!.id, { rateBp: 2000, from: '2026-06-10' });
    expect((await I().duplicate(a.id)).value).toMatchObject({ kind: 'invoice', status: 'draft', issueDate: '2026-06-15', fiscalNumber: null, totalMinor: 12_000 });
    expect((await I().duplicate(a.id, { kind: 'quote' })).value.kind).toBe('quote');
  });

  it('la nota de crédito baja la factura y resta del ITBIS, con la tasa de la factura', async () => {
    const a = await issued({ issueDate: '2026-06-01', fiscalNumber: 'B02-1' });
    await t.cuadra.taxes.changeRate(tax['itbis_18']!.id, { rateBp: 2000, from: '2026-06-10' });
    const d = (await I().creditNote(a.id, { lines: [vat(4_000)] })).value;
    expect(d).toMatchObject({ kind: 'credit_note', status: 'draft', totalMinor: 4_720, related: { id: a.id, number: 1 }, dueDate: null });
    expect(await codeOf(I().update(d.id, { contactId: who.options['Luis']! }))).toBe('credit_note_contact');
    const n = (await I().issue(d.id, { patch: { fiscalNumber: 'B04-1' } })).value;
    expect(n).toMatchObject({ number: 1, state: 'open', paidMinor: 4_720 });
    expect(await I().get(a.id)).toMatchObject({ state: 'partial', paidMinor: 4_720, pendingMinor: 7_080, creditNotes: [{ id: n.id }], payments: [{ creditNote: { id: n.id, number: 1 }, transactionId: null }] });
    expect((await t.cuadra.vouchers.list(ws, { target: { invoiceId: n.id } }))[0]).toMatchObject({ number: 'B0400000001', modifies: 'B0200000001' });
    expect(await t.cuadra.taxes.position(ws, '2026-06')).toMatchObject({ chargedMinor: 1_800 - 720, salesBaseMinor: 6_000 });
    expect((await I().list(ws, { kinds: ['invoice', 'credit_note'] })).totals).toEqual({ billedMinor: 7_080, taxMinor: 1_080, pendingMinor: 7_080, overdueMinor: 0 });
    // No se devuelve más de lo facturado, ni se anula la factura con una nota encima.
    expect(await codeOf(I().issue((await I().creditNote(a.id)).value.id))).toBe('credit_exceeds_invoice');
    expect(await failure(I().void(a.id, { reason: 'x' }))).toMatchObject({ code: 'invoice_has_payments', creditNoteIds: [n.id], transactionIds: [] });
    await I().void(n.id, { reason: 'x' });
    expect((await I().get(a.id)).pendingMinor).toBe(11_800);
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('una nota de crédito de algo ya cobrado queda a favor del cliente, y reabre su libreta', async () => {
    const a = await issued({}, { accountId: caja });
    await t.cuadra.debts.settle(a.debtId!, 'paid');
    await I().issue((await I().creditNote(a.id)).value.id);
    expect(await t.cuadra.debts.totals(ws)).toMatchObject({ owedMinor: 0, owedCreditMinor: 11_800 });
    // La próxima factura ya sale pagada.
    expect((await issued()).state).toBe('paid');
  });
});

describe('listas, antigüedad y papel', () => {
  it('filtra por estado, fecha, cliente y texto', async () => {
    await setContact(ana(), { credit_days: 5 });
    const old = await issued({ issueDate: '2026-06-01', lines: [item(1_000, { description: 'Instalación eléctrica' })] });
    const paid = await issued({ issueDate: '2026-06-02' }, { accountId: caja });
    const luis = await issued({ contactId: who.options['Luis']!, fiscalNumber: 'B02-9' });
    const d = await draft();
    const list = async (f: Parameters<ReturnType<typeof I>['list']>[1]) => (await I().list(ws, f)).items.map((i) => i.id);
    expect(await list({})).toEqual([d.id, luis.id, paid.id, old.id]);
    expect(await list({ states: ['overdue'] })).toEqual([old.id]);
    expect(await list({ states: ['paid', 'draft'] })).toEqual([d.id, paid.id]);
    expect(await list({ contactId: who.options['Luis']! })).toEqual([luis.id]);
    expect(await list({ from: '2026-06-02', to: '2026-06-14' })).toEqual([paid.id]);
    expect(await list({ text: 'electrica' })).toEqual([old.id]);
    expect(await list({ text: 'LUIS' })).toEqual([luis.id]);
    expect(await list({ text: 'n.º 2' })).toEqual([paid.id]);
    expect(await list({ text: 'b0200000009' })).toEqual([luis.id]);
    // Entero: ni las que lo llevan escrito en una línea, ni las que empiezan por él.
    const said = await draft({ lines: [item(1_000, { description: 'Resto de la 1 y de la B0200000009' })] });
    expect(await list({ text: '1' })).toContain(said.id);
    expect(await list({ code: 'n.º 1' })).toEqual([old.id]);
    expect(await list({ code: 'b0200000009' })).toEqual([luis.id]);
    expect(await list({ code: 'Luis' })).toEqual([]);
    await I().discard(said.id);
    expect(await list({ limit: 1, offset: 1 })).toEqual([luis.id]);
    expect(await I().list(ws, { limit: 1 })).toMatchObject({ count: 4, totals: { billedMinor: 24_600, pendingMinor: 12_800, overdueMinor: 1_000 } });
    expect((await I().list(ws, { states: ['overdue'] })).items[0]).toMatchObject({ daysLate: 9, contact: { name: 'Ana' }, description: 'Instalación eléctrica', lineCount: 1 });
  });

  it('lo que espera y lo cobrado: cada cifra es la de la lista que abre, y los días salen de cuándo se dio y se cobró', async () => {
    await issued({ issueDate: '2026-04-01', dueDate: '2026-05-01', lines: [item(1_000)] });
    const half = await issued({ issueDate: '2026-06-05', dueDate: '2026-07-05', lines: [item(4_000)] });
    await I().collect(half.id, { accountId: caja, amountMinor: 1_500 });
    for (const [issueDate, date] of [['2026-01-10', '2026-01-20'], ['2026-02-01', '2026-03-03']] as const) {
      const { id } = await issued({ issueDate, contactId: who.options['Luis']!, lines: [item(700)] });
      // En dos veces: cuenta el día en que se terminó.
      await I().collect(id, { accountId: caja, amountMinor: 100, date: issueDate });
      await I().collect(id, { accountId: caja, date });
    }
    const noted = await issued({ issueDate: '2026-05-01', lines: [item(300)] });
    await I().issue((await I().creditNote(noted.id)).value.id);
    // Cobrada a medias y rebajado el resto: tampoco la cerró un cobro.
    const mixed = await issued({ issueDate: '2026-05-02', lines: [item(500)] });
    await I().collect(mixed.id, { accountId: caja, amountMinor: 200, date: '2026-05-03' });
    await I().issue((await I().creditNote(mixed.id, { lines: [item(300)] })).value.id);
    expect(await I().get(mixed.id)).toMatchObject({ state: 'paid', paidDate: null });
    // De hace más de un año: ni se cuenta ni sale.
    await issued({ issueDate: '2025-05-01', lines: [item(9_000)] }, { accountId: caja, date: '2025-05-02' });

    const o = await I().outlook(ws);
    expect(o).toMatchObject({ pendingMinor: 3_500, overdueMinor: 1_000, onTimeMinor: 2_500, paid: { since: '2025-07-01', count: 4, totalMinor: 2_200, days: [10, 30], typicalDays: 10 } });
    expect(o.waiting.map((w) => [w.days, w.overdue, w.pendingMinor])).toEqual([[75, true, 1_000], [10, false, 2_500]]);
    const list = async (filter: InvoiceFilter) => (await I().list(ws, { kinds: ['invoice'], ...filter })).totals;
    expect((await list({ states: ['overdue'] })).pendingMinor).toBe(o.overdueMinor);
    expect((await list({ states: ['open', 'partial'] })).pendingMinor).toBe(o.onTimeMinor);
    expect((await list({ states: ['paid'], from: o.paid.since })).billedMinor).toBe(o.paid.totalMinor);
    expect(await I().outlook(ws, { contactId: who.options['Luis']! })).toMatchObject({ pendingMinor: 0, waiting: [], paid: { count: 2, typicalDays: 10 } });
    // En una sola no hay costumbre.
    expect((await I().outlook(ws, { contactId: ana() })).paid.typicalDays).toBeNull();
    expect((await I().get(noted.id)).paidDate).toBeNull();
  });

  it('la antigüedad suma lo mismo que «Te deben», con los fiados dentro', async () => {
    await issued({ issueDate: '2026-01-01', dueDate: '2026-01-31', lines: [item(100)] }); // 135 días
    await issued({ issueDate: '2026-03-01', dueDate: '2026-04-01', lines: [item(200)] }); // 75
    await issued({ issueDate: '2026-04-01', dueDate: '2026-05-10', lines: [item(400)] }); // 36
    await issued({ issueDate: '2026-05-01', dueDate: '2026-06-14', lines: [item(800)] }); // 1
    await issued({ dueDate: '2026-06-15', lines: [item(1_600)] }); // vence hoy
    await t.cuadra.debts.chargeContact({ workspaceId: ws, side: 'owed', contactId: who.options['Luis']!, amountMinor: 3_200 });
    const a = await I().aging(ws);
    expect(a.totals).toEqual({ current: 4_800, d30: 800, d60: 400, d90: 200, older: 100, totalMinor: 6_300 });
    expect(a.rows).toMatchObject([{ name: 'Ana', oldestDueDate: '2026-01-31', totalMinor: 3_100 }, { name: 'Luis', totalMinor: 3_200, oldestDueDate: null }]);
    expect((await t.cuadra.debts.totals(ws)).owedMinor).toBe(6_300);
    expect((await I().aging(ws, { side: 'owe' })).totals.totalMinor).toBe(0);
  });

  it('cada factura sale en la agenda con su fecha; el fiado, con la de su deuda', async () => {
    const a = await issued({ dueDate: '2026-06-20' });
    const b = await issued({ dueDate: '2026-07-10', lines: [item(5_000)] });
    await issued({ dueDate: null, lines: [item(1)] });
    await t.cuadra.debts.addCharge(a.debtId!, { amountMinor: 300 });
    await t.cuadra.debts.update(a.debtId!, { dueDate: '2026-06-30' });
    const agenda = async () => (await t.cuadra.schedules.agenda(ws, { from: '2026-06-15', to: '2026-07-31' })).map((x) => [x.date, x.source, x.amountMinor, x.invoice?.number ?? null]);
    expect(await agenda()).toEqual([['2026-06-20', 'invoice', 11_800, 1], ['2026-06-30', 'debt', 300, null], ['2026-07-10', 'invoice', 5_000, 2]]);
    await I().collect(a.id, { accountId: caja, amountMinor: 1_800 });
    await I().collect(b.id, { accountId: caja });
    expect(await agenda()).toEqual([['2026-06-20', 'invoice', 10_000, 1], ['2026-06-30', 'debt', 300, null]]);
  });

  it('el papel que se ve al escribir es el que queda guardado', async () => {
    await t.cuadra.settings.setWs(ws, 'invoices.issuer', { legalName: 'Mi Negocio SRL', taxId: '131000001', address: '', phone: '', email: '', footer: 'Gracias' });
    const lines = [vat(10_000, { quantityMilli: 1500, discountBp: 1000 }), vat(1_180, { priceIncludesTax: true }), item(1_000, { taxId: tax['itbis_exento']!.id }), item(200)];
    const saved = await I().document((await draft({ lines, notes: 'Entrega el lunes' })).id);
    const { issuer, issueDate, dueDate } = await I().defaults(ws, { contactId: ana() });
    const taxes = new Map((await t.cuadra.taxes.list(ws, { includeInactive: true })).map((x) => [x.id, x]));
    const contact = (await t.cuadra.contacts.get(ana()))!;
    const seen = paperOf({
      id: saved.id, kind: 'invoice', number: null, state: 'draft', issueDate, dueDate, issuer, contact, currency: saved.currency, taxes, fiscalNumber: null, notes: 'Entrega el lunes',
      lines: lines.map((l) => computeLine(l, l.taxId == null ? null : taxes.get(l.taxId)!.rateBp)),
    });
    expect(seen).toEqual(saved);
  });

  it('el papel trae todo hecho: emisor, cliente, ITBIS por tasa y lo que falta', async () => {
    await setContact(ana(), { legal_name: 'Ana Ejemplo SRL', tax_id_kind: 'rnc', tax_id: '101000001', address: 'Calle 1' });
    await t.cuadra.settings.setWs(ws, 'invoices.issuer', { legalName: 'Mi Negocio SRL', taxId: '131000001', address: 'Av. 2', phone: '809', email: '', footer: 'Gracias' });
    const a = await issued({ lines: [vat(10_000), vat(5_000), item(1_000, { taxId: tax['itbis_exento']!.id }), item(200)], fiscalNumber: 'E31-5', dueDate: '2026-07-01' });
    await I().collect(a.id, { accountId: caja, amountMinor: 900 });
    const doc = await I().document(a.id);
    expect(doc).toMatchObject({
      kind: 'invoice', number: 1, state: 'partial', issuer: { legalName: 'Mi Negocio SRL', taxId: '131000001', footer: 'Gracias', electronic: false },
      customer: { name: 'Ana', legalName: 'Ana Ejemplo SRL', taxId: { kind: 'rnc', value: '101000001' } }, currency: { code: 'DOP' },
      totals: { subtotalMinor: 16_200, taxMinor: 2_700, totalMinor: 18_900 }, paidMinor: 900, pendingMinor: 18_000, payments: [{ date: '2026-06-15', amountMinor: 900 }],
      fiscal: { number: 'E310000000005', code: '31', electronic: true, modifies: null }, voided: null,
    });
    expect(doc.taxes.map((x) => [x.rateBp, x.baseMinor, x.amountMinor])).toEqual([[1800, 15_000, 2_700], [0, 1_000, 0]]);
    expect((await I().document((await issued()).id)).fiscal).toBeNull();
    // Con perfil fiscal, el nombre legal y el RNC son los que van a la DGII.
    await t.driver.run(insertSql('fiscal_profiles'), recordValues('fiscal_profiles', {
      workspace_id: ws, from_date: '2026-01-01', legal_name: 'Perfil SRL', tax_id_kind: 'rnc', tax_id: '130000001', person: 'company', regime: 'ordinary', size: null, fiscal_year_end: '12-31', billing: 'electronic', has_employees: 0, details: '{}',
      created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    }));
    expect((await I().document(a.id)).issuer).toMatchObject({ legalName: 'Perfil SRL', taxId: '130000001', address: 'Av. 2', electronic: true });
  });

  it('lo que se facturó antes se propone, primero lo de ese cliente y con su precio', async () => {
    await issued({ issueDate: '2026-06-01', lines: [vat(10_000, { description: 'Diseño de logo' }), item(300, { description: 'Impresión' })] });
    await issued({ issueDate: '2026-06-02', contactId: who.options['Luis']!, lines: [vat(20_000, { description: 'diseño de logo' })], categoryOptionId: cat.options['Servicios']! });
    expect(await I().suggestLines(ws, { text: 'logo' })).toMatchObject([{ description: 'diseño de logo', unitPriceMinor: 20_000, uses: 2, forContact: false }]);
    expect(await I().suggestLines(ws, { text: 'diseno', contactId: ana() })).toMatchObject([{ description: 'Diseño de logo', unitPriceMinor: 10_000, uses: 2, forContact: true }]);
    expect((await I().suggestLines(ws, {})).map((s) => s.description)).toEqual(['diseño de logo', 'Impresión']);
    expect(await I().defaults(ws, { contactId: who.options['Luis']! })).toMatchObject({ nextNumber: 3, categoryOptionId: cat.options['Servicios'], taxId: tax['itbis_18']!.id, owedMinor: 23_600, creditLimitMinor: null });
  });
});

it('propiedad: deuda, facturas, antigüedad y ITBIS nunca dicen cosas distintas', async () => {
  const next = prng(29);
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)]!;
  const contacts = [ana(), who.options['Luis']!];
  const day = () => `2026-06-${String(int(1, 15)).padStart(2, '0')}`;
  for (let step = 0; step < 90; step += 1) {
    const open = (await I().list(ws, { kinds: ['invoice'], states: ['open', 'partial', 'overdue', 'paid'] })).items;
    const choice = int(0, 9);
    if (choice <= 3 || open.length === 0) {
      const issueDate = day();
      await issued({ contactId: pick(contacts), issueDate, dueDate: int(0, 1) === 0 ? null : '2026-06-15', lines: Array.from({ length: int(1, 3) }, () => (int(0, 1) === 0 ? vat(int(1, 9_999), { quantityMilli: int(1, 5_000) + 500 }) : item(int(1, 9_999)))) }, int(0, 3) === 0 ? { accountId: caja } : undefined);
    } else if (choice <= 5) {
      const i = pick(open);
      const withhold = int(0, 2) === 0 && i.taxMinor > 100 ? [tax['ret_isr_10']!.id] : undefined;
      if (i.pendingMinor > 20) await I().collect(i.id, { accountId: caja, amountMinor: int(10, i.pendingMinor + 50), ...(withhold ? { withhold } : {}) });
    } else if (choice === 6) await t.cuadra.debts.addPayment(pick(open).debtId!, { accountId: caja, amountMinor: int(1, 9_000) });
    else if (choice === 7) await t.cuadra.debts.chargeContact({ workspaceId: ws, side: 'owed', contactId: pick(contacts), amountMinor: int(1, 5_000), date: day() });
    else if (choice === 8) {
      const f = await failure(I().void(pick(open).id, { reason: 'prueba' }));
      expect([undefined, 'invoice_has_payments']).toContain(f?.code);
      const [movement] = f === null ? [] : (f['transactionIds'] as Id[]);
      if (movement !== undefined) await t.cuadra.transactions.void(movement);
    } else {
      const d = (await I().creditNote(pick(open).id)).value;
      if ((await codeOf(I().issue(d.id))) !== null) await I().discard(d.id);
    }
  }
  const { items } = await I().list(ws);
  const totals = await t.cuadra.debts.totals(ws);
  expect(new Set(items.map((i) => i.state)).size).toBeGreaterThan(3);
  expect((await I().aging(ws)).totals.totalMinor).toBe(totals.owedMinor);
  for (const debt of await t.cuadra.debts.list(ws)) {
    const mine = await Promise.all(items.filter((i) => i.kind === 'invoice' && i.debtId === debt.id && i.status === 'issued').map((i) => I().get(i.id)));
    const pending = mine.reduce((s, i) => s + i.pendingMinor, 0);
    expect(pending).toBeLessThanOrEqual(Math.max(0, debt.balanceMinor));
    for (const i of mine) {
      expect(i.payments.reduce((s, p) => s + p.amountMinor, 0)).toBe(i.paidMinor);
      expect(i.paidMinor + i.pendingMinor).toBe(i.totalMinor);
      expect(items.find((x) => x.id === i.id)).toMatchObject({ state: i.state, pendingMinor: i.pendingMinor });
    }
  }
  const signed = (kind: string, sign: number) => items.filter((i) => i.kind === kind && i.status === 'issued').reduce((s, i) => s + sign * i.taxMinor, 0);
  expect((await t.cuadra.taxes.position(ws, '2026-06')).chargedMinor).toBe(signed('invoice', 1) + signed('credit_note', -1));
  const numbers = items.filter((i) => i.kind === 'invoice' && i.number !== null).map((i) => i.number!).sort((a, b) => a - b);
  expect(numbers).toEqual(numbers.map((_, n) => n + 1));
  expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
}, 30_000);
