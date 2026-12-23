// Un recibo dividido (ARCHITECTURE.md 3.13 y 3.14): cada parte lleva sus impuestos, entre todas suman los del recibo, y
// el comprobante es uno.
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { isDomainError } from '../errors';
import { Money } from '../money';
import { computeTaxes, readBreakdown } from '../tax-math';
import type { FieldValues, Id, Tax, TaxAmount, Transaction } from '../types';
import { prng } from './ledger.fixture';
import { seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';
import type { SplitDraft, SplitPartInput, TxDraft } from './transactions';

let t: TestCuadra;
let ws: Id;
let caja: Id;
let cat: SeededField;
let who: SeededField;
let ncf: SeededField;
let tax: Record<string, Tax>;
let rules: Map<Id, Tax>;

const CATS = ['Comida', 'Limpieza', 'Juguetes', 'Papelería', 'Otros'];
const reasonOf = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
  } catch (e) {
    if (isDomainError(e)) return e.details?.reason ?? e.code;
    throw e;
  }
  return null;
};
const ids = (...keys: string[]) => keys.map((k) => ({ taxId: tax[k]!.id }));
const inCat = (label: string): FieldValues => ({ [cat.id]: { type: 'list', optionId: cat.options[label]! } });
const NCF = 'B0100000001';
const paper = (number = NCF): FieldValues => ({ [ncf.id]: { type: 'text', value: number }, [who.id]: { type: 'list', optionId: who.options['Súper']! } });
const draft = (amountMinor: number, more: Partial<TxDraft> = {}): TxDraft => ({ accountId: caja, kind: 'expense', amountMinor, date: '2026-06-10', description: 'Súper', taxes: ids('itbis_18'), values: paper(), ...more });
const into = (...amounts: number[]): SplitPartInput[] => amounts.map((amountMinor, i) => ({ amountMinor, values: inCat(CATS[i % CATS.length]!) }));
const sum = (parts: readonly Transaction[]): Record<Id, [number, number]> => {
  const out: Record<Id, [number, number]> = {};
  for (const l of parts.flatMap((p) => p.taxes)) out[l.taxId] = [(out[l.taxId]?.[0] ?? 0) + l.baseMinor, (out[l.taxId]?.[1] ?? 0) + l.amountMinor];
  return out;
};
const asSum = (lines: readonly TaxAmount[]) => Object.fromEntries(lines.map((l) => [l.taxId, [l.baseMinor, l.amountMinor]]));
const vouchers = async () => (await Promise.all(['2026-05', '2026-06'].map((reportMonth) => t.cuadra.vouchers.list(ws, { reportMonth })))).flat();
const linked = async () => (await vouchers()).map((v) => [v.number, v.links.map((l) => ('transactionId' in l ? l.transactionId : null)).sort()]);
/** Lo guardado, leído por otro camino: el listado y la tabla. */
const stored = async (ids: readonly Id[]) => (await t.cuadra.queries.listTransactions(ws, { filter: { status: 'active' } })).items.filter((x) => ids.includes(x.id)).sort((a, b) => a.seq - b.seq);

beforeEach(async () => {
  t = await createTestCuadra();
  ws = await seedWorkspace(t);
  caja = await seedAccount(t, ws);
  cat = await seedField(t, ws, { key: 'categoria', type: 'list', role: 'category', options: CATS });
  who = await seedField(t, ws, { key: 'contacto', type: 'list', role: 'contact', options: ['Súper'] });
  ncf = await seedField(t, ws, { key: 'ncf', type: 'text', role: 'reference' });
  await t.cuadra.taxes.enable(ws);
  const all = await t.cuadra.taxes.list(ws, { includeInactive: true });
  tax = Object.fromEntries(all.map((x) => [x.key, x]));
  rules = new Map(all.map((x) => [x.id, x]));
});

describe.each([1, 2, 5])('recibo de 1,000.01 en %i partes', (n) => {
  const TOTAL = 100_001;
  const amounts = n === 1 ? [TOTAL] : [...Array.from({ length: n - 1 }, (_, i) => 10_003 + i * 7_919), 0].map((a, i, all) => (i === n - 1 ? TOTAL - all.reduce((s, x) => s + x, 0) : a));

  /** Con una parte es un movimiento normal; con más, un recibo dividido. */
  const enter = async (how: 'created' | 'divided'): Promise<Transaction[]> => {
    if (how === 'created' && n > 1) return (await t.cuadra.transactions.createSplit({ ...draft(TOTAL), parts: into(...amounts) })).value.parts;
    const one = (await t.cuadra.transactions.create(draft(TOTAL))).value;
    return n === 1 ? [one] : (await t.cuadra.transactions.split(one.id, { parts: into(...amounts) })).value.parts;
  };
  const whole = () => asSum(computeTaxes('total', TOTAL, ids('itbis_18'), rules).lines);

  it.each(['created', 'divided'] as const)('%s: suma los impuestos del recibo, cada parte cuadra y el papel es uno', async (how) => {
    const parts = await enter(how);
    expect(parts.map((p) => p.amountMinor)).toEqual(amounts);
    expect(sum(parts)).toEqual(whole());
    for (const [i, p] of parts.entries()) {
      expect(p.taxes[0]!.baseMinor + p.taxes[0]!.amountMinor).toBe(p.amountMinor);
      // Todas menos la última llevan exactamente la cuenta de su tasa; la última cuadra los centavos.
      const alone = Money.sub(p.amountMinor, Money.mulDiv(p.amountMinor, 10_000, 11_800));
      if (i < n - 1) expect(p.taxes[0]!.amountMinor).toBe(alone);
      else expect(Math.abs(p.taxes[0]!.amountMinor - alone)).toBeLessThan(n);
    }
    expect((await stored(parts.map((p) => p.id))).map((r) => r.taxes)).toEqual(parts.map((p) => p.taxes));
    expect(await linked()).toEqual([[NCF, parts.map((p) => p.id).sort()]]);
    // El mes ve una sola compra: ni el ITBIS se duplica ni el comprobante sale repetido.
    const month = await t.cuadra.taxes.position(ws, '2026-06');
    expect(month.advancedMinor).toBe(whole()[tax['itbis_18']!.id]![1]);
    expect(month.doubts.map((d) => d.code)).not.toContain('voucher_repeated');
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('editando: fecha, comprobante, reparto y total', async () => {
    const parts = await enter('divided');
    const last = parts.at(-1)!;
    // El papel y la fecha son de la compra entera, se corrijan desde donde se corrijan.
    const m = await t.cuadra.transactions.update(last.id, { date: '2026-05-20', values: { [ncf.id]: { type: 'text', value: 'b01-2' } } });
    expect(m.warnings.filter((w) => w.code === 'voucher_repeated')).toEqual([]);
    expect((await stored(parts.map((p) => p.id))).map((r) => (r.values[ncf.id] as { value: string }).value)).toEqual(parts.map(() => 'B0100000002'));
    expect(await vouchers()).toMatchObject([{ number: 'B0100000002', docDate: '2026-05-20', reportMonth: '2026-05' }]);
    expect((await linked())[0]![1]).toHaveLength(n);
    expect(sum(await stored(parts.map((p) => p.id)))).toEqual(whole());
    // Otro reparto: el recibo sigue diciendo lo mismo.
    const again = (await t.cuadra.transactions.split(last.id, { parts: into(TOTAL - 45_000, 20_000, 25_000) })).value;
    expect(again.parts).toHaveLength(3);
    expect(sum(again.parts)).toEqual(whole());
    expect(await linked()).toEqual([['B0100000002', again.parts.map((p) => p.id).sort()]]);
    // Otro total: los que siguen la tasa se vuelven a calcular con él.
    const more = (await t.cuadra.transactions.split(parts[0]!.id, { amountMinor: 118_000, parts: into(59_000, 47_200, 11_800) })).value;
    expect(more.parts.map((p) => p.taxes[0]!.amountMinor)).toEqual([9_000, 7_200, 1_800]);
    // Y juntarlo deja un movimiento con todo, y el papel con él solo.
    const one = (await t.cuadra.transactions.unsplit(parts[0]!.id)).value;
    expect(asSum(one.taxes)).toEqual({ [tax['itbis_18']!.id]: [100_000, 18_000] });
    expect(await linked()).toEqual([['B0100000002', [one.id]]]);
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('anulando y restaurando desde cualquier parte', async () => {
    const parts = await enter('created');
    await t.cuadra.transactions.void(parts.at(-1)!.id, 'Devuelto');
    expect((await t.cuadra.taxes.position(ws, '2026-06')).advancedMinor).toBe(0);
    expect(await stored(parts.map((p) => p.id))).toEqual([]);
    await t.cuadra.transactions.restore(parts[0]!.id);
    expect(sum(await stored(parts.map((p) => p.id)))).toEqual(whole());
    expect(await linked()).toEqual([[NCF, parts.map((p) => p.id).sort()]]);
    // Repetirla no arrastra el comprobante y vuelve a sumar lo mismo.
    const copy = await t.cuadra.transactions.duplicate(parts[0]!.id);
    const made = 'parts' in copy ? (await t.cuadra.transactions.createSplit(copy)).value.parts : [(await t.cuadra.transactions.create(copy as TxDraft)).value];
    expect(sum(made)).toEqual(whole());
    expect(made.every((p) => p.values[ncf.id] === undefined)).toBe(true);
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });
});

describe('partes con impuestos distintos', () => {
  const mixed = async (): Promise<Transaction[]> => {
    const parts: SplitPartInput[] = [{ amountMinor: 59_000, values: inCat('Limpieza') }, { amountMinor: 41_000, values: inCat('Comida'), taxes: ids('itbis_exento') }];
    return (await t.cuadra.transactions.createSplit({ ...draft(100_000), parts })).value.parts;
  };

  it('la que trae los suyos se queda con ellos; las demás comparten los del recibo', async () => {
    const [clean, food] = await mixed();
    expect(clean!.taxes).toEqual([{ taxId: tax['itbis_18']!.id, baseMinor: 50_000, amountMinor: 9_000 }]);
    expect(food!.taxes).toEqual([{ taxId: tax['itbis_exento']!.id, baseMinor: 41_000, amountMinor: 0 }]);
  });

  it('pasar pesos de lo gravado a lo exento no grava lo exento', async () => {
    const [clean, food] = await mixed();
    const { parts } = (await t.cuadra.transactions.split(clean!.id, { parts: [{ id: clean!.id, amountMinor: 47_200 }, { id: food!.id, amountMinor: 52_800 }] })).value;
    expect(parts.map((p) => p.taxes.map((x) => [x.baseMinor, x.amountMinor]))).toEqual([[[40_000, 7_200]], [[52_800, 0]]]);
  });

  it('juntarlas conserva cada impuesto con su base', async () => {
    const [clean] = await mixed();
    const one = (await t.cuadra.transactions.unsplit(clean!.id)).value;
    expect(asSum(one.taxes)).toEqual({ [tax['itbis_18']!.id]: [50_000, 9_000], [tax['itbis_exento']!.id]: [41_000, 0] });
    expect(readBreakdown(one.amountMinor, one.taxes, rules)).toMatchObject({ vatMinor: 9_000, baseMinor: 91_000 });
  });

  it('dividir lo que ya estaba anotado diciendo qué parte es exenta', async () => {
    const one = (await t.cuadra.transactions.create(draft(118_000))).value;
    const { parts } = (await t.cuadra.transactions.split(one.id, { parts: [{ amountMinor: 59_000 }, { amountMinor: 59_000, taxes: ids('itbis_exento') }] })).value;
    expect(parts.map((p) => p.taxes.map((x) => x.amountMinor))).toEqual([[9_000], [0]]);
  });

  it('el ITBIS escrito a mano no se pierde: lo que no se apunta a una parte queda en las otras', async () => {
    const one = (await t.cuadra.transactions.create(draft(118_000, { taxes: [{ taxId: tax['itbis_18']!.id, amountMinor: 17_500 }] }))).value;
    const { parts } = (await t.cuadra.transactions.split(one.id, { parts: [{ amountMinor: 59_000, taxes: [{ taxId: tax['itbis_18']!.id, amountMinor: 5_000 }] }, { amountMinor: 59_000 }] })).value;
    expect(parts.map((p) => p.taxes[0]!.amountMinor)).toEqual([5_000, 12_500]);
  });

  it('editar los impuestos de una parte no toca las otras; cambiar el tipo pide decir cuáles van', async () => {
    const { parts } = (await t.cuadra.transactions.createSplit({ ...draft(118_000), parts: into(59_000, 59_000) })).value;
    await t.cuadra.transactions.update(parts[1]!.id, { taxes: [] });
    expect((await stored(parts.map((p) => p.id))).map((r) => r.taxes.length)).toEqual([1, 0]);
    expect(await reasonOf(t.cuadra.transactions.update(parts[1]!.id, { kind: 'income' }))).toBe('direction');
    await t.cuadra.transactions.update(parts[1]!.id, { kind: 'income', taxes: [] });
    expect((await stored(parts.map((p) => p.id))).map((r) => [r.kind, r.taxes.length])).toEqual([['income', 0], ['income', 0]]);
    expect(await vouchers()).toMatchObject([{ side: 'issued', number: NCF }]);
    expect((await linked())[0]![1]).toHaveLength(2);
  });

  it('retenciones: cada parte queda con su neto', async () => {
    const d: SplitDraft = { ...draft(103_000, { taxes: ids('itbis_18', 'ret_itbis_30', 'ret_isr_10') }), parts: into(50_000, 30_000, 23_000) };
    const { parts } = (await t.cuadra.transactions.createSplit(d)).value;
    expect(sum(parts)).toEqual(asSum(computeTaxes('total', 103_000, d.taxes!, rules).lines));
    for (const p of parts) {
      const b = readBreakdown(p.amountMinor, p.taxes, rules);
      expect(b.grossMinor - b.withheldMinor).toBe(p.amountMinor);
    }
  });
});

it('propiedad: se divida, se rehaga, se junte o se edite como se quiera, el recibo suma lo suyo', async () => {
  const next = prng(4242);
  const pick = (n: number) => Math.floor(next() * n);
  for (let k = 0; k < 14; k += 1) {
    const total = 1_000 + pick(400_000);
    const set = [ids('itbis_18'), ids('itbis_16'), ids('itbis_18', 'ret_itbis_30'), [{ ...ids('itbis_18')[0]!, amountMinor: Math.floor(total / 8) }]][k % 4]!;
    const number = `B01${String(k + 1).padStart(8, '0')}`;
    let head = (await t.cuadra.transactions.create(draft(total, { taxes: set, values: paper(number) }))).value;
    const expected = asSum(head.taxes);
    for (let step = 0; step < 5; step += 1) {
      const n = 2 + pick(4);
      const cuts = [...new Set(Array.from({ length: n - 1 }, () => 1 + pick(total - 1)))].sort((a, b) => a - b);
      const amounts = [...cuts, total].map((c, i) => c - (cuts[i - 1] ?? 0));
      const known = (await t.cuadra.transactions.splitOf(head.id))?.parts ?? [head];
      const parts = into(...amounts).map((p, i) => (next() < 0.6 && known[i] ? { ...p, id: known[i].id } : p));
      const r = amounts.length === 1 || next() < 0.2 ? [(await t.cuadra.transactions.unsplit(head.id)).value] : (await t.cuadra.transactions.split(head.id, { parts })).value.parts;
      expect(r.reduce((s, p) => s + p.amountMinor, 0)).toBe(total);
      expect(sum(r)).toEqual(expected);
      for (const p of r) expect(readBreakdown(p.amountMinor, p.taxes, rules).baseMinor).toBeGreaterThanOrEqual(0);
      expect((await linked()).find(([n]) => n === number)![1]).toEqual(r.map((p) => p.id).sort());
      head = r[0]!;
    }
  }
  expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
});
