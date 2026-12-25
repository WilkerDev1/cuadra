// Los conceptos de costumbre y los impuestos de siempre, contra la forma de antes (la que leía todo el libro y lo
// ordenaba en cada llamada), en libros al azar: lo mismo y en el mismo orden.
import { afterEach, describe, expect, it } from 'vitest';
import { randomBook, type RandomBook } from '../../test/randomBook';
import type { Habit } from '../autofill';
import { taxDefaultsOf, usualTaxes, type TaxDefaults, type TaxHint } from '../tax-defaults';
import type { Direction, Id } from '../types';
import { lastValuesOf, loadHabits, MAX_HABITS } from './habits';
import { receiptHeadSql } from './receipts';
import { LEARNED_FROM, loadTaxDefaults, loadTaxes } from './taxes';

let h: RandomBook | undefined;
afterEach(async () => {
  await h?.driver.close();
  h = undefined;
});

async function habitsBefore(b: RandomBook, ws: Id): Promise<Habit[]> {
  const rows = await b.driver.all<{ id: string; description: string; uses: number; kind: 'income' | 'expense'; account_id: string; last: string }>(
    `SELECT id, description, uses, kind, account_id, date || recorded_at AS last FROM (
       SELECT t.id, t.description, t.date, t.recorded_at, t.kind, t.account_id,
         COUNT(*) OVER (PARTITION BY t.kind, lower(t.description)) AS uses,
         ROW_NUMBER() OVER (PARTITION BY t.kind, lower(t.description) ORDER BY t.date DESC, t.recorded_at DESC, t.id DESC) AS rn
       FROM transactions t
       WHERE t.workspace_id = ? AND t.status = 'active' AND t.kind IN ('income', 'expense') AND ${receiptHeadSql('t')}
     ) WHERE rn = 1 ORDER BY uses DESC, date DESC, recorded_at DESC, id DESC LIMIT ?`,
    [ws, MAX_HABITS],
  );
  const values = await lastValuesOf(b.driver, rows.map((r) => r.id));
  return rows.map((r) => ({ description: r.description, uses: Number(r.uses), kind: r.kind, accountId: r.account_id, lastValues: values.get(r.id) ?? {}, last: r.last }));
}

const used = (role: string): string =>
  `(SELECT COALESCE(o.merged_into_id, o.id) FROM transaction_field_values v JOIN fields f ON f.id = v.field_id AND f.role = '${role}'
     JOIN field_options o ON o.id = v.value_option_id WHERE v.transaction_id = t.id ORDER BY f.sort_order LIMIT 1)`;

/** Los impuestos de siempre sin recortar por lo preguntado: cada respuesta recortada tiene que coincidir con esta. */
async function taxDefaultsBefore(b: RandomBook, ws: Id): Promise<TaxDefaults> {
  const taxes = new Map((await loadTaxes(b.driver, ws)).map((t) => [t.id, t]));
  const rows = await b.driver.all<{ what: 'own' | 'last'; direction: Direction; category: Id | null; contact: Id | null; taxes: string }>(
    `WITH m AS (
       SELECT t.id, t.direction, ${used('category')} AS category, ${used('contact')} AS contact, t.date || t.recorded_at || t.id AS at
       FROM (SELECT id, direction, date, recorded_at FROM transactions WHERE workspace_id = :ws AND status = 'active' AND kind IN ('income', 'expense')
         ORDER BY date DESC, recorded_at DESC, id DESC LIMIT ${LEARNED_FROM}) t
       WHERE NOT EXISTS (SELECT 1 FROM debt_entries e WHERE e.transaction_id = t.id AND e.voided_at IS NULL AND e.kind = 'payment')
     ), l AS (SELECT id, direction, category, contact, MAX(at) AS at FROM m WHERE COALESCE(category, contact) IS NOT NULL GROUP BY direction, category, contact)
     SELECT 'last' AS what, l.direction, l.category, l.contact, (SELECT json_group_array(x.tax_id) FROM transaction_taxes x WHERE x.transaction_id = l.id) AS taxes, l.at FROM l
     UNION ALL
     SELECT 'own', o.direction, o.option_id, NULL, json_group_array(o.tax_id), '' FROM taxes k JOIN option_taxes o ON o.tax_id = k.id WHERE k.workspace_id = :ws GROUP BY o.direction, o.option_id
     ORDER BY at DESC`,
    { ws },
  );
  const read = (what: 'own' | 'last') => rows.filter((r) => r.what === what).map((r) => ({ ...r, optionId: r.category!, taxIds: JSON.parse(r.taxes) as Id[] }));
  return taxDefaultsOf(taxes, read('own'), read('last'));
}

/** Cada pregunta posible: cada categoría y persona (también las fusionadas y desactivadas) y sin ellas. */
function everyHint(b: RandomBook, extra: readonly Id[] = []): TaxHint[] {
  const hints: TaxHint[] = [];
  for (const direction of ['in', 'out'] as const) {
    for (const categoryOptionId of [null, ...b.categories, ...extra]) {
      for (const contactId of [null, ...b.contacts]) hints.push({ direction, date: '2026-02-01', categoryOptionId, contactId });
    }
  }
  return hints;
}

async function sameTaxes(b: RandomBook, ws: Id, extra: readonly Id[] = []): Promise<number> {
  const taxes = new Map((await loadTaxes(b.driver, ws)).map((t) => [t.id, t]));
  const before = await taxDefaultsBefore(b, ws);
  const whole = await loadTaxDefaults(b.driver, taxes, ws);
  expect(whole).toEqual(before);
  const hints = everyHint(b, extra);
  let answered = 0;
  // De una en una, como pregunta quien anota, y todas juntas, como los fijos.
  const all = await loadTaxDefaults(b.driver, taxes, ws, hints);
  for (const hint of hints) {
    const expected = usualTaxes(before, hint);
    if (expected.length > 0) answered += 1;
    expect([hint, usualTaxes(all, hint)]).toEqual([hint, expected]);
    const one = await loadTaxDefaults(b.driver, taxes, ws, [hint]);
    expect([hint, usualTaxes(one, hint)]).toEqual([hint, expected]);
  }
  return answered;
}

describe('los conceptos de costumbre', () => {
  it.each([1, 2, 3, 4, 5, 6])('salen igual y en el mismo orden (semilla %i)', async (seed) => {
    h = await randomBook({ seed, movements: 500 });
    for (const ws of [h.ws, h.other, h.archived]) expect(await loadHabits(h.driver, ws)).toEqual(await habitsBefore(h, ws));
    expect((await loadHabits(h.driver, h.ws)).some((x) => x.uses > 3)).toBe(true);
  });

  it('cuando hay más de los que se guardan, se quedan los mismos', async () => {
    h = await randomBook({ seed: 7, movements: 4_000, unique: 0.9 });
    const habits = await loadHabits(h.driver, h.ws);
    expect(habits).toHaveLength(MAX_HABITS);
    expect(habits).toEqual(await habitsBefore(h, h.ws));
  }, 60_000);
});

describe('los impuestos de siempre', () => {
  it.each([11, 12, 13])('contestan lo mismo pregunta por pregunta (semilla %i)', async (seed) => {
    h = await randomBook({ seed, movements: 300 });
    expect(await sameTaxes(h, h.ws)).toBeGreaterThan(20);
  }, 60_000);

  it('con más movimientos de los que se miran, los viejos siguen sin contar', async () => {
    h = await randomBook({ seed: 21, movements: LEARNED_FROM + 10_000, days: 90 });
    const seen = await h.driver.get<{ n: number }>("SELECT COUNT(*) AS n FROM transactions WHERE workspace_id = ? AND status = 'active' AND kind IN ('income', 'expense')", [h.ws]);
    expect(Number(seen!.n)).toBeGreaterThan(LEARNED_FROM);
    // Una categoría que solo se usó antes de lo que se mira.
    const old = (await h.cuadra.fields.addOption(h.categoryField, { label: 'De hace años' })).value.id;
    await h.cuadra.transactions.create({ accountId: h.accounts[0]!, kind: 'expense', amountMinor: 500, date: '2020-01-01', description: 'Vieja', values: { [h.categoryField]: { type: 'list', optionId: old } }, taxes: [{ taxId: h.taxes[0]! }] });
    await sameTaxes(h, h.ws, [old]);
    const taxes = new Map((await loadTaxes(h.driver, h.ws)).map((t) => [t.id, t]));
    const hint: TaxHint = { direction: 'out', date: '2026-02-01', categoryOptionId: old };
    expect(usualTaxes(await loadTaxDefaults(h.driver, taxes, h.ws, [hint]), hint)).toEqual([]);
  }, 120_000);
});
