import { describe, expect, it } from 'vitest';
import { bulkSearch, readBulkSearch } from './bulk';

const round = (search: string) => readBulkSearch(new URLSearchParams(search));

describe('lo marcado viaja en la dirección', () => {
  it('unas filas', () => {
    expect(round(bulkSearch({ ids: ['a', 'b'] }, { fieldId: 'cat' }))).toEqual({ select: { ids: ['a', 'b'] }, what: { fieldId: 'cat' } });
  });
  it('todo el filtro menos alguna', () => {
    const filter = { period: { preset: 'this_year' as const }, text: 'hielo', accountIds: ['c1'] };
    expect(round(bulkSearch({ filter, except: ['x'] }))).toEqual({ select: { filter, except: ['x'] }, what: null });
  });
  it('un filtro sin periodo es todo el tiempo, no el mes en curso', () => {
    expect(round(bulkSearch({ filter: { batchId: 'l1' }, except: [] }))).toEqual({ select: { filter: { batchId: 'l1', period: { preset: 'all' } } }, what: null });
  });
  it('y con qué se hace, en palabras que se leen', () => {
    for (const [op, word] of [['date', 'fecha'], ['account', 'cuenta'], ['taxes', 'impuestos'], ['void', 'anular']] as const) {
      const search = bulkSearch({ ids: ['a'] }, op);
      expect(search).toBe(`?mov=a&campo=${word}`);
      expect(round(search).what).toBe(op);
    }
  });
});
