import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ImportCheck } from '../../core';
import { hasKey, t } from '../../i18n';
import { backupVerified, batchBalanced, cashMatched, debtSettled, factOf, grade, importDone, isUnattended, MOMENT_KINDS, momentOf, recordSaved, setupDone, statementDone, type Moment } from './momentOf';

const NONE = { celebratedToday: new Set<never>() };
const zero = { count: 1, openingMinor: 0, transferMinor: 0, inMinor: 0, outMinor: 0 };
const check = (bookIn: number): ImportCheck => ({ file: { ...zero, inMinor: 5000 }, book: { ...zero, inMinor: bookIn }, matches: bookIn === 5000 });

/** Los motivos que el núcleo emite de verdad, leídos de sus servicios. */
function emittedReasons(): string[] {
  const dir = resolve(import.meta.dirname, '../../core/services');
  const out = new Set<string>();
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.ts') || /\.(test|testkit|fixture)\.ts$/.test(name)) continue;
    const code = readFileSync(join(dir, name), 'utf8');
    for (const call of code.matchAll(/\bmutate\(\s*deps,\s*[^,]+,([^;{]*?),\s*async/g)) {
      for (const reason of (call[1] ?? '').matchAll(/'([a-zA-Z]+\.[a-zA-Z.]+)'/g)) out.add(reason[1] as string);
    }
  }
  return [...out];
}

describe('el sello sale de comparar, no del nivel', () => {
  it('un lote con diferencia, o sin total de control, no es un momento', () => {
    expect(batchBalanced('b', 1500, 1500)).toMatchObject({ kind: 'batch_balanced', level: 'confirm', stamp: true, subjectId: 'b' });
    expect(batchBalanced('b', 1500, 1501)).toBeNull();
    expect(batchBalanced('b', 1500, null)).toBeNull();
  });

  it('una importación lleva sello solo si las dos sumas dan lo mismo', () => {
    const base = { batchId: 'b', imported: 3 };
    expect(importDone({ ...base, check: check(5000) })).toMatchObject({ stamp: true, announce: 'moments.import_matched' });
    expect(importDone({ ...base, check: check(4999) })).toMatchObject({ stamp: false, announce: 'moments.import_done' });
    expect(importDone({ ...base, check: null })).toMatchObject({ stamp: false, announce: 'moments.import_done' });
  });

  it('un respaldo que no se volvió a leer no lleva sello', () => {
    expect(backupVerified({ verified: false, first: false }).stamp).toBe(false);
    expect(backupVerified({ verified: true, first: false }).stamp).toBe(true);
  });

  it('guardar y terminar la configuración no comparan nada', () => {
    expect(recordSaved('t')).toMatchObject({ level: 'response', stamp: false, subjectId: 't' });
    expect(setupDone('w')).toMatchObject({ level: 'confirm', stamp: false });
  });
});

describe('niveles', () => {
  const party: Moment = { ...setupDone('w'), level: 'celebrate' };
  it('la segunda celebración del mismo tipo en un día baja a confirmación', () => {
    expect(grade(party, NONE).level).toBe('celebrate');
    expect(grade(party, { celebratedToday: new Set(['setup_done']) }).level).toBe('confirm');
    expect(grade(party, { celebratedToday: new Set(['import_done']) }).level).toBe('celebrate');
  });
  it('confirmar y responder no cambian', () => {
    expect(grade(recordSaved('t'), { celebratedToday: new Set(['record_saved']) }).level).toBe('response');
  });
});

describe('momentOf', () => {
  it('un motivo no es un hecho: ninguno trae momento por sí solo', () => {
    const reasons = emittedReasons();
    expect(reasons).toEqual(expect.arrayContaining(['batches.capture', 'debts.settle', 'closings.close', 'backup.markVerified', 'schedules.runDue']));
    for (const reason of reasons) expect(momentOf({ workspaceId: 'w', tables: ['transactions'], reason, action: null, facts: [] }, NONE), reason).toBeNull();
  });

  it('la conciliación que llega a cero lleva sello; terminarla se celebra, una vez al día', () => {
    const balanced = { workspaceId: 'w', tables: ['statements' as const], reason: 'reconciliation.record', action: null, facts: [{ fact: 'statement_balanced' as const, statementId: 's', accountId: 'a' }] };
    expect(momentOf(balanced, NONE)).toMatchObject({ kind: 'statement_balanced', level: 'confirm', stamp: true, subjectId: 's' });
    const done = statementDone('s', { name: 'Banco', date: '30 nov' });
    expect(done).toMatchObject({ level: 'celebrate', stamp: true, params: { name: 'Banco', date: '30 nov' } });
    expect(grade(done, { celebratedToday: new Set(['statement_done']) }).level).toBe('confirm');
  });

  it('una caja contada que coincide lleva sello, porque son dos cuentas', () => {
    expect(cashMatched('a')).toMatchObject({ kind: 'cash_matched', level: 'confirm', stamp: true, subjectId: 'a' });
  });

  it('los hechos del libro sí: la deuda en cero y la factura cobrada, sin sello', () => {
    const cleared = { fact: 'debt_cleared', debtId: 'd', name: 'Ana', side: 'owed' } as const;
    expect(factOf([cleared])).toMatchObject({ kind: 'debt_cleared', level: 'confirm', stamp: false, subjectId: 'd', params: { name: 'Ana' } });
    expect(factOf([{ ...cleared, side: 'owe' }])?.announce).toBe('moments.debt_cleared_owe');
    expect(factOf([{ ...cleared, rest: true }])?.announce).toBe('moments.debt_cleared_one');
    expect(factOf([{ ...cleared, side: 'owe', rest: true }])?.announce).toBe('moments.debt_cleared_one_owe');
    expect(factOf([{ ...cleared, credit: true }])?.announce).toBe('moments.debt_cleared_credit');
    expect(factOf([{ ...cleared, side: 'owe', rest: true, credit: true }])?.announce).toBe('moments.debt_cleared_one_owe_credit');
    expect(factOf([cleared, { fact: 'invoice_paid', invoiceId: 'i', number: 7 }])).toMatchObject({ kind: 'invoice_paid', subjectId: 'i', params: { number: 7 } });
    expect(factOf([])).toBeNull();
    const event = { workspaceId: 'w', tables: ['debts' as const], action: null, facts: [cleared] };
    expect(momentOf({ ...event, reason: 'debts.addPayment' }, NONE)?.kind).toBe('debt_cleared');
    expect(momentOf({ ...event, reason: 'schedules.runDue' }, NONE)).toBeNull();
    expect(debtSettled('d')).toMatchObject({ level: 'celebrate', stamp: false });
  });

  it('un apartado completo se celebra, sin sello: no hay dos cuentas que comparar', () => {
    const goal = { fact: 'goal_reached', goalId: 'g', name: 'Viaje' } as const;
    expect(factOf([goal])).toMatchObject({ kind: 'goal_reached', level: 'celebrate', stamp: false, subjectId: 'g', params: { name: 'Viaje' } });
  });

  it('un lote que cuadra no se dice al guardarlo: ya lo dijo la cinta', () => {
    expect(factOf([{ fact: 'batch_balanced', batchId: 'b' }])).toBeNull();
  });

  it('lo automático y lo que llega de una vez nunca celebra', () => {
    for (const r of ['schedules.runDue', 'importCsv.commit', 'import.options', 'demo.seed', 'backup.restore', 'backup.markVerified', 'template.apply']) expect(isUnattended(r), r).toBe(true);
    for (const r of ['schedules.post', 'batches.capture', 'transactions.createMany', 'debts.settle']) expect(isUnattended(r), r).toBe(false);
  });
});

describe('textos', () => {
  it('cada tipo tiene el suyo, sin exclamaciones ni rayas', () => {
    const keys = [...MOMENT_KINDS.map((k) => `moments.${k}`), 'moments.import_matched', 'moments.backup_first', 'moments.debt_cleared_owe', 'moments.debt_cleared_one', 'moments.debt_cleared_one_owe', ...['', '_owe', '_one', '_one_owe'].map((v) => `moments.debt_cleared${v}_credit`)];
    for (const key of keys) {
      expect(hasKey(key), key).toBe(true);
      expect(t(key, { n: 2, name: 'Ana', number: 7, date: '30 nov' }), key).not.toMatch(/[¡!—⟦{]/);
    }
  });
  it('la importación cuenta bien uno y varios', () => {
    expect(t('moments.import_matched', { n: 1 })).toBe('1 movimiento anotado. El archivo y el libro suman lo mismo.');
    expect(t('moments.import_done', { n: 120 })).toBe('120 movimientos anotados');
  });
});
