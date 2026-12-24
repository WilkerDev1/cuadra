import { describe, expect, it } from 'vitest';
import type { AttentionGroup, AttentionLine } from '../../../app/data/attention';
import type { AttentionItem } from '../../../core';
import { arrange, inPlace, isAnswer, isWorthTotalling, resolvedBetween, sendOff } from './pending';

const line = (id: string, group: AttentionGroup, patch: Partial<AttentionLine> = {}): AttentionLine =>
  ({ id, group, side: null, minor: 100, items: [{ key: id } as AttentionItem], ...patch }) as AttentionLine;
const ids = (lines: readonly AttentionLine[]) => lines.map((l) => l.id);

describe('cómo se coloca lo pendiente', () => {
  const lines = [line('roto', 'first'), line('julio', 'late', { side: 'in' }), line('basura', 'late', { side: 'out' }), line('luz', 'today', { side: 'out' }), line('respaldo', 'whenever')];

  it('lo primero va solo, y ningún grupo lo repite; lo que no apura va aparte', () => {
    const { first, groups, chores } = arrange(lines, null);
    expect(first?.id).toBe('julio');
    expect(groups.map((g) => [g.id, ids(g.rows), ids(g.all)])).toEqual([['late', ['basura'], ['julio', 'basura']], ['today', ['luz'], ['luz']]]);
    expect(ids(chores)).toEqual(['respaldo']);
  });

  it('por cobrar o por pagar deja solo lo que suma esa cifra', () => {
    const { first, groups, chores } = arrange(lines, 'out');
    expect([first?.id, groups.flatMap((g) => ids(g.rows)), chores]).toEqual(['basura', ['luz'], []]);
  });

  it('sin nada con día no hay «lo primero»: una tarea del libro no manda', () => {
    expect(arrange([line('respaldo', 'whenever')], null)).toMatchObject({ first: null, groups: [] });
  });

  it('se suma un lado desde la segunda cosa: con una, la cifra ya está a la vista', () => {
    expect(isWorthTotalling(lines)).toBe(true);
    expect(isWorthTotalling(lines.slice(0, 3))).toBe(false);
  });
});

describe('lo que se acaba de resolver', () => {
  const [a, b, c] = [line('a', 'late'), line('b', 'late'), line('c', 'today')];

  it('es lo que ya no pide nada, no lo que se pospuso', () => {
    expect(ids(resolvedBetween([a, b, c], [b], [c]))).toEqual(['a']);
  });

  it('un grupo que se separa, o un fijo al que le queda otra fecha, no está hecho', () => {
    const many = line('many:x', 'late', { items: [{ key: 'a' }, { key: 'b' }] as AttentionItem[] });
    expect(resolvedBetween([many], [b], [])).toEqual([]);
    expect(ids(resolvedBetween([many], [c], []))).toEqual(['many:x']);
  });

  it('se queda en su sitio mientras se va', () => {
    expect(ids(inPlace([a, c], [b], [a, b, c]))).toEqual(['a', 'b', 'c']);
    expect(ids(inPlace([b, c], [a], [a, b, c]))).toEqual(['a', 'b', 'c']);
    expect(ids(inPlace([], [a, b], [a, b]))).toEqual(['a', 'b']);
  });

  it('al irse deja lo demás donde estaba', () => {
    const shown = { lines: inPlace([a, c], [b], [a, b, c]), done: [b] };
    expect(sendOff(shown, shown)).toEqual({ lines: [a, c], done: [] });
  });

  it('si la lista cambió mientras se iba, la de antes no trae de vuelta lo que se pospuso', () => {
    const asked = { lines: inPlace([a, c], [b], [a, b, c]), done: [b] };
    const now = { lines: [a], done: [] };
    expect(sendOff(now, asked)).toBe(now);
  });
});

it('solo contestar da algo por hecho: omitir, cambiar la fecha o perdonar quitan la fila sin marca', () => {
  for (const reason of ['schedules.post', 'schedules.postMany', 'invoices.collect', 'debts.addPayment', 'cash.count', 'closings.close', 'backup.markVerified']) expect(isAnswer(reason), reason).toBe(true);
  for (const reason of ['schedules.skip', 'schedules.update', 'debts.update', 'debts.settle', 'transactions.update', 'tx.update', 'attention.snooze', 'schedules.undo']) expect(isAnswer(reason), reason).toBe(false);
});
