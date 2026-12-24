import { beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { isDomainError } from '../errors';
import type { FieldValues, Id, IsoDate, Tax } from '../types';
import { prng } from './ledger.fixture';
import { seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';
import type { TxDraft } from './transactions';

let t: TestCuadra;
let ws: Id;
let caja: Id;
let cat: SeededField;
let who: SeededField;
let ncf: SeededField;
let tax: Record<string, Tax>;

const codeOf = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
  } catch (e) {
    if (isDomainError(e)) return e.details?.reason ?? e.code;
    throw e;
  }
  return null;
};
const draft = (amountMinor: number, more: Partial<TxDraft> = {}): TxDraft => ({ accountId: caja, kind: 'expense', amountMinor, date: '2026-06-10', description: 'Compra', ...more });
const values = (v: { cat?: string; who?: string; ncf?: string }): FieldValues => ({
  ...(v.cat ? { [cat.id]: { type: 'list' as const, optionId: cat.options[v.cat]! } } : {}),
  ...(v.who ? { [who.id]: { type: 'list' as const, optionId: who.options[v.who]! } } : {}),
  ...(v.ncf ? { [ncf.id]: { type: 'text' as const, value: v.ncf } } : {}),
});
const ids = (...keys: string[]) => keys.map((k) => ({ taxId: tax[k]!.id }));

beforeEach(async () => {
  t = await createTestCuadra();
  ws = await seedWorkspace(t);
  caja = await seedAccount(t, ws);
  cat = await seedField(t, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Compras', 'Ventas', 'Honorarios'] });
  who = await seedField(t, ws, { key: 'contacto', type: 'list', role: 'contact', options: ['Ferretería', 'Almacén'] });
  ncf = await seedField(t, ws, { key: 'ncf', type: 'text', role: 'reference' });
  await t.cuadra.taxes.enable(ws);
  tax = Object.fromEntries((await t.cuadra.taxes.list(ws, { includeInactive: true })).map((x) => [x.key, x]));
});

describe('juego de impuestos', () => {
  it('activar crea lo que falta, una sola vez, y las tasas viejas nacen terminadas', async () => {
    const again = await t.cuadra.taxes.enable(ws);
    expect(again.auditActionId).toBeNull();
    expect(again.value.map((x) => x.key)).toEqual(['itbis_18', 'itbis_16', 'itbis_exento', 'ret_itbis_30', 'ret_itbis_100', 'ret_isr_10', 'ret_isr_2', 'ret_isr_27', 'ret_isr_5']);
    expect(tax['ret_isr_10']).toMatchObject({ active: true, from: null, to: '2026-06-30' });
    expect(tax['ret_isr_15']).toMatchObject({ active: true, from: '2026-07-01', to: null });
    // Hoy es 15 de junio: en julio ya se ofrece la nueva.
    expect((await t.cuadra.taxes.list(ws, { date: '2026-07-01' })).map((x) => x.key).slice(-4)).toEqual(['ret_isr_15', 'ret_isr_3', 'ret_isr_27', 'ret_isr_5']);
  });

  it('cambiar la tasa crea otra fila y termina la anterior desde esa fecha', async () => {
    const before = await t.cuadra.transactions.create(draft(11_800, { date: '2026-06-01', taxes: ids('itbis_18') }));
    const { value } = await t.cuadra.taxes.changeRate(tax['itbis_18']!.id, { rateBp: 2000, from: '2026-06-10' });
    expect(value.current).toMatchObject({ name: 'ITBIS 20 %', rateBp: 2000, active: true });
    expect(value.previous).toMatchObject({ to: '2026-06-09', active: true });
    // Lo anotado no cambia, y lo de antes de la fecha sigue admitiendo la vieja.
    expect((await t.cuadra.transactions.get(before.value.id)).taxes).toEqual(before.value.taxes);
    expect(await codeOf(t.cuadra.transactions.create(draft(100, { date: '2026-06-09', taxes: ids('itbis_18') })))).toBeNull();
    expect(await codeOf(t.cuadra.transactions.create(draft(100, { date: '2026-06-10', taxes: ids('itbis_18') })))).toBe('inactive');
    expect(await codeOf(t.cuadra.transactions.create(draft(100, { date: '2026-06-09', taxes: [{ taxId: value.current.id }] })))).toBe('inactive');
    // Ni antes de que empezara, ni dos veces la misma.
    expect(await codeOf(t.cuadra.taxes.changeRate(value.current.id, { rateBp: 2100, from: '2026-06-10' }))).toBe('invalid_date');
    expect(await codeOf(t.cuadra.taxes.changeRate(value.previous.id, { rateBp: 2100 }))).toBe('inactive');
    // Una ley ya publicada se deja puesta con su fecha.
    const next = (await t.cuadra.taxes.changeRate(value.current.id, { rateBp: 2100, from: '2027-01-01' })).value;
    expect((await t.cuadra.taxes.list(ws)).map((x) => x.id)).toContain(value.current.id);
    expect((await t.cuadra.taxes.list(ws, { date: '2027-01-01' })).map((x) => x.id)).toContain(next.current.id);
    // Repetir la compra vieja lleva la tasa de hoy.
    expect((await t.cuadra.transactions.duplicate(before.value.id) as TxDraft).taxes).toEqual([{ taxId: value.current.id }]);
  });

  it('una retención propia sobre el ITBIS dice sobre qué se calcula', async () => {
    const own = (await t.cuadra.taxes.create({ workspaceId: ws, name: 'Retención 50 % del ITBIS', kind: 'withholding', rateBp: 5000, over: 'vat' })).value;
    const m = (await t.cuadra.transactions.create(draft(10_900, { taxes: [...ids('itbis_18'), { taxId: own.id }] }))).value;
    expect(m.taxes.find((x) => x.taxId === own.id)).toEqual({ taxId: own.id, baseMinor: 1_800, amountMinor: 900 });
  });
});

describe('impuestos de un movimiento', () => {
  it('se guardan, se leen iguales por todos los caminos y quedan en el historial', async () => {
    const m = await t.cuadra.transactions.create(draft(11_800, { taxes: ids('itbis_18') }));
    const expected = [{ taxId: tax['itbis_18']!.id, baseMinor: 10_000, amountMinor: 1_800 }];
    expect(m.value.taxes).toEqual(expected);
    expect(await t.cuadra.transactions.get(m.value.id)).toEqual(m.value);
    const { items } = await t.cuadra.queries.listTransactions(ws, { filter: {} });
    expect(items[0]!.taxes).toEqual(expected);
    const [entry] = await t.cuadra.transactions.history(m.value.id);
    expect((entry!.changes[0]!.new as { taxes: unknown }).taxes).toEqual(expected);
    expect((await t.cuadra.integrity.verify(ws)).problems).toEqual([]);
  });

  it('al editar el monto se recalculan; los escritos a mano se quedan y tienen que caber', async () => {
    const auto = (await t.cuadra.transactions.create(draft(11_800, { taxes: ids('itbis_18') }))).value;
    const edited = (await t.cuadra.transactions.update(auto.id, { amountMinor: 23_600 })).value;
    expect(edited.taxes).toEqual([{ taxId: tax['itbis_18']!.id, baseMinor: 20_000, amountMinor: 3_600 }]);
    expect(await t.cuadra.transactions.get(auto.id)).toEqual(edited);
    const [entry] = await t.cuadra.transactions.history(auto.id);
    expect(entry!.changes.map((c) => c.path)).toEqual(['amount_minor', `tax:${tax['itbis_18']!.id}`]);

    const byHand = (await t.cuadra.transactions.create(draft(10_000, { taxes: [{ taxId: tax['itbis_18']!.id, amountMinor: 1_000 }] }))).value;
    expect((await t.cuadra.transactions.update(byHand.id, { amountMinor: 20_000 })).value.taxes).toEqual([{ taxId: tax['itbis_18']!.id, baseMinor: 19_000, amountMinor: 1_000 }]);
    expect(await codeOf(t.cuadra.transactions.update(byHand.id, { amountMinor: 900 }))).toBe('over_amount');
    expect((await t.cuadra.transactions.update(byHand.id, { taxes: [] })).value.taxes).toEqual([]);
    expect((await t.cuadra.transactions.get(byHand.id)).taxes).toEqual([]);
  });

  it('cambiar el sentido pide decir qué impuesto va; una transferencia no lleva', async () => {
    const m = (await t.cuadra.transactions.create(draft(11_800, { taxes: ids('itbis_18') }))).value;
    expect(await codeOf(t.cuadra.transactions.update(m.id, { kind: 'income' }))).toBe('direction');
    expect((await t.cuadra.transactions.update(m.id, { kind: 'income', taxes: ids('itbis_18') })).value.kind).toBe('income');
    const banco = await seedAccount(t, ws);
    const tr = (await t.cuadra.transactions.createTransfer({ fromAccountId: caja, toAccountId: banco, amountMinor: 100, date: '2026-06-10', description: 'Depósito' })).value;
    expect(await codeOf(t.cuadra.transactions.update(tr.out.id, { taxes: ids('itbis_18') }))).toBe('movement');
  });

  it('anular y restaurar no los tocan; duplicar los trae sin el comprobante', async () => {
    const m = (await t.cuadra.transactions.create(draft(11_800, { taxes: ids('itbis_18'), values: values({ cat: 'Compras', ncf: 'b01-123' }) }))).value;
    expect(m.values[ncf.id]).toEqual({ type: 'text', value: 'B0100000123' });
    await t.cuadra.transactions.void(m.id);
    expect((await t.cuadra.transactions.restore(m.id)).value.taxes).toEqual(m.taxes);
    const copy = (await t.cuadra.transactions.duplicate(m.id)) as TxDraft;
    expect(copy.taxes).toEqual(ids('itbis_18'));
    expect(copy.values).toEqual(values({ cat: 'Compras' }));
    const [hint] = await t.cuadra.transactions.suggestDescriptions(ws, 'comp');
    expect(hint).toMatchObject({ lastTaxes: ids('itbis_18'), lastValues: values({ cat: 'Compras' }) });
  });

  it('en lote: cada fila con los suyos, y el error dice cuál', async () => {
    const audit = { action: 'batch_create' as const, message: 'audit.batch.create' };
    const batch = { source: 'capture' as const, accountId: caja, label: 'Lote' };
    const r = await t.cuadra.transactions.createMany({ workspaceId: ws, batch, audit, drafts: [draft(11_800, { taxes: ids('itbis_18') }), draft(500)] });
    expect((await t.cuadra.transactions.get(r.value.ids[0]!)).taxes).toHaveLength(1);
    expect((await t.cuadra.transactions.get(r.value.ids[1]!)).taxes).toEqual([]);
    const bad = t.cuadra.transactions.createMany({ workspaceId: ws, batch, audit, drafts: [draft(500), draft(100, { taxes: ids('ret_itbis_30') })] });
    await expect(bad).rejects.toMatchObject({ code: 'tax_not_applicable', details: { index: 1, reason: 'needs_vat' } });
  });

  it('avisa de un comprobante mal escrito o ya usado, solo si es del mismo proveedor', async () => {
    await t.cuadra.transactions.create(draft(100, { values: values({ who: 'Ferretería', ncf: 'B0100000001' }) }));
    const codes = async (d: TxDraft) => (await t.cuadra.transactions.check(ws, { ...d, description: 'Otra cosa distinta', amountMinor: 7 })).map((w) => w.code);
    expect(await codes(draft(1, { values: values({ who: 'Ferretería', ncf: 'b01 00000001' }) }))).toContain('voucher_repeated');
    expect(await codes(draft(1, { values: values({ who: 'Almacén', ncf: 'B0100000001' }) }))).not.toContain('voucher_repeated');
    expect(await codes(draft(1, { values: values({ ncf: 'B010000001' }) }))).toContain('voucher_invalid');
    expect(await codes(draft(1, { values: values({ ncf: 'Recibo 12' }) }))).toEqual(['negative_balance']);
  });
});

describe('lo que se propone', () => {
  const suggest = async (h: { cat?: string; who?: string; direction?: 'in' | 'out'; date?: IsoDate }) =>
    (
      await t.cuadra.taxes.suggest(ws, [
        { direction: h.direction ?? 'out', date: h.date ?? '2026-06-15', categoryOptionId: h.cat ? cat.options[h.cat]! : null, contactId: h.who ? who.options[h.who]! : null },
      ])
    )[0];

  it('sale de la última vez con esa categoría y ese sentido; el contacto afina', async () => {
    expect(await suggest({ cat: 'Compras' })).toEqual([]);
    await t.cuadra.transactions.create(draft(11_800, { date: '2026-06-01', taxes: ids('itbis_18'), values: values({ cat: 'Compras', who: 'Ferretería' }) }));
    await t.cuadra.transactions.create(draft(11_600, { date: '2026-06-02', taxes: ids('itbis_16'), values: values({ cat: 'Compras', who: 'Almacén' }) }));
    expect(await suggest({ cat: 'Compras' })).toEqual(ids('itbis_16'));
    expect(await suggest({ cat: 'Compras', who: 'Ferretería' })).toEqual(ids('itbis_18'));
    expect(await suggest({ who: 'Ferretería' })).toEqual(ids('itbis_18'));
    expect(await suggest({ cat: 'Compras', direction: 'in' })).toEqual([]);
    expect(await suggest({})).toEqual([]);
  });

  it('con la tasa de la fecha: lo de junio al 10 %, lo de julio al 15 %', async () => {
    await t.cuadra.transactions.create(draft(9_000, { date: '2026-06-01', taxes: ids('ret_isr_10'), values: values({ cat: 'Honorarios' }) }));
    expect(await suggest({ cat: 'Honorarios', date: '2026-06-30' })).toEqual(ids('ret_isr_10'));
    expect(await suggest({ cat: 'Honorarios', date: '2026-07-01' })).toEqual(ids('ret_isr_15'));
  });
});

describe('posición del mes', () => {
  beforeEach(async () => {
    await t.driver.run(
      `INSERT INTO contacts (option_id, workspace_id, kind, tax_id_kind, tax_id, created_at, updated_at) VALUES (?, ?, 'supplier', 'rnc', '101010632', 'x', 'x')`,
      [who.options['Ferretería']!, ws],
    );
  });

  it('cobrado − adelantado − retenido, con lo que forma cada cifra', async () => {
    const venta = (await t.cuadra.transactions.create(draft(11_260, { kind: 'income', taxes: ids('itbis_18', 'ret_itbis_30'), values: values({ ncf: 'B0100000009' }) }))).value;
    const compra = (await t.cuadra.transactions.create(draft(5_900, { taxes: ids('itbis_18'), values: values({ who: 'Ferretería', ncf: 'B0100000001' }) }))).value;
    await t.cuadra.transactions.create(draft(8_500, { taxes: ids('itbis_18', 'ret_itbis_100', 'ret_isr_10').slice(0, 2), date: '2026-05-31' })); // otro mes
    const p = await t.cuadra.taxes.position(ws, '2026-06');
    expect(p).toMatchObject({ chargedMinor: 1_800, advancedMinor: 900, withheldMinor: 540, payableMinor: 360, salesBaseMinor: 10_000, purchasesBaseMinor: 5_000, doubts: [], doubtfulMinor: 0 });
    expect(p.lines.map((l) => [l.figure, l.document.id])).toEqual([
      ['charged', venta.id],
      ['withheld', venta.id],
      ['advanced', compra.id],
    ]);
    await t.cuadra.transactions.void(compra.id);
    expect((await t.cuadra.taxes.position(ws, '2026-06')).payableMinor).toBe(1_260);
  });

  it('lo que retuve a otros va aparte: no baja mi ITBIS', async () => {
    await t.cuadra.transactions.create(draft(9_000, { taxes: ids('itbis_18', 'ret_itbis_100', 'ret_isr_10'), values: values({ who: 'Ferretería', ncf: 'B1100000001' }) }));
    const p = await t.cuadra.taxes.position(ws, '2026-06');
    expect(p).toMatchObject({ chargedMinor: 0, advancedMinor: 1_800, withheldMinor: 0, payableMinor: -1_800, toRemit: { vatMinor: 1_800, isrMinor: 1_000 }, purchasesBaseMinor: 10_000 });
    expect(p.doubts.map((d) => d.code)).toEqual(['credit_unclear']);
  });

  it('dice qué compras hay que mirar antes de descontarlas', async () => {
    const buy = (v: Parameters<typeof values>[0], date: IsoDate = '2026-06-10') => t.cuadra.transactions.create(draft(1_180, { date, taxes: ids('itbis_18'), values: values(v) }));
    const none = (await buy({ who: 'Ferretería' })).value.id;
    const consumer = (await buy({ who: 'Ferretería', ncf: 'B0200000001' })).value.id;
    const noRnc = (await buy({ who: 'Almacén', ncf: 'B0100000002' })).value.id;
    const old = (await buy({ who: 'Ferretería', ncf: 'B0100000003' }, '2026-05-20')).value.id;
    const twice = (await buy({ who: 'Ferretería', ncf: 'B0100000003' })).value.id;
    await buy({ who: 'Ferretería', ncf: 'B0100000002' }); // mismo número, otro proveedor: bien
    const p = await t.cuadra.taxes.position(ws, '2026-06');
    expect(p.doubts.map((d) => [d.code, d.document.id, d.otherIds])).toEqual([
      ['no_voucher', none, []],
      ['no_credit', consumer, []],
      ['no_tax_id', noRnc, []],
      ['voucher_repeated', twice, [old]],
    ]);
    expect(p.doubtfulMinor).toBe(4 * 180);
    expect(p.advancedMinor).toBe(5 * 180);
  });

  it('propiedad: cada cifra es la suma de sus líneas y la base no se cuenta dos veces', async () => {
    const r = prng(9);
    const sets = [ids('itbis_18'), ids('itbis_16'), ids('itbis_18', 'ret_itbis_30'), ids('itbis_exento'), ids('itbis_18', 'ret_isr_10'), []];
    const expected = { in: 0, out: 0, base: 0 };
    for (let i = 0; i < 60; i += 1) {
      const kind = r() < 0.5 ? ('income' as const) : ('expense' as const);
      const m = (await t.cuadra.transactions.create(draft(1 + Math.floor(r() * 1e6), { kind, taxes: sets[i % sets.length]!, date: `2026-06-${String(1 + (i % 28)).padStart(2, '0')}` }))).value;
      for (const x of m.taxes) if (Object.values(tax).find((k) => k.id === x.taxId)!.kind === 'vat') expected[kind === 'income' ? 'in' : 'out'] += x.amountMinor;
    }
    const p = await t.cuadra.taxes.position(ws, '2026-06');
    expect([p.chargedMinor, p.advancedMinor]).toEqual([expected.in, expected.out]);
    const total = (f: string) => p.lines.filter((l) => l.figure === f).reduce((s, l) => s + l.amountMinor, 0);
    expect(total('charged') - total('advanced') - total('withheld')).toBe(p.payableMinor);
    expect(p.doubtfulMinor).toBeLessThanOrEqual(p.advancedMinor);
  });

  it('los documentos del mes traen todo, también el comprobante sin impuesto', async () => {
    await t.cuadra.transactions.create(draft(1_000, { values: values({ cat: 'Compras', who: 'Ferretería', ncf: 'B1300000001' }) }));
    const [d] = await t.cuadra.taxes.documents(ws, { from: '2026-06-01', to: '2026-06-30' });
    expect(d).toMatchObject({
      source: 'transaction',
      direction: 'out',
      voucher: { number: 'B1300000001', reportMonth: '2026-06', links: 1 },
      categoryOptionId: cat.options['Compras'],
      contact: { name: 'Ferretería', taxId: { kind: 'rnc', value: '101010632' } },
      breakdown: { baseMinor: 1_000, vatMinor: 0 },
    });
  });
});
