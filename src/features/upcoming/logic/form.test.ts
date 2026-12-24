import { describe, expect, it } from 'vitest';
import type { ScheduleView } from '../../../core';
import { askOf, commonFor, createInput, draftOfIdea, draftOfSchedule, emptyFixed, fixedErrors, newFixedPath, patchInput, undoPatch } from './form';

const TODAY = '2026-06-10';
const text = (minor: number) => (minor / 100).toFixed(2);
const RENT = {
  id: 's1', workspaceId: 'w', kind: 'expense', description: 'Alquiler', amountMinor: 1_500_000, amountIsEstimate: false, accountId: 'banco', toAccountId: null, debtId: null,
  mode: 'confirm', notes: '', values: { cat: { type: 'list', optionId: 'casa' } }, next: { date: '2026-06-30', dueDate: '2026-06-30' },
  rule: { freq: 'month', every: 1, days: [30], weekend: 'keep', startDate: '2026-01-30', endDate: null, maxTimes: null },
} as unknown as ScheduleView;

describe('lo que falta', () => {
  it('un fijo vacío pide nombre, monto y cuenta, en ese orden', () => {
    expect(fixedErrors(emptyFixed(TODAY), null, TODAY)).toEqual(['name', 'amount', 'account']);
  });
  it('entre cuentas, las dos y distintas', () => {
    const d = { ...emptyFixed(TODAY, { kind: 'transfer', name: 'Ahorro' }), accountId: 'a' };
    expect(fixedErrors(d, 100, TODAY)).toEqual(['toAccount']);
    expect(fixedErrors({ ...d, toAccountId: 'a' }, 100, TODAY)).toEqual(['toAccount']);
    expect(fixedErrors({ ...d, toAccountId: 'b' }, 100, TODAY)).toEqual([]);
  });
});

describe('la dirección', () => {
  it('lo que se pide al abrir vuelve igual', () => {
    const ask = { kind: 'income', name: 'Sueldo & bono', day: 5, subscription: true, idea: 'a|b' } as const;
    expect(askOf(new URL(`http://x${newFixedPath('w', ask)}`).searchParams)).toEqual(ask);
    expect(newFixedPath('w')).toBe('/e/w/por-venir/fijos/nuevo');
  });
});

describe('por dónde empezar', () => {
  it('un negocio paga nómina y local; una casa, alquiler y colegio', () => {
    expect(commonFor('negocio').map((c) => c.key).slice(0, 2)).toEqual(['payroll', 'premises']);
    expect(commonFor('organizacion').map((c) => c.key)).not.toContain('school');
    expect(commonFor('personal').map((c) => c.key)).toContain('school');
    expect(commonFor(null)).toEqual(commonFor('personal'));
  });
  it('tocar un día del mes deja puesto ese día, y lo que no es un día no hace nada', () => {
    expect(emptyFixed(TODAY, { day: 5 }).rule).toMatchObject({ cadence: 'month', day: 5 });
    expect(askOf(new URLSearchParams('dia=40'))).toEqual({});
    expect(askOf(new URLSearchParams('dia=x'))).toEqual({});
  });
});

describe('crear', () => {
  it('un sueldo empieza en quincena; lo demás, al mes', () => {
    expect(emptyFixed(TODAY, { kind: 'income' }).rule.cadence).toBe('half');
    expect(emptyFixed(TODAY).rule.cadence).toBe('month');
  });
  it('si el monto cambia cada vez, no se anota solo', () => {
    const d = { ...emptyFixed(TODAY, { name: ' Luz ' }), accountId: 'a', auto: true, estimate: true };
    expect(createInput(d, 230_000, 'w', TODAY)).toMatchObject({ description: 'Luz', mode: 'confirm', amountIsEstimate: true, rule: { freq: 'month', days: [10], startDate: TODAY } });
    expect(createInput({ ...d, estimate: false }, 230_000, 'w', TODAY).mode).toBe('auto');
  });
  it('una transferencia no lleva categoría ni deuda', () => {
    const d = { ...emptyFixed(TODAY, { kind: 'transfer', name: 'Ahorro' }), accountId: 'a', toAccountId: 'b', debtId: 'd', values: { cat: { type: 'list' as const, optionId: 'x' } } };
    expect(createInput(d, 100, 'w', TODAY)).toMatchObject({ toAccountId: 'b', debtId: null, values: {} });
  });
  it('lo que se vio repetido llega escrito', () => {
    const idea = { subscription: true, draft: { workspaceId: 'w', kind: 'expense' as const, accountId: 'tarjeta', amountMinor: 49_900, description: 'Netflix', rule: { freq: 'month' as const, startDate: '2026-06-22', days: [22] } } };
    expect(draftOfIdea(idea, TODAY, text)).toMatchObject({ name: 'Netflix', amount: '499.00', accountId: 'tarjeta', subscription: true, rule: { cadence: 'month', day: 22 } });
  });
});

describe('editar', () => {
  const before = draftOfSchedule(RENT, text);
  it('sin tocar nada no cambia nada', () => {
    expect(patchInput(RENT, before, before, RENT.amountMinor)).toEqual({});
  });
  it('solo viaja lo que cambió, y deshacer lo devuelve', () => {
    const d = { ...before, name: 'Renta', rule: { ...before.rule, day: 5 }, values: {} };
    const patch = patchInput(RENT, before, d, 1_600_000);
    expect(patch).toEqual({ amountMinor: 1_600_000, description: 'Renta', rule: { freq: 'month', every: 1, days: [5] }, values: { cat: null } });
    expect(undoPatch(RENT, patch)).toEqual({ amountMinor: 1_500_000, description: 'Alquiler', rule: RENT.rule, values: RENT.values });
  });
});
