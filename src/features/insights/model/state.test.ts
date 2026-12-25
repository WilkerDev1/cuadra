import { describe, expect, it } from 'vitest';
import {
  decodeFilter,
  encodeFilter,
  fromRecipe,
  normalizeState,
  openingState,
  parseParams,
  parsePeriodParam,
  sameState,
  toParams,
  toRecipe,
  type SummaryRecipe,
  type SummaryState,
} from './state';
import { parseViewRecipe } from '../../../core';

const FIELD = '0190a1b2-0000-7000-8000-000000000001';
const OPTION = '0190a1b2-0000-7000-8000-0000000000aa';

const rich: SummaryState = {
  period: { from: '2026-01-01', to: '2026-03-31' },
  groupBy: { by: 'field', fieldId: FIELD },
  split: { by: 'period', unit: 'month' },
  measure: 'count',
  drawing: 'road',
  path: [],
  filters: { accountIds: ['a1'], kinds: ['expense'], fields: [{ fieldId: FIELD, op: 'any_of', optionIds: [OPTION] }], text: 'café ñ' },
};

const plain = openingState({ categoryId: undefined, sells: false, today: '2026-06-15' });

describe('con qué se abre', () => {
  it('una casa pregunta en qué se le fue; un negocio, cuánto quedó', () => {
    expect(openingState({ categoryId: FIELD, sells: false, today: '2026-06-15' })).toMatchObject({ period: { preset: 'this_month' }, measure: 'out', groupBy: { by: 'field', fieldId: FIELD } });
    expect(openingState({ categoryId: FIELD, sells: true, today: '2026-06-15' }).measure).toBe('net');
  });
  it('los tres primeros días se mira el mes que acaba de terminar, contando como cuenta el espacio', () => {
    expect(openingState({ categoryId: FIELD, sells: false, today: '2026-06-03' }).period).toEqual({ preset: 'last_month' });
    expect(openingState({ categoryId: FIELD, sells: false, today: '2026-06-04' }).period).toEqual({ preset: 'this_month' });
    expect(openingState({ categoryId: FIELD, sells: false, today: '2026-06-16', monthStart: 15 }).period).toEqual({ preset: 'last_month' });
  });
  it('sin categorías, por mes', () => {
    expect(plain.groupBy).toEqual({ by: 'period', unit: 'month' });
  });
});

describe('query string', () => {
  it('ida y vuelta conserva el estado completo, con tildes en el texto', () => {
    const sp = toParams(rich, 'v1');
    const { viewId, patch } = parseParams(new URLSearchParams(sp.toString()));
    expect(viewId).toBe('v1');
    expect(sameState({ ...plain, ...patch }, rich)).toBe(true);
    expect(patch.filters?.text).toBe('café ñ');
  });

  it('solo trae lo que está presente; luego vacío = sin segunda agrupación', () => {
    const { patch } = parseParams(new URLSearchParams('vista=x&por=cuenta&luego='));
    expect(patch).toEqual({ groupBy: { by: 'account' }, split: null });
  });

  it('ignora valores inválidos sin romper', () => {
    const { patch, viewId } = parseParams(new URLSearchParams('periodo=ayer&por=nadie&medida=x&f=%%%'));
    expect(patch).toEqual({});
    expect(viewId).toBeNull();
  });

  it('por dónde se ha entrado va y vuelve, también por lo que no lleva nombre', () => {
    const inside: SummaryState = { ...rich, groupBy: null, split: null, path: [{ groupBy: { by: 'field', fieldId: FIELD }, key: OPTION }, { groupBy: { by: 'account' }, key: null }] };
    const { patch } = parseParams(new URLSearchParams(toParams(inside, null).toString()));
    expect(patch.path).toEqual(inside.path);
    expect(patch.groupBy).toBeNull();
    expect(parseParams(new URLSearchParams('dentro=mes~2026-01,campo:,x')).patch.path).toEqual([]);
  });

  it('la tabla es un modo, no una vista; con una vista abierta va aparte', () => {
    expect(parseParams(toParams(rich, null, true))).toMatchObject({ viewId: null, table: true });
    expect(parseParams(toParams(rich, 'v1', true))).toMatchObject({ viewId: 'v1', table: true });
    expect(parseParams(new URLSearchParams('vista=v1')).table).toBe(false);
  });

  it('las gráficas de antes abren el dibujo que toca', () => {
    expect(parseParams(new URLSearchParams('grafica=escalera')).patch.drawing).toBe('auto');
  });

  it('periodo: preset, rango, rango abierto e inválidos', () => {
    expect(parsePeriodParam('this_year')).toEqual({ preset: 'this_year' });
    expect(parsePeriodParam('2026-01-01..2026-01-31')).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    expect(parsePeriodParam('..2026-01-31')).toEqual({ to: '2026-01-31' });
    expect(parsePeriodParam('2026-02-30..2026-03-01')).toBeNull();
    expect(parsePeriodParam('2026-03-01..2026-01-01')).toBeNull();
    expect(parsePeriodParam('..')).toBeNull();
  });

  it('filtro en base64url: ida y vuelta, y forma inválida → null', () => {
    const f = { kinds: ['income' as const], period: { preset: 'this_month' as const } };
    expect(decodeFilter(encodeFilter(f))).toEqual(f);
    expect(encodeFilter(f)).not.toMatch(/[+/=]/);
    expect(decodeFilter(encodeFilter({ kinds: ['nope'] } as never))).toBeNull();
    expect(decodeFilter('no-es-base64-json')).toBeNull();
  });
});

describe('receta', () => {
  it('toRecipe produce una receta válida para el núcleo y vuelve igual', () => {
    const recipe = toRecipe(rich);
    const parsed = parseViewRecipe(recipe);
    expect(parsed.ok).toBe(true);
    expect(recipe.measure).toBe('both');
    expect(recipe.chart).toBe('bars');
    expect(sameState(fromRecipe(recipe), rich)).toBe(true);
  });

  it('recetas sin la clave extra se abren igual', () => {
    const base = { v: 1, kind: 'summary', filter: { period: { preset: 'this_month' } } } as const;
    const both = fromRecipe({ ...base, groupBy: { by: 'period', unit: 'month' }, measure: 'both', chart: 'bars' } as SummaryRecipe);
    expect(both).toMatchObject({ drawing: 'auto', measure: 'net', path: [] });
    const noPeriod = fromRecipe({ v: 1, kind: 'summary', filter: {}, groupBy: { by: 'kind' }, measure: 'net', chart: 'line' });
    expect(noPeriod.period).toEqual({ preset: 'all' });
  });

  it('«salidas, y solo salidas» no hace falta filtrarlo: lo que entró y lo que quedó siguen siendo verdad', () => {
    const base = { v: 1, kind: 'summary', groupBy: { by: 'account' }, chart: 'bars', filter: { period: { preset: 'this_month' }, kinds: ['expense'] } } as const;
    expect(fromRecipe({ ...base, measure: 'out' } as unknown as SummaryRecipe).filters).toEqual({});
    expect(fromRecipe({ ...base, measure: 'net' } as unknown as SummaryRecipe).filters).toEqual({ kinds: ['expense'] });
  });

  it('se guarda lo que se ve: el camino pasa a ser un filtro', () => {
    const s = { ...plain, path: [{ groupBy: { by: 'account' as const }, key: 'a1' }] };
    expect(toRecipe(s, { accountIds: ['a1'], period: s.period }).filter.accountIds).toEqual(['a1']);
  });
});

describe('normalizeState', () => {
  it('agrupación por campo inexistente → por mes, y lo avisa', () => {
    const r = normalizeState({ ...plain, groupBy: { by: 'field', fieldId: 'gone' } }, [{ id: FIELD }]);
    expect(r.state.groupBy).toEqual({ by: 'period', unit: 'month' });
    expect(r.missingFields).toEqual(['gone']);
  });

  it('mientras cargan los campos no toca nada', () => {
    const s = { ...plain, groupBy: { by: 'field' as const, fieldId: 'x' } };
    expect(normalizeState(s, undefined)).toEqual({ state: s, missingFields: [] });
  });

  it('quita la segunda agrupación repetida o de tiempo sobre tiempo', () => {
    const a = normalizeState({ ...plain, split: { by: 'period', unit: 'week' } }, []);
    expect(a.state.split).toBeNull();
    const b = normalizeState({ ...plain, groupBy: { by: 'account' }, split: { by: 'account' } }, []);
    expect(b.state.split).toBeNull();
  });

  it('un paso por un campo que ya no está corta el camino ahí', () => {
    const path = [{ groupBy: { by: 'account' as const }, key: 'a1' }, { groupBy: { by: 'field' as const, fieldId: 'gone' }, key: 'x' }];
    expect(normalizeState({ ...plain, path }, [{ id: FIELD }]).state.path).toHaveLength(1);
  });

  it('solo dentro de algo se deja de repartir', () => {
    expect(normalizeState({ ...plain, groupBy: null }, []).state.groupBy).toEqual({ by: 'period', unit: 'month' });
    expect(normalizeState({ ...plain, groupBy: null, path: [{ groupBy: { by: 'account' }, key: 'a1' }] }, []).state.groupBy).toBeNull();
  });
});
