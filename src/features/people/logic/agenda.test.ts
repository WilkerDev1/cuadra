import { describe, expect, it } from 'vitest';
import { DUE_WHEN, type ContactSummary, type DueWhen, type NextInstallment } from '../../../core';
import { outlookOf, type OpenCharge } from '../../../core/people';
import { t } from '../../../i18n';
import { peopleRows, peopleSheet } from '../components/PeopleTable';
import { agendaOf, bandParts, habitLines, partText, peopleView } from './agenda';

const TODAY = '2026-12-23';
const money = (n: number) => `RD$${n}`;
const charge = (name: string, side: 'owed' | 'owe', amountMinor: number, dueDate: string | null, loose = false): OpenCharge => ({ side, contactId: loose ? null : name, debtId: `d-${name}`, name, dueDate, amountMinor });
const contact = (name: string, b: Partial<ContactSummary> = {}): ContactSummary =>
  ({ id: name, name, active: true, phone: '', taxId: null, owedMinor: 0, oweMinor: 0, owedCreditMinor: 0, oweCreditMinor: 0, owedOverdueMinor: 0, oweOverdueMinor: 0, nextDueDate: null, lastDate: null, movementCount: 1, ...b }) as ContactSummary;

const quota: NextInstallment = { debtId: 'd-Nevera', scheduleId: 's', date: '2027-01-05', amountMinor: 80 };
const outlook = outlookOf(
  [
    charge('Ana', 'owed', 300, '2026-12-20'),
    charge('Ana', 'owed', 200, '2027-02-01'),
    charge('Beto', 'owed', 100, '2026-12-25'),
    charge('Beto', 'owe', 900, '2026-12-10'),
    charge('Nevera', 'owe', 2000, null, true),
  ],
  [quota],
  TODAY,
);
const items = ['Ana', 'Beto', 'Caro'].map((n) => contact(n));
const NONE = { side: null, when: null };
const shape = (v: ReturnType<typeof peopleView>) => v.sections.map((s) => [s.id, s.rows.map((r) => [r.name, r.side, r.minor])]);

describe('la lista de Personas', () => {
  it('sin filtro, cada quien una vez, donde más urge y con todo lo de ese lado', () => {
    const view = peopleView(items, outlook, NONE);
    expect(shape(view)).toEqual([
      ['overdue', [['Beto', 'owe', 900], ['Ana', 'owed', 500]]],
      ['later', [['Nevera', 'owe', 2000]]],
    ]);
    // Lo del otro lado se dice en su misma fila.
    expect(view.sections[0]!.rows[0]).toMatchObject({ otherMinor: 100 });
    expect(view.clear.map((c) => c.name)).toEqual(['Caro']);
  });

  it('con un lado o una parte, las filas suman justo la cifra tocada', () => {
    const sum = (side: 'owed' | 'owe', when: DueWhen | null) => peopleView(items, outlook, { side, when }).sections.flatMap((s) => s.rows).reduce((n, r) => n + r.minor, 0);
    for (const side of ['owed', 'owe'] as const) {
      expect(sum(side, null)).toBe(outlook[side].totalMinor);
      expect(peopleView(items, outlook, { side, when: null }).clear).toEqual([]);
      for (const when of DUE_WHEN) expect(sum(side, when)).toBe(outlook[side].when[when]);
    }
  });

  it('quien sale en dos partes tiene dos filas distintas', () => {
    const ids = peopleView(items, outlook, { side: 'owed', when: null }).sections.flatMap((s) => s.rows.map((r) => r.id));
    expect(ids).toEqual(['Ana', 'Beto', 'Ana:later']);
  });

  it('al buscar, manda lo que encontró el núcleo; la deuda suelta, por su nombre', () => {
    // El núcleo encontró a Ana por su teléfono: su nombre no lleva lo escrito.
    expect(shape(peopleView([items[0]!], outlook, NONE, '809'))).toEqual([['overdue', [['Ana', 'owed', 500]]]]);
    expect(shape(peopleView([], outlook, NONE, 'never'))).toEqual([['later', [['Nevera', 'owe', 2000]]]]);
    expect(peopleView([], outlook, NONE, 'zzz').sections).toEqual([]);
  });

  it('dice la fecha o, a plazos, la cuota y las que van después', () => {
    expect(partText(outlook.owed.parts[0]!, TODAY, money, t)).toBe('Venció hace 3 días');
    expect(outlook.owe.parts.slice(-2).map((p) => partText(p, TODAY, money, t))).toEqual(['Cuota de RD$80 el 5 ene', 'Cuotas de RD$80 después del 5 ene']);
  });
});

describe('la cabecera y lo que toca', () => {
  it('cada lado se reparte en sus partes, y las partes en trozos que suman lo mismo', () => {
    const parts = bandParts(outlook.owed, t, (p) => p.name);
    expect(parts.map((p) => [p.id, p.tone, p.minor])).toEqual([['overdue', 'late', 300], ['soon', 'now', 100], ['later', 'next', 200]]);
    for (const p of parts) expect(p.pieces.reduce((n, x) => n + x.minor, 0)).toBe(p.minor);
  });

  it('los trozos que no se distinguirían van juntos y sin cara', () => {
    const many = outlookOf([charge('Ana', 'owed', 9000, null), ...Array.from({ length: 40 }, (_, i) => charge(`p${i}`, 'owed', 10, null))], [], TODAY);
    expect(bandParts(many.owed, t, (p) => p.name)[0]!.pieces).toEqual([{ id: 'Ana', minor: 9000, mark: 'Ana' }, { id: 'rest', minor: 400 }]);
  });

  it('lo que tiene día sale en orden, y a plazos sale la cuota y no la deuda entera', () => {
    expect(agendaOf(outlook).map((a) => [a.date, a.part.name, a.minor, a.when])).toEqual([
      ['2026-12-10', 'Beto', 900, 'overdue'],
      ['2026-12-20', 'Ana', 300, 'overdue'],
      ['2026-12-25', 'Beto', 100, 'soon'],
      ['2027-01-05', 'Nevera', 80, 'later'],
      ['2027-02-01', 'Ana', 200, 'later'],
    ]);
  });

  it('la costumbre se dice solo si la hay, y avisa cuando se está tardando', () => {
    type Habits = Parameters<typeof habitLines>[0];
    expect(habitLines({ rhythm: null, delay: null } as Habits, t)).toEqual([]);
    const lines = habitLines({ rhythm: { way: 'in', everyDays: 15, sinceDays: 40, late: true }, delay: { way: 'in', days: -2 } } as Habits, t);
    expect(lines.map((l) => [l.id, l.warn])).toEqual([['every', undefined], ['late', true], ['delay', undefined]]);
    expect(lines[0]!.text).toContain('15');
  });
});

describe('la tabla de quien lleva la contabilidad', () => {
  const list = { items: [contact('Ana', { owedMinor: 500, owedOverdueMinor: 300 })], unnamed: contact('', { oweMinor: 2000 }) };

  it('entera lleva el renglón de las deudas sin persona; buscando, no', () => {
    expect(peopleRows(list, true).map((r) => [r.name, r.owed, r.owe])).toEqual([['Ana', 500, 0], ['Deudas sin persona', 0, 2000]]);
    expect(peopleRows(list, false)).toHaveLength(1);
  });

  it('lo que se exporta tiene una celda por columna y el mismo dinero', () => {
    const sheet = peopleSheet(list, undefined);
    expect(sheet.rows.every((r) => r.length === sheet.columns.length)).toBe(true);
    expect(sheet.rows[0]![sheet.columns.findIndex((c) => c.key === 'owedLate')]).toBe(300);
  });
});
