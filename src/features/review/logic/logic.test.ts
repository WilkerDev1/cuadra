import { describe, expect, it } from 'vitest';
import type { Field, Proposal, Question } from '../../../core';
import { beforeAfter, groupProposals, reviewPeriod, type ValueCtx } from './proposals';
import { questionsText } from './questionText';

const category = { id: 'cat', label: 'Categoría', type: 'list', options: [{ id: 'food', label: 'Comida' }, { id: 'gas', label: 'Combustible' }] } as unknown as Field;
const ctx: ValueCtx = { fields: [category], date: (d) => d, t: (k) => k };
const list = (optionId: string) => ({ type: 'list' as const, optionId });

function classify(index: number, to: string, extra: Partial<Proposal> = {}): Proposal {
  return {
    index, op: 'classify', state: 'ready', reason: null, toAccountId: null, entry: null,
    movement: { id: `m${index}`, seq: index, accountId: 'a', kind: 'expense', direction: 'out', amountMinor: 100, date: `2026-11-0${index}`, description: 'x' },
    lines: [{ path: 'field:cat', old: list('food'), new: list(to) }],
    ...extra,
  };
}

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

  it('el mes sale del cierre propuesto o del último movimiento', () => {
    expect(reviewPeriod([classify(1, 'gas')], '2026-10-31', '2026-12-05')).toBe('2026-10');
    expect(reviewPeriod([classify(1, 'gas'), classify(3, 'gas')], null, '2026-12-05')).toBe('2026-11');
    expect(reviewPeriod([], null, '2026-12-05')).toBe('2026-12');
  });
});

describe('preguntas para mandar', () => {
  const m = (description: string) => ({ ...classify(1, 'gas').movement!, description });
  const q = (text: string, movements: Question['movements']) => ({ text, movements }) as Question;
  const text = { date: () => '1 nov', money: () => 'RD$1.00', more: (n: number) => `y ${n} más`, untitled: 'Sin concepto' };

  it('numera, y con varios movimientos los pone debajo', () => {
    expect(questionsText('Estudio', [q('¿Y esto?', [m('Pago J. P.')]), q('¿Son del negocio?', [m('A'), m('')])], text)).toBe(
      'Estudio\n\n1. 1 nov, RD$1.00, «Pago J. P.»: ¿Y esto?\n\n2. ¿Son del negocio?\n   1 nov, RD$1.00, «A»\n   1 nov, RD$1.00, «Sin concepto»',
    );
  });
  it('corta las listas largas y dice cuántas faltan', () => {
    expect(questionsText('E', [q('¿?', Array.from({ length: 8 }, () => m('A')))], text)).toMatch(/y 3 más$/);
  });
});
