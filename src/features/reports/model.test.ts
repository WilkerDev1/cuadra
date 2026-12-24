import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createTestCuadra } from '../../test/harness';
import { ReportPaper } from './ReportPaper';
import type { Clock, Field, SavedView } from '../../core';
import {
  MAX_GROUPS,
  amountRem,
  applyParams,
  configToParams,
  configToRecipe,
  defaultConfig,
  filterLines,
  groupableFields,
  isBig,
  isPresetId,
  joinNames,
  longestAmount,
  lowerFirst,
  chunkByMonth,
  withRunningBalances,
  presetIdOf,
  recipeForSave,
  recipeToConfig,
  sameConfig,
  shelfOf,
  toggleLimited,
  type ReportRecipe,
} from './model';

const base = (form: 'summary' | 'detailed'): ReportRecipe => ({
  v: 1,
  kind: 'report',
  form,
  filter: { period: { preset: 'this_month' } },
  sections: form === 'summary' ? ['header', 'statement', 'by_account', 'by_field', 'transfers'] : ['header', 'statement', 'by_account', 'by_field', 'transfers', 'movements'],
  groupByFieldIds: [],
  columns: [],
  includeVoided: false,
  signature: false,
});

describe('configToRecipe / recipeToConfig', () => {
  it('traduce la configuración a una receta conservando las secciones del núcleo', () => {
    const cfg = { ...defaultConfig('detailed'), period: { preset: 'last_month' as const }, accountIds: ['a1'], groupByFieldIds: ['f1', 'f2', 'f3'], includeVoided: true };
    const r = configToRecipe(cfg, base('detailed'));
    expect(r.form).toBe('detailed');
    expect(r.filter).toEqual({ period: { preset: 'last_month' }, accountIds: ['a1'] });
    expect(r.groupByFieldIds).toEqual(['f1', 'f2']);
    expect(r.includeVoided).toBe(true);
    expect(r.sections).toContain('movements');
  });

  it('sin cuentas elegidas no escribe accountIds (entran todas)', () => {
    const r = configToRecipe(defaultConfig('summary'), base('summary'));
    expect(r.filter).toEqual({ period: { preset: 'this_month' } });
  });

  it('conserva los filtros que la pantalla no edita', () => {
    const origin: ReportRecipe = { ...base('summary'), filter: { period: { preset: 'this_year' }, text: 'cemento', kinds: ['expense'] } };
    const cfg = recipeToConfig(origin);
    expect(cfg.rest).toEqual({ text: 'cemento', kinds: ['expense'] });
    expect(configToRecipe(cfg, base('summary')).filter).toEqual({ text: 'cemento', kinds: ['expense'], period: { preset: 'this_year' } });
  });

  it('una receta custom con movimientos se lee como detallada', () => {
    const custom: ReportRecipe = { ...base('detailed'), form: 'custom' };
    expect(recipeToConfig(custom).form).toBe('detailed');
    expect(recipeToConfig({ ...custom, sections: ['header', 'statement'] }).form).toBe('summary');
  });

  it('recipeForSave conserva las columnas de la vista de origen', () => {
    const origin: ReportRecipe = { ...base('detailed'), columns: ['date', 'amount'] };
    const saved = recipeForSave(recipeToConfig(origin), base('detailed'), origin);
    expect(saved.columns).toEqual(['date', 'amount']);
  });
});

describe('query string', () => {
  const b = defaultConfig('summary');

  it('sin cambios la URL queda vacía', () => {
    expect(configToParams(b, b).toString()).toBe('');
  });

  it('ida y vuelta de todos los campos', () => {
    const cfg = {
      ...b,
      form: 'detailed' as const,
      period: { from: '2026-01-01', to: '2026-03-31' },
      accountIds: ['a', 'b'],
      groupByFieldIds: ['f1'],
      includeVoided: true,
      signature: true,
    };
    const params = configToParams(cfg, b);
    expect(applyParams(b, new URLSearchParams(params.toString()))).toEqual(cfg);
  });

  it('un preset de periodo reemplaza el rango y los valores inválidos se ignoran', () => {
    const p = new URLSearchParams('periodo=nope&desde=2026-13-40&forma=x&agrupar=a,b,c');
    const cfg = applyParams(b, p);
    expect(cfg.period).toEqual(b.period);
    expect(cfg.form).toBe('summary');
    expect(cfg.groupByFieldIds).toHaveLength(MAX_GROUPS);
    expect(applyParams(b, new URLSearchParams('periodo=last_year')).period).toEqual({ preset: 'last_year' });
  });

  it('desactivar algo que la vista tenía activo se escribe como 0', () => {
    const view = { ...b, includeVoided: true };
    const off = { ...view, includeVoided: false };
    const params = configToParams(off, view);
    expect(params.get('anulados')).toBe('0');
    expect(applyParams(view, params).includeVoided).toBe(false);
  });

  it('sameConfig ignora el resto del filtro', () => {
    expect(sameConfig(b, { ...b, rest: { text: 'x' } })).toBe(true);
    expect(sameConfig(b, { ...b, signature: true })).toBe(false);
  });
});

describe('piezas', () => {
  it('toggleLimited respeta el tope', () => {
    expect(toggleLimited([], 'a', 2)).toEqual(['a']);
    expect(toggleLimited(['a', 'b'], 'c', 2)).toEqual(['a', 'b']);
    expect(toggleLimited(['a', 'b'], 'a', 2)).toEqual(['b']);
  });

  it('presets de ruta', () => {
    expect(isPresetId('resumido')).toBe(true);
    expect(isPresetId('01a2')).toBe(false);
    expect(isPresetId(undefined)).toBe(false);
    expect(presetIdOf('detailed')).toBe('detallado');
  });

  it('solo se agrupa por listas activas, en su orden', () => {
    const f = (id: string, type: Field['type'], active: boolean, sortOrder: number) => ({ id, type, active, sortOrder }) as Field;
    expect(groupableFields([f('b', 'list', true, 2), f('x', 'text', true, 0), f('c', 'list', false, 1), f('a', 'list', true, 1)]).map((x) => x.id)).toEqual(['a', 'b']);
  });

  it('el filtro de periodo no se repite en la cabecera', () => {
    expect(filterLines(['Periodo: Este mes', 'Cuenta: Caja'])).toEqual(['Cuenta: Caja']);
  });

  it('une nombres con «y»', () => {
    expect(joinNames([])).toBe('');
    expect(joinNames(['Categoría'])).toBe('Categoría');
    expect(joinNames(['Categoría', 'Centro'])).toBe('Categoría y Centro');
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B y C');
  });
});

describe('lowerFirst', () => {
  it('baja la inicial y respeta siglas', () => {
    expect(lowerFirst('Categoría')).toBe('categoría');
    expect(lowerFirst('CxC')).toBe('CxC');
    expect(lowerFirst('')).toBe('');
    expect(lowerFirst('centro de costo')).toBe('centro de costo');
  });
});

describe('chunkByMonth', () => {
  it('agrupa filas consecutivas por mes', () => {
    const rows = [{ date: '2026-01-03' }, { date: '2026-01-20' }, { date: '2026-02-01' }];
    const parts = chunkByMonth(rows);
    expect(parts.map((p) => [p.month, p.rows.length])).toEqual([
      ['2026-01', 2],
      ['2026-02', 1],
    ]);
  });
});

describe('withRunningBalances', () => {
  const row = (accountId: string, direction: 'in' | 'out', amountMinor: number) => ({ accountId, direction, amountMinor, runningMinor: null as number | null });
  const lines = [
    { account: { id: 'a' }, periodOpeningMinor: 1000, closingMinor: 1500 },
    { account: { id: 'b' }, periodOpeningMinor: 0, closingMinor: 200 },
  ];
  it('calcula el saldo de cada cuenta por separado', () => {
    const out = withRunningBalances([row('a', 'in', 700), row('b', 'in', 200), row('a', 'out', 200)], lines);
    expect(out?.map((r) => r.runningMinor)).toEqual([1700, 200, 1500]);
  });
  it('no inventa saldo si no cuadra con el saldo final', () => {
    expect(withRunningBalances([row('a', 'in', 100), row('b', 'in', 200)], lines)).toBeNull();
  });
  it('respeta el saldo que ya dio el núcleo', () => {
    expect(withRunningBalances([{ ...row('a', 'in', 500), runningMinor: 1500 }], lines)).toBeNull();
  });
});

describe('el estante', () => {
  const clock: Clock = { now: () => new Date('2026-12-24T12:00:00Z'), today: () => '2026-12-24' };
  const paths = (filter: ReportRecipe['filter']) => {
    const view = { id: 'v1', name: 'Diciembre', recipe: { ...base('summary'), filter } } as SavedView<'report'>;
    return shelfOf([view], (form, period) => ({ ...base(form), filter: { period } }), clock).map((p) => p.path);
  };

  it('lo guardado con los dos días de este mes ocupa el sitio del de «este mes»', () => {
    expect(paths({ period: { from: '2026-12-01', to: '2026-12-31' } })).toEqual(['v1', 'resumido?periodo=last_month', 'detallado', 'resumido?periodo=this_year']);
  });

  it('con algo dejado fuera es otro papel y los de siempre se quedan', () => {
    expect(paths({ period: { preset: 'this_month' }, accountIds: ['a1'] })).toContain('resumido');
  });
});

describe('el ancho de las cifras', () => {
  it('cuenta los caracteres de la más larga, con sus paréntesis', () => {
    expect(longestAmount([100, 99_950], 2)).toBe('999.50'.length);
    expect(longestAmount([100, -123_456_789_012], 2)).toBe('(1,234,567,890.12)'.length);
  });

  it('da sitio a la cifra y avisa de cuándo escribir más pequeño', () => {
    expect(amountRem(5, false)).toBe(4.5);
    expect(amountRem(18, true)).toBeGreaterThan(amountRem(13, false));
    expect([isBig(13), isBig(14)]).toEqual([false, true]);
  });
});

describe('la hoja del informe', () => {
  it('cuenta y lista hasta hoy; lo ya fechado va en una línea aparte', async () => {
    const h = await createTestCuadra();
    const c = h.cuadra;
    const { value: ws } = await c.workspaces.create({ name: 'Casa' });
    const accountId = (await c.accounts.create({ workspaceId: ws.id, name: 'Caja', type: 'cash' })).value.id;
    await c.transactions.create({ accountId, kind: 'income', amountMinor: 100_000, date: '2026-06-01', description: 'Venta' });
    await c.transactions.create({ accountId, kind: 'expense', amountMinor: 700, date: '2026-07-20', description: 'Luz' });
    const doc = await c.reports.build(ws.id, c.reports.preset('detailed', { preset: 'all' }));
    const html = renderToString(createElement(ReportPaper, { doc, title: 'Informe' })).replace(/<[^>]*>/g, ' ').replace(/ +(?=[.,\d])|(?<=[.,]) +/g, '');
    await h.driver.close();
    expect(html).toContain('1,000.00');
    expect(html).not.toContain('Luz');
    expect(html).toMatch(/Con lo ya fechado\s+RD\$\s*993\.00/);
  });
});

describe('el papel sin movimientos', () => {
  const paint = async (opening: number) => {
    const h = await createTestCuadra();
    const ws = (await h.cuadra.workspaces.create({ name: 'Casa' })).value;
    await h.cuadra.accounts.create({ workspaceId: ws.id, name: 'Caja', type: 'cash', opening: { amountMinor: opening, direction: 'in', date: '2026-05-01' } });
    const doc = await h.cuadra.reports.build(ws.id, h.cuadra.reports.preset('summary', { preset: 'this_month' }));
    const html = renderToString(createElement(ReportPaper, { doc, title: 'Informe' }));
    await h.driver.close();
    return html;
  };

  it('con cuentas en cero enseña la tabla sin renglones', async () => {
    expect(await paint(0)).toContain('Sin movimientos');
  });

  it('un saldo que ya venía sí se cuenta', async () => {
    expect(await paint(5_000)).not.toContain('Sin movimientos');
  });
});

