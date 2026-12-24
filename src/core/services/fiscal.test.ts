import { beforeEach, describe, expect, it } from 'vitest';
import { fiscalKit, ncf, OWN, type FiscalKit } from '../../test/fiscalKit';
import { isDomainError } from '../errors';
import type { Id } from '../types';

let k: FiscalKit;
let supplier: Id;
let customer: Id;
const fiscal = () => k.cuadra.fiscal;
const codeOf = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
  } catch (e) {
    if (isDomainError(e)) return e.details?.reason ?? e.code;
    throw e;
  }
  return null;
};
const invoiced = async (net: number, o: { who?: Id; date?: string; fiscalNumber?: string; voucher?: string | null } = {}) => {
  const draft = (await k.cuadra.invoices.create({
    workspaceId: k.ws, contactId: o.who ?? customer, issueDate: o.date ?? '2026-06-12', categoryOptionId: k.cat['ventas']!, ...(o.fiscalNumber === undefined ? {} : { fiscalNumber: o.fiscalNumber }),
    lines: [{ description: 'Mercancía de ejemplo', unitPriceMinor: net, taxId: k.tax['itbis_18']! }],
  })).value;
  return (await k.cuadra.invoices.issue(draft.id, o.voucher === undefined ? {} : { voucher: o.voucher })).value;
};

beforeEach(async () => {
  k = await fiscalKit();
  supplier = await k.contact('Almacén Ficticio', '999000012');
  customer = await k.contact('Cliente Ficticio', '999000020');
});

describe('datos fiscales', () => {
  it('«no sé» se guarda, enseña lo más probable y nada que dependa de ello va confirmado', async () => {
    const saved = (await fiscal().saveProfile(k.ws, { regime: 'unknown', hasEmployees: 'unknown' })).value;
    expect(saved.unknown).toEqual(expect.arrayContaining(['regime', 'hasEmployees']));
    const month = await fiscal().month(k.ws, '2026-06');
    expect(month.obligations.length).toBeGreaterThan(0);
    expect(month.obligations.find((o) => o.key === 'it1')?.confirmed).toBe(false);
    // Contestar lo quita de las dudas.
    expect((await fiscal().saveProfile(k.ws, { regime: 'ordinary', hasEmployees: false })).value.unknown ?? []).toEqual([]);
  });

  it('un régimen nuevo empieza su día y no toca lo de antes', async () => {
    await fiscal().saveProfile(k.ws, { regime: 'rst_income' }, { from: '2026-07-01' });
    expect((await fiscal().profile(k.ws, '2026-06-30'))?.regime).toBe('ordinary');
    expect((await fiscal().profile(k.ws, '2026-07-01'))?.regime).toBe('rst_income');
    expect((await fiscal().profileHistory(k.ws)).map((p) => p.from)).toHaveLength(2);
    expect((await fiscal().month(k.ws, '2026-06')).vat.applies).toBe(true);
  });

  it('en un mes cerrado no se cambia', async () => {
    await k.buy(10_000, { who: supplier, voucher: ncf('B01', 1), date: '2026-05-10' });
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-05-31' });
    expect(await codeOf(fiscal().saveProfile(k.ws, { regime: 'rst_income' }, { from: '2026-05-01' }))).toBe('period_closed');
  });

  it('con meses cerrados, un cambio vale desde el primer día abierto y el RNC se corrige en su sitio', async () => {
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-05-31' });
    expect((await fiscal().saveProfile(k.ws, { paysAbroad: true })).value).toMatchObject({ from: '2026-06-01', paysAbroad: true });
    expect((await fiscal().profile(k.ws, '2026-05-31'))?.paysAbroad ?? false).toBe(false);
    expect((await fiscal().month(k.ws, '2026-05')).obligations.map((o) => o.key)).not.toContain('609');
    expect((await fiscal().month(k.ws, '2026-06')).obligations.map((o) => o.key)).toContain('609');
    // Deshacer y volver a cambiar no abre otro.
    await fiscal().saveProfile(k.ws, { paysAbroad: false });
    expect(await fiscal().profileHistory(k.ws)).toHaveLength(2);

    const other = await fiscalKit();
    await other.cuadra.closings.close(other.ws, { throughDate: '2026-05-31' });
    await other.cuadra.fiscal.saveProfile(other.ws, { legalName: 'Otro Nombre SRL' });
    expect(await other.cuadra.fiscal.profileHistory(other.ws)).toMatchObject([{ from: null, legalName: 'Otro Nombre SRL' }]);
  });

  it('sin datos fiscales el mes sale igual, sin plazos', async () => {
    const bare = await fiscalKit({ profile: null });
    const m = await bare.cuadra.fiscal.month(bare.ws, '2026-06');
    expect(m).toMatchObject({ profile: null, obligations: [], issues: [], vat: { applies: false, totalMinor: 0, bridge: [] } });
  });
});

describe('números propios', () => {
  it('la factura toma el suyo: crédito fiscal a quien tiene RNC, consumo a los demás, y la nota lleva B04', async () => {
    for (const prefix of ['B01', 'B02', 'B04']) await fiscal().addSequence(k.ws, { prefix, from: 1, to: 3, expiresOn: '2027-12-31' });
    const walkIn = await k.contact('Cliente sin RNC');
    expect((await k.cuadra.invoices.defaults(k.ws, { contactId: customer })).fiscalNumber).toBe('B0100000001');
    const first = await invoiced(100_000);
    expect(first.fiscalNumber).toBe('B0100000001');
    expect((await invoiced(100_000, { who: walkIn })).fiscalNumber).toBe('B0200000001');
    expect((await invoiced(100_000, { voucher: null })).fiscalNumber).toBeNull();
    const note = (await k.cuadra.invoices.creditNote(first.id)).value;
    expect((await k.cuadra.invoices.issue(note.id)).value.fiscalNumber).toBe('B0400000001');
    expect((await fiscal().sequences(k.ws)).map((s) => [s.prefix, s.nextNumber, s.remaining])).toEqual([['B01', 'B0100000002', 2], ['B02', 'B0200000002', 2], ['B04', 'B0400000002', 2]]);
  });

  it('un rango acabado o vencido lo dice; uno que se solapa no entra', async () => {
    await fiscal().addSequence(k.ws, { prefix: 'B01', from: 1, to: 1 });
    expect(await codeOf(fiscal().addSequence(k.ws, { prefix: 'B01', from: 1, to: 9 }))).toBe('overlap');
    await invoiced(1000);
    expect(await codeOf(invoiced(1000))).toBe('exhausted');
    await fiscal().addSequence(k.ws, { prefix: 'B01', from: 2, to: 9, expiresOn: '2026-06-01' });
    expect(await codeOf(invoiced(1000))).toBe('expired');
    expect((await fiscal().closeSequence(k.ws, 'B01', 2)).value.state).toBe('closed');
  });

  it('lo que se escribe a mano también mueve el rango, y lo que se perdió va al 608', async () => {
    await fiscal().addSequence(k.ws, { prefix: 'B01', from: 1, to: 20 });
    await invoiced(1000, { fiscalNumber: 'B0100000001' });
    await invoiced(1000, { fiscalNumber: 'B0100000005' });
    expect((await fiscal().sequences(k.ws))[0]?.next).toBe(6);
    const gap = (await fiscal().month(k.ws, '2026-06')).issues.find((i) => i.code === 'own_gap');
    expect(gap?.fix).toEqual({ do: 'void_unused', from: 'B0100000002', to: 'B0100000004' });
    expect((await fiscal().voidUnused(k.ws, { from: 'B0100000002', to: 'B0100000004', date: '2026-06-20', code: 5 })).value).toMatchObject({ count: 3, used: [] });
    expect((await fiscal().month(k.ws, '2026-06')).issues.filter((i) => i.code === 'own_gap')).toEqual([]);
    expect((await fiscal().preview(k.ws, '608', '2026-06')).count).toBe(3);
    // Repetirlo no hace nada.
    expect((await fiscal().voidUnused(k.ws, { from: 'B0100000002', to: 'B0100000004', date: '2026-06-20', code: 5 })).auditActionId).toBeNull();
  });
});

describe('el mes', () => {
  it('cada problema dice qué lo arregla y qué abrir', async () => {
    const anon = await k.contact('Suplidor sin RNC');
    const missing = await k.buy(10_000, { who: supplier });
    const loose = await k.buy(5000, { who: supplier, taxes: [] });
    const noTaxId = await k.buy(20_000, { who: anon, voucher: ncf('B01', 7) });
    const consumer = await k.buy(30_000, { who: supplier, voucher: ncf('B02', 7) });
    const wrong = await k.buy(40_000, { who: supplier, voucher: 'B010000012' });
    const { issues } = await fiscal().month(k.ws, '2026-06');
    const of = (id: Id) => issues.filter((i) => i.ref?.id === id).map((i) => [i.code, i.fix.do]);
    expect(of(missing)).toEqual([['missing', 'add_voucher']]);
    expect(of(loose)).toEqual([['missing', 'add_voucher']]);
    expect(of(noTaxId)).toEqual([['no_tax_id', 'add_tax_id']]);
    expect(of(consumer)).toEqual([['no_credit', 'vat_to_cost']]);
    expect(of(wrong)).toEqual([['malformed', 'edit_number']]);
    expect(issues.every((i) => i.ref?.type === 'movement')).toBe(true);

    // Llevarlo al costo lo arregla, y los libros, Impuestos y la hoja dicen lo mismo de ese papel.
    const fix = issues.find((i) => i.ref?.id === consumer)!.fix;
    if (fix.do !== 'vat_to_cost') throw new Error(fix.do);
    await k.cuadra.vouchers.update(fix.voucherId, { vatToCostMinor: fix.amountMinor });
    const after = await fiscal().month(k.ws, '2026-06');
    expect(after.issues.filter((i) => i.ref?.id === consumer)).toEqual([]);
    expect(after.vat.bridge.map((b) => b.reason)).toEqual(['no_voucher']);
  });

  it('lo que frena un archivo y nada más cuenta también sale, y arreglarlo lo suelta', async () => {
    await k.buy(50_000, { who: supplier, voucher: ncf('B01', 7) });
    const note = await k.buy(10_000, { who: supplier, voucher: ncf('B04', 3) });
    const blocked = async () => (await fiscal().month(k.ws, '2026-06')).issues.filter((i) => i.code === 'file_blocked');
    const [issue, ...more] = await blocked();
    expect(more).toEqual([]);
    expect(issue).toMatchObject({ ref: { id: note }, data: { form: '607', file: 'modifies_missing', number: ncf('B04', 3) } });
    if (issue!.fix.do !== 'set_modifies') throw new Error(issue!.fix.do);
    await k.cuadra.vouchers.update(issue!.fix.voucherId, { modifies: ncf('B01', 7) });
    expect(await blocked()).toEqual([]);
  });

  it('en el RST no se piden comprobantes: no hay a quién mandárselos', async () => {
    await k.buy(10_000, { who: supplier });
    expect((await fiscal().month(k.ws, '2026-06')).issues.map((i) => i.code)).toEqual(['missing']);
    await fiscal().saveProfile(k.ws, { regime: 'rst_income' });
    expect((await fiscal().month(k.ws, '2026-06')).issues).toEqual([]);
  });

  it('funciona en una base de la versión 8 de antes de sus dos últimos índices', async () => {
    for (const name of ['vouchers_voided', 'tfv_text']) await k.driver.run(`DROP INDEX ${name}`);
    await fiscal().voidUnused(k.ws, { from: ncf('B01', 1), to: ncf('B01', 2), date: '2026-06-12', code: 5 });
    expect((await fiscal().preview(k.ws, '608', '2026-06')).count).toBe(2);
  });

  it('el puente explica un papel que se informa en otro mes', async () => {
    const late = await k.buy(100_000, { who: supplier, voucher: ncf('B01', 1), date: '2026-05-20' });
    const [paper] = await k.cuadra.vouchers.list(k.ws, { target: { transactionId: late } });
    await k.cuadra.vouchers.update(paper!.id, { reportMonth: '2026-06' });
    const [may, june] = [await fiscal().month(k.ws, '2026-05'), await fiscal().month(k.ws, '2026-06')];
    expect(may.vat).toMatchObject({ byDateMinor: -18_000, bySheetMinor: 0, bridge: [{ reason: 'reported_later', effectMinor: 18_000, refs: [{ type: 'movement', id: late }] }] });
    expect(june.vat).toMatchObject({ byDateMinor: 0, bySheetMinor: -18_000, bridge: [{ reason: 'reported_here', effectMinor: -18_000 }] });
  });

  it('retenciones hechas y sufridas, cada una con su línea', async () => {
    await k.buy(100_000, { who: supplier, voucher: ncf('B01', 1), category: 'contador', taxes: ['itbis_18', 'ret_itbis_30', 'ret_isr_2'] });
    const bill = await invoiced(200_000, { fiscalNumber: ncf('B01', 1) });
    await k.cuadra.invoices.collect(bill.id, { accountId: k.acc['banco']!, date: '2026-06-20', withhold: [k.tax['ret_itbis_30']!] });
    const m = await fiscal().month(k.ws, '2026-06');
    expect(m.withheld.made).toMatchObject({ vatMinor: 5400, isrMinor: 2000 });
    expect(m.withheld.suffered).toMatchObject({ vatMinor: 10_800, isrMinor: 0 });
    expect(m.withheld.made.isr[0]).toMatchObject({ contact: { id: supplier }, amountMinor: 2000 });
    expect(m.vat).toMatchObject({ chargedMinor: 36_000, advancedMinor: 18_000, withheldMinor: 10_800, withholdingToPayMinor: 5400, toPayMinor: 7200, totalMinor: 12_600, bridge: [] });
    expect((await fiscal().ir17(k.ws, '2026-06'))?.lines).toMatchObject([{ withheldMinor: 2000 }]);
  });

  it('el saldo a favor pasa de mes en mes, y se dice si está confirmado', async () => {
    await k.buy(100_000, { who: supplier, voucher: ncf('B01', 1), date: '2026-04-10' });
    await k.buy(100_000, { who: supplier, voucher: ncf('B01', 2), date: '2026-05-10' });
    expect((await fiscal().month(k.ws, '2026-06')).vat).toMatchObject({ carried: { amountMinor: 36_000, from: 'book', computedMonths: 2, confirmed: false }, newCreditMinor: 36_000 });
    // Lo declarado manda sobre lo que diría el libro.
    await fiscal().file(k.ws, { obligation: 'it1', period: '2026-05', filedAt: '2026-06-20', newCreditMinor: 50_000 });
    expect((await fiscal().month(k.ws, '2026-06')).vat.carried).toEqual({ amountMinor: 50_000, from: 'filed', month: '2026-05', computedMonths: 0, confirmed: true });
  });

  it('el saldo de arranque del perfil', async () => {
    await fiscal().saveProfile(k.ws, { since: '2026-06', openingCreditMinor: 7000 });
    expect((await fiscal().month(k.ws, '2026-06')).vat.carried).toMatchObject({ amountMinor: 7000, from: 'opening', confirmed: true });
  });

  it('un libro largo sin nada presentado pregunta en vez de adivinar', async () => {
    await k.buy(100_000, { who: supplier, voucher: ncf('B01', 1), date: '2023-01-10' });
    expect((await fiscal().month(k.ws, '2026-06')).vat.carried).toMatchObject({ amountMinor: 0, from: 'unknown', confirmed: false });
  });
});

describe('lo que pide la pantalla', () => {
  it('sin tipo de gasto hay un solo pendiente por categoría, y elegirlo lo arregla en todas sus compras', async () => {
    await fiscal().setCategory(k.cat['mercancia']!, { purchaseType: null });
    for (const n of [1, 2]) await k.buy(10_000, { who: supplier, voucher: ncf('B01', n) });
    const untyped = async () => (await fiscal().month(k.ws, '2026-06')).issues.filter((i) => i.code === 'untyped');
    const [one, ...more] = await untyped();
    expect(more).toEqual([]);
    expect(one).toMatchObject({ fix: { do: 'set_type', optionId: k.cat['mercancia'] }, description: 'Compra de ejemplo', totalMinor: 23_600, data: { count: 2 } });
    expect((await fiscal().preview(k.ws, '606', '2026-06')).text).toBeNull();
    await fiscal().setCategory(k.cat['mercancia']!, { purchaseType: 9 });
    expect(await untyped()).toEqual([]);
    expect((await fiscal().preview(k.ws, '606', '2026-06')).text).not.toBeNull();
    // Quien está en el RST no presenta el 606: no se le pregunta.
    await fiscal().setCategory(k.cat['mercancia']!, { purchaseType: null });
    await fiscal().saveProfile(k.ws, { regime: 'rst_income' });
    expect(await untyped()).toEqual([]);
  });

  it('de cada compra sin comprobante dice dónde se pone', async () => {
    const id = await k.buy(10_000, { who: supplier });
    const missing = async () => (await fiscal().month(k.ws, '2026-06')).issues.find((i) => i.code === 'missing');
    const target = (await missing())?.target;
    expect(target).toEqual({ transactionId: id });
    await k.cuadra.vouchers.attach(target!, { number: ncf('B01', 7) });
    expect(await missing()).toBeUndefined();
  });

  it('detrás de cada cifra están sus documentos, y suman lo que dice la hoja', async () => {
    const buy = await k.buy(100_000, { who: supplier, voucher: ncf('B01', 1), taxes: ['itbis_18', 'ret_itbis_100', 'ret_isr_10'] });
    await k.sell(200_000, { who: customer, voucher: ncf('B01', 900) });
    const docs = await fiscal().documents(k.ws, '2026-06');
    const month = await fiscal().month(k.ws, '2026-06');
    const sum = (side: string, of: 'vatMinor' | 'baseMinor') => docs.filter((d) => d.side === side).reduce((n, d) => n + d[of], 0);
    expect(sum('sale', 'vatMinor')).toBe(month.vat.chargedMinor);
    expect(sum('purchase', 'vatMinor')).toBe(month.vat.advancedMinor);
    expect(docs.find((d) => d.ref.id === buy)).toMatchObject({ side: 'purchase', number: ncf('B01', 1), baseMinor: 100_000, vatMinor: 18_000, vatWithheldMinor: 18_000, isrWithheldMinor: 10_000, totalMinor: 118_000 });
    // Todo lo que cita una hoja se puede abrir.
    const known = new Set(docs.flatMap((d) => d.ids));
    const cited = [...month.vat.sheet.annex, ...month.vat.sheet.boxes, ...((await fiscal().ir17(k.ws, '2026-06'))?.boxes ?? [])].flatMap((b) => b.ids);
    expect(cited.length).toBeGreaterThan(0);
    expect(cited.filter((id) => !known.has(id))).toEqual([]);
    expect((await fiscal().preview(k.ws, '606', '2026-06')).lines.map((l) => l.doc?.contact?.name)).toEqual(['Almacén Ficticio']);
  });

  it('dice lo que lleva cada hoja y, si cambió después de presentar, de cuánto a cuánto', async () => {
    await k.buy(100_000, { who: supplier, voucher: ncf('B01', 1), date: '2026-05-10' });
    const of = async (key: string) => (await fiscal().month(k.ws, '2026-05')).obligations.find((o) => o.key === key)!;
    expect(await of('606')).toMatchObject({ figures: { count: 1, vatMinor: 18_000 }, changes: [] });
    await fiscal().file(k.ws, { obligation: '606', period: '2026-05' });
    expect((await of('606')).changes).toEqual([]);
    await k.buy(50_000, { who: supplier, voucher: ncf('B01', 2), date: '2026-05-12' });
    expect((await of('606')).changes).toEqual([{ figure: 'count', before: 1, after: 2 }, { figure: 'vatMinor', before: 18_000, after: 27_000 }]);
  });

  it('abre el mes pasado mientras le quede algo por marcar, y si no, el que corre', async () => {
    expect(await fiscal().monthToFile(k.ws)).toBe('2026-05'); // hoy es 30 de junio
    for (const o of (await fiscal().month(k.ws, '2026-05')).obligations) await fiscal().file(k.ws, { obligation: o.key, period: o.period, status: 'filed_zero' });
    expect(await fiscal().monthToFile(k.ws)).toBe('2026-06');
  });

  it('dice lo primero que vence aunque sea de dentro de varios meses', async () => {
    const next = async () => (await fiscal().nextDue(k.ws))!;
    const first = await next();
    expect(first.dueDate >= '2026-06-30').toBe(true);
    await fiscal().file(k.ws, { obligation: first.key, period: first.period, status: 'filed_zero' });
    expect((await next()).key).not.toBe(first.key);
    // En el RST casi todos los meses están vacíos: lo próximo es de otro mes.
    await fiscal().saveProfile(k.ws, { regime: 'rst_income' });
    expect((await next()).key).toMatch(/^(rst|rst_quota|tss|ir3|infotep)$/);
    const bare = await fiscalKit({ profile: null });
    expect(await bare.cuadra.fiscal.nextDue(bare.ws)).toBeNull();
    // Con «no sé» si hay empleados, la TSS puede no tocar: delante va lo que sí.
    await fiscal().saveProfile(k.ws, { regime: 'rst_income', hasEmployees: 'unknown' });
    expect((await fiscal().nextDue(k.ws))?.note).not.toBe('profile_unknown');
  });

  it('enseña lo que tocaría con unas respuestas sin guardarlas', async () => {
    const bare = await fiscalKit({ profile: null });
    const keys = async (input: Parameters<typeof bare.cuadra.fiscal.outlook>[1]) => (await bare.cuadra.fiscal.outlook(bare.ws, input, '2026-06')).obligations.map((o) => o.key);
    expect(await keys({ person: 'company', regime: 'ordinary' })).toEqual(expect.arrayContaining(['606', '607', 'it1']));
    expect(await keys({ regime: 'none' })).not.toContain('606');
    expect(await bare.cuadra.fiscal.profile(bare.ws)).toBeNull();
  });
});

describe('presentar', () => {
  const state = async (key: string) => (await fiscal().month(k.ws, '2026-05')).obligations.find((o) => o.key === key)?.state;

  it('vence, se presenta, cambia, se vuelve a presentar y se desmarca', async () => {
    const id = await k.buy(100_000, { who: supplier, voucher: ncf('B01', 1), date: '2026-05-10' });
    expect(await state('606')).toBe('overdue'); // hoy es 30 de junio
    const first = (await fiscal().file(k.ws, { obligation: '606', period: '2026-05', filedAt: '2026-06-14', reference: ' 123 ' })).value;
    expect(first).toMatchObject({ reference: '123', figures: { count: 1, vatMinor: 18_000 } });
    expect(await state('606')).toBe('filed');
    // Una nota no es un cambio de lo presentado.
    await k.cuadra.transactions.update(id, { notes: 'Con nota' });
    expect(await state('606')).toBe('filed');

    k.clock.advance(60_000);
    await k.cuadra.fiscal.setCategory(k.cat['mercancia']!, { purchaseType: 10 });
    expect(await state('606')).toBe('changed');
    await k.cuadra.fiscal.setCategory(k.cat['mercancia']!, { purchaseType: 9 });
    expect(await state('606')).toBe('filed');

    await k.buy(50_000, { who: supplier, voucher: ncf('B01', 2), date: '2026-05-12' });
    const month = await fiscal().month(k.ws, '2026-05');
    expect(month.obligations.find((o) => o.key === '606')?.state).toBe('changed');
    expect(month.issues.filter((i) => i.code === 'month_filed').map((i) => i.fix)).toEqual([{ do: 'refile', obligation: '606' }]);

    const second = (await fiscal().file(k.ws, { obligation: '606', period: '2026-05' })).value;
    expect(second.figures).toEqual({ count: 2, vatMinor: 27_000 });
    expect(await state('606')).toBe('filed');
    expect((await fiscal().filings(k.ws, { period: '2026-05' })).map((f) => f.id)).toEqual([second.id, first.id]);
    await fiscal().unfile(second.id, 'Era una prueba');
    expect(await state('606')).toBe('changed');
    expect(await codeOf(fiscal().unfile(second.id, 'Otra vez'))).toBe('already_voided');
    expect((await k.cuadra.integrity.verify(k.ws)).ok).toBe(true);
  });

  it('deshacer el haber quitado la marca devuelve lo de aquel día: si el libro cambió, sigue cambiado', async () => {
    await k.buy(100_000, { who: supplier, voucher: ncf('B01', 1), date: '2026-05-10' });
    const filed = (await fiscal().file(k.ws, { obligation: '606', period: '2026-05', reference: 'R-1' })).value;
    await k.buy(50_000, { who: supplier, voucher: ncf('B01', 2), date: '2026-05-12' });
    expect(await state('606')).toBe('changed');
    expect(await codeOf(fiscal().restoreFiling(filed.id))).toBe('not_voided');
    await fiscal().unfile(filed.id, 'Sin querer');
    expect(await state('606')).toBe('overdue');
    const { id: _, ...same } = filed;
    expect((await fiscal().restoreFiling(filed.id)).value).toEqual({ ...same, id: expect.not.stringMatching(filed.id) });
    expect(await state('606')).toBe('changed');
    expect((await fiscal().month(k.ws, '2026-05')).obligations.find((o) => o.key === '606')?.changes).toContainEqual({ figure: 'count', before: 1, after: 2 });
    expect(await codeOf(fiscal().restoreFiling(filed.id))).toBe('not_voided');
    expect((await k.cuadra.integrity.verify(k.ws)).ok).toBe(true);
  });

  it('corregir enero no obliga a volver a presentar febrero', async () => {
    await k.buy(100_000, { who: supplier, voucher: ncf('B01', 1), date: '2026-04-10' });
    await fiscal().file(k.ws, { obligation: 'it1', period: '2026-04' });
    await fiscal().file(k.ws, { obligation: 'it1', period: '2026-05' });
    await k.buy(100_000, { who: supplier, voucher: ncf('B01', 2), date: '2026-04-11' });
    expect((await fiscal().month(k.ws, '2026-04')).obligations.find((o) => o.key === 'it1')?.state).toBe('changed');
    expect(await state('it1')).toBe('filed');
  });

  it('no se presenta un mes que no ha llegado, ni antes de que empiece', async () => {
    expect(await codeOf(fiscal().file(k.ws, { obligation: '606', period: '2026-07' }))).toBe('invalid_date');
    expect(await codeOf(fiscal().file(k.ws, { obligation: '606', period: '2026-05', filedAt: '2026-04-30' }))).toBe('invalid_date');
    expect(await codeOf(fiscal().file(k.ws, { obligation: '606', period: '2026' }))).toBe('invalid_date');
  });

  it('el archivo sale con una línea por papel; si algo lo impide, no hay archivo y dice qué abrir', async () => {
    const id = await k.buy(100_000, { who: supplier, voucher: ncf('B01', 1) });
    const ok = await fiscal().export(k.ws, '606', '2026-06');
    expect(ok.fileName).toMatch(/606.*202606/);
    expect(ok.text?.split('\r\n').filter(Boolean)).toHaveLength(2);
    const preview = await fiscal().preview(k.ws, '606', '2026-06');
    expect(preview.lines).toMatchObject([{ ref: { type: 'movement', id } }]);
    await k.cuadra.fiscal.setCategory(k.cat['mercancia']!, { purchaseType: null });
    const blocked = await fiscal().export(k.ws, '606', '2026-06');
    expect(blocked.text).toBeNull();
    expect(blocked.problems.find((p) => p.severity === 'blocks')?.ref).toEqual({ type: 'movement', id });
  });

  it('el respaldo devuelve el mismo mes, y un libro importado no da nada por cambiado', async () => {
    await fiscal().addSequence(k.ws, { prefix: 'B01', from: 1, to: 50 });
    await invoiced(300_000);
    for (let i = 1; i <= 6; i += 1) await k.buy(10_000 * i, { who: supplier, voucher: ncf('B01', 90 - i), date: '2026-05-10' });
    for (const obligation of ['606', '607', 'it1'] as const) await fiscal().file(k.ws, { obligation, period: '2026-05' });
    const api = k.cuadra.fiscal;
    const read = async (from: FiscalKit, ws: Id) => {
      const f = from.cuadra.fiscal;
      return [await f.month(ws, '2026-05'), await f.month(ws, '2026-06'), await f.filings(ws), await f.sequences(ws), await f.categories(ws)];
    };
    const before = await read(k, k.ws);
    const { blob } = await k.cuadra.backup.export({ scope: 'all' });
    const other = await fiscalKit({ seed: 9 });
    const copy = (await other.cuadra.backup.importWorkspace(blob, k.ws)).value.id;
    const [mine, theirs] = [await api.month(k.ws, '2026-05'), await other.cuadra.fiscal.month(copy, '2026-05')];
    expect(theirs.obligations.map((o) => [o.key, o.state])).toEqual(mine.obligations.map((o) => [o.key, o.state]));
    expect(theirs.obligations.filter((o) => o.state === 'filed').map((o) => o.key).sort()).toEqual(['606', '607', 'it1']);
    expect(theirs.vat.totalMinor).toBe(mine.vat.totalMinor);
    for (const form of ['606', '607'] as const) expect((await other.cuadra.fiscal.export(copy, form, '2026-05')).text).toBe((await api.export(k.ws, form, '2026-05')).text);

    await other.cuadra.backup.restoreAll(blob, { confirm: true });
    expect(await read(other, k.ws)).toEqual(before);
    expect((await other.cuadra.integrity.verify(k.ws)).ok).toBe(true);
  });
});

describe('e-CF', () => {
  const OTHER = '999000012';
  const link = (voucher: string, total = '11800.00', o: { issuer?: string; buyer?: string } = {}) =>
    `https://ecf.dgii.gov.do/ecf/ConsultaTimbre?RncEmisor=${o.issuer ?? OTHER}&RncComprador=${o.buyer ?? OWN}&ENCF=${voucher}&FechaEmision=05-06-2026&MontoTotal=${total}&FechaFirma=05-06-2026%2010:00:00&CodigoSeguridad=abc123`;
  const xml = (voucher: string, vat = '1800.00', total = '11800.00') =>
    `<?xml version="1.0" encoding="utf-8"?><ECF><Encabezado><Version>1.0</Version><IdDoc><TipoeCF>31</TipoeCF><eNCF>${voucher}</eNCF><TipoIngresos>01</TipoIngresos><TipoPago>1</TipoPago></IdDoc><Emisor><RNCEmisor>${OTHER}</RNCEmisor><RazonSocialEmisor>Almacén Ficticio SRL</RazonSocialEmisor><FechaEmision>05-06-2026</FechaEmision></Emisor><Comprador><RNCComprador>${OWN}</RNCComprador></Comprador><Totales><MontoGravadoTotal>10000.00</MontoGravadoTotal><MontoGravadoI1>10000.00</MontoGravadoI1><ITBIS1>18</ITBIS1><TotalITBIS>${vat}</TotalITBIS><TotalITBIS1>${vat}</TotalITBIS1><MontoTotal>${total}</MontoTotal></Totales></Encabezado><DetallesItems><Item><NumeroLinea>1</NumeroLinea><IndicadorFacturacion>1</IndicadorFacturacion><NombreItem>Artículo de ejemplo</NombreItem><IndicadorBienoServicio>1</IndicadorBienoServicio><CantidadItem>1</CantidadItem><PrecioUnitarioItem>10000.00</PrecioUnitarioItem><MontoItem>10000.00</MontoItem></Item></DetallesItems></ECF>`;
  const count = async () => Number((await k.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM transactions'))!.n);

  it('leer no guarda nada y dice lo que no se sabe', async () => {
    const r = await fiscal().readEcf(k.ws, link('E310000000001'));
    expect(r).toMatchObject({ kind: 'expense', amountMinor: 1_180_000, contact: { id: supplier }, known: null, candidates: [], signature: 'not_checked', draft: { direction: 'purchase', vatMinor: 180_000 } });
    expect(r.draft.estimated).toContain('vat');
    expect(await count()).toBe(0);
  });

  it('del enlace al gasto, y el XML lo completa', async () => {
    const saved = (await fiscal().saveEcf(k.ws, { text: link('E310000000001'), create: { accountId: k.acc['banco']!, categoryOptionId: k.cat['mercancia']! } })).value;
    expect(saved).toMatchObject({ number: 'E310000000001', source: 'qr', docDate: '2026-06-05' });
    let month = await fiscal().month(k.ws, '2026-06');
    expect(month.issues.map((i) => [i.code, i.fix.do])).toEqual([['unconfirmed', 'confirm_estimate']]);
    expect(month.vat).toMatchObject({ advancedMinor: 180_000, bridge: [] });

    expect((await fiscal().readEcf(k.ws, xml('E310000000001'))).known).toMatchObject({ voucherId: saved.id, upgrades: true });
    const full = (await fiscal().saveEcf(k.ws, { text: xml('E310000000001') })).value;
    expect(full).toMatchObject({ id: saved.id, source: 'xml', goodsMinor: 1_000_000 });
    month = await fiscal().month(k.ws, '2026-06');
    expect(month.issues).toEqual([]);
    expect(await count()).toBe(1);
    // El mismo papel no entra dos veces.
    expect(await codeOf(fiscal().saveEcf(k.ws, { text: xml('E310000000001'), create: { accountId: k.acc['banco']! } }))).toBe('fiscal_number_used');
  });

  it('confirmar la estimación también la quita', async () => {
    const v = (await fiscal().saveEcf(k.ws, { text: link('E310000000001'), create: { accountId: k.acc['banco']!, categoryOptionId: k.cat['mercancia']! } })).value;
    await k.cuadra.vouchers.update(v.id, { extra: { estimated: undefined } });
    expect((await fiscal().month(k.ws, '2026-06')).issues).toEqual([]);
  });

  it('reconoce el gasto ya anotado y le pone el papel y el ITBIS', async () => {
    const id = await k.buy(1_180_000, { who: supplier, taxes: [], date: '2026-06-07' });
    expect((await fiscal().readEcf(k.ws, link('E310000000001'))).candidates).toMatchObject([{ id, sameContact: true }]);
    await fiscal().saveEcf(k.ws, { text: xml('E310000000001'), target: { transactionId: id } });
    expect((await k.cuadra.transactions.get(id)).taxes).toMatchObject([{ baseMinor: 1_000_000, amountMinor: 180_000 }]);
    expect(await count()).toBe(1);
  });

  it('una venta mía no se cuelga de un gasto, ni nada entra en un mes cerrado', async () => {
    const id = await k.buy(1_180_000, { who: supplier, taxes: [] });
    const mine = link('E310000000002', '11800.00', { issuer: OWN, buyer: '999000020' });
    expect(await fiscal().readEcf(k.ws, mine)).toMatchObject({ kind: 'income', contact: { id: customer } });
    expect(await codeOf(fiscal().saveEcf(k.ws, { text: mine, target: { transactionId: id } }))).toBe('direction');
    expect(await codeOf(fiscal().readEcf(k.ws, 'https://example.com/otra-cosa'))).toBe('no_link');
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-06-29' });
    expect(await codeOf(fiscal().saveEcf(k.ws, { text: link('E310000000009'), create: { accountId: k.acc['banco']! } }))).toBe('period_closed');
    expect(await count()).toBe(1);
  });
});
