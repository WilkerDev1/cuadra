import { describe, expect, it } from 'vitest';
import type { FieldOption } from '../../../core';
import { t } from '../../../i18n';
import { booksKit, expense } from '../../../test/booksKit';
import { defaultMergeTarget, mergeCandidates, mergePreview } from './merge';

const opt = (id: string, label: string, active = true): FieldOption => ({
  id,
  fieldId: 'f',
  key: id,
  label,
  color: null,
  appliesTo: 'both',
  sortOrder: 0,
  active,
  mergedIntoId: null,
});

describe('mergeCandidates', () => {
  const options = [opt('a', 'Varios'), opt('b', 'Otros gastos'), opt('c', 'Viejo', false)];
  it('excluye el origen y las inactivas', () => {
    expect(mergeCandidates(options, 'a').map((o) => o.id)).toEqual(['b']);
  });
});

describe('defaultMergeTarget', () => {
  const candidates = [opt('b', 'Otros gastos'), opt('c', 'Electricidad')];
  it('propone la parecida si es candidata', () => {
    expect(defaultMergeTarget(candidates, [opt('c', 'Electricidad')])).toBe('c');
  });
  it('ignora parecidas que no son candidatas', () => {
    expect(defaultMergeTarget(candidates, [opt('z', 'Otra')])).toBe('b');
  });
  it('sin candidatas no hay destino', () => {
    expect(defaultMergeTarget([], [])).toBeNull();
  });
});

describe('mergePreview', () => {
  it('cuenta antes lo mismo que la fusión dice después, con lo cerrado y los anulados aparte', async () => {
    const k = await booksKit();
    const [from, to] = (await k.cuadra.fields.list(k.ws)).find((f) => f.id === k.categoryField)!.options.filter((o) => o.active);
    if (from === undefined || to === undefined) throw new Error('la plantilla ya no trae dos categorías');
    const key = Object.keys(k.cat).find((name) => k.cat[name] === from.id)!;
    expect(await mergePreview(k.cuadra, k.ws, from)).toEqual({ moved: 0, kept: 0 });

    await expense(k, 1_000, key, { date: '2026-05-10' });
    await expense(k, 2_000, key, { date: '2026-05-31' });
    await expense(k, 3_000, key, { date: '2026-06-01' });
    await k.cuadra.transactions.void(await expense(k, 4_000, key, { date: '2026-06-02' }), 'prueba');
    expect(await mergePreview(k.cuadra, k.ws, from)).toEqual({ moved: 4, kept: 0 });

    await k.cuadra.closings.close(k.ws, { throughDate: '2026-05-31' });
    const before = await mergePreview(k.cuadra, k.ws, from);
    expect(before).toEqual({ moved: 2, kept: 2 });
    const { value } = await k.cuadra.fields.mergeOptions(from.id, to.id);
    expect({ moved: value.movedCount, kept: value.keptCount }).toEqual(before);
    await k.driver.close();
  });
  it('el aviso no dice que no había movimientos si quedaron en un periodo cerrado', () => {
    expect(t('settings.merge.doneKept', { n: 0, kept: 1, from: 'A', to: 'B' })).toBe('«A» fusionada en «B». 1 de un periodo cerrado conserva su nombre.');
    expect(t('settings.merge.doneKept', { n: 3, kept: 2, from: 'A', to: 'B' })).toBe('Pasaron 3 movimientos de «A» a «B». 2 de periodos cerrados conservan su nombre.');
  });
});
