import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Field, Proposal, Question } from '../../../core';
import { useValueCtx } from '../data';
import { beforeAfter, groupProposals, lineLabel, reviewPeriod, type ValueCtx } from './proposals';
import { questionsText } from './questionText';

const category = { id: 'cat', label: 'Categoría', type: 'list', options: [{ id: 'food', label: 'Comida' }, { id: 'gas', label: 'Combustible' }] } as unknown as Field;
const ctx: ValueCtx = { fields: [category], date: (d) => d, money: (n) => `$${n}`, t: (k, p) => (p === undefined ? k : `${k} ${Object.values(p).join(' ')}`) };
const list = (optionId: string) => ({ type: 'list' as const, optionId });

function classify(index: number, to: string, extra: Partial<Proposal> = {}): Proposal {
  return {
    index, op: 'classify', state: 'ready', reason: null, details: null, toAccountId: null, option: null, entry: null,
    movement: { id: `m${index}`, seq: index, accountId: 'a', kind: 'expense', direction: 'out', amountMinor: 100, date: `2026-11-0${index}`, description: 'x' },
    lines: [{ path: 'field:cat', old: list('food'), new: list(to) }],
    ...extra,
  };
}

// En el servidor de pruebas la llave se lee siempre apagada: aquí se pone encendida.
vi.mock('../../../ui/domain/hidden', async (original) => ({ ...(await original<object>()), useAmountsHidden: () => true }));

it('con «Esconder montos», el antes y el después tampoco enseñan cifras', () => {
  let written = '';
  const Read = () => {
    written = useValueCtx({ accounts: [], fields: [], ready: true }, { code: 'DOP', minorDigits: 2, symbol: 'RD$' }).money(123_456);
    return null;
  };
  renderToString(createElement(Read));
  expect(written).toBe('RD$••••');
});

describe('propuestas', () => {
  it('junta las que llevan al mismo valor y pone primero el grupo grande', () => {
    const groups = groupProposals([classify(1, 'food'), classify(2, 'gas'), classify(3, 'gas'), classify(4, 'gas', { op: 'void', lines: [] })], ctx);
    expect(groups.map((g) => [g.kind, g.common?.value ?? null, g.items.map((p) => p.index)])).toEqual([
      ['classify', 'Combustible', [2, 3]],
      ['classify', 'Comida', [1]],
      ['void', null, [4]],
    ]);
  });

  it('una opción que el cliente aún no tiene se lee por su nombre', () => {
    expect(beforeAfter({ path: 'field:cat', old: null, new: list('nueva'), label: 'Peajes' }, ctx)).toEqual({ before: null, after: 'Peajes' });
  });

  it('un impuesto se lee con su nombre y su cifra, nunca con su clave', () => {
    const tax = (baseMinor: number, amountMinor: number) => ({ type: 'tax' as const, baseMinor, amountMinor });
    const line = { path: 'tax:0190-aaaa', name: 'ITBIS 18 %', old: null, new: tax(100, 18) };
    expect([lineLabel(line, ctx), beforeAfter(line, ctx)]).toEqual(['ITBIS 18 %', { before: null, after: '$18' }]);
    expect(lineLabel({ path: 'tax:0190-aaaa' }, ctx)).toBe('review.path.tax');
    // Si solo cambia sobre cuánto va, se dice sobre cuánto.
    expect(beforeAfter({ ...line, old: tax(90, 18) }, ctx)).toEqual({ before: 'review.taxOver $18 $90', after: 'review.taxOver $18 $100' });
  });

  it('las fichas van juntas y las categorías renombradas, aparte', () => {
    const option = (index: number, contact: boolean) =>
      classify(index, 'gas', { op: 'option', movement: null, option: { id: `o${index}`, fieldId: 'f', label: 'Edesur', contact, isNew: false }, lines: [{ path: 'label', old: 'a', new: 'b' }] });
    expect(groupProposals([option(1, false), option(2, true), option(3, true)], ctx).map((g) => [g.kind, g.items.length])).toEqual([['contact', 2], ['option', 1]]);
    expect(beforeAfter({ path: 'contact:kind', old: 'other', new: 'supplier' }, ctx)).toEqual({ before: 'review.contactKind.other', after: 'review.contactKind.supplier' });
    expect(beforeAfter({ path: 'contact:creditLimitMinor', old: null, new: { type: 'money', amountMinor: 500 } }, ctx)).toEqual({ before: null, after: '$500' });
  });

  it('el mes sale del cierre propuesto o del último movimiento', () => {
    expect(reviewPeriod([classify(1, 'gas')], '2026-10-31', '2026-12-05')).toBe('2026-10');
    expect(reviewPeriod([classify(1, 'gas'), classify(3, 'gas')], null, '2026-12-05')).toBe('2026-11');
    expect(reviewPeriod([], null, '2026-12-05')).toBe('2026-12');
  });
});

describe('preguntas para mandar', () => {
  const m = (description: string) => ({ ...classify(1, 'gas').movement!, description });
  const q = (text: string, movements: Question['movements']) => ({ text, movements }) as Question;
  // Lo que se manda lleva las cifras, también con «Esconder montos» (aquí encendido): no toma el formato de la pantalla.
  const text = { date: () => '1 nov', currency: { code: 'DOP', minorDigits: 2 as const, symbol: 'RD$' }, more: (n: number) => `y ${n} más`, untitled: 'Sin concepto' };

  it('numera, y con varios movimientos los pone debajo', () => {
    expect(questionsText('Estudio', [q('¿Y esto?', [m('Pago J. P.')]), q('¿Son del negocio?', [m('A'), m('')])], text)).toBe(
      'Estudio\n\n1. 1 nov, RD$1.00, «Pago J. P.»: ¿Y esto?\n\n2. ¿Son del negocio?\n   1 nov, RD$1.00, «A»\n   1 nov, RD$1.00, «Sin concepto»',
    );
  });
  it('corta las listas largas y dice cuántas faltan', () => {
    expect(questionsText('E', [q('¿?', Array.from({ length: 8 }, () => m('A')))], text)).toMatch(/y 3 más$/);
  });
});
