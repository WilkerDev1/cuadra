import { describe, expect, it } from 'vitest';
import type { AgentProposalPreview, AuditEntry, BalanceChange } from '../../core';
import type { ChangeContext } from '../data/changes';
import { editPath } from './edit';
import { moneyMoved, readProposal, sameDeed, unmark } from './read';
import { clientName, programOf, whoIs } from './who';

const id = (n: number) => `01a2a9b0-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ctx = { t: (k: string, p?: Record<string, unknown>) => (p === undefined ? k : `${k} ${JSON.stringify(p)}`), formatMoney: (m: number) => String(m), formatDate: (d: string) => d, fields: [], accounts: [], options: new Map() } as unknown as ChangeContext;
const entry = (o: Partial<AuditEntry>): AuditEntry => ({ id: id(900), workspaceId: id(1), at: '2026-12-24T10:00:00.000Z', action: 'create', entityType: 'transaction', entityId: id(2), accountId: null, message: 'audit.tx.create', params: {}, changes: [], ...o }) as AuditEntry;
const preview = (entries: AuditEntry[], o: Partial<AgentProposalPreview> = {}): AgentProposalPreview => ({ content: '', entries, balances: [], warnings: [], movements: [], unsure: [], notes: [], ...o });
const tx = (n: number, o: Record<string, unknown> = {}) => ({ entityId: id(n), path: '*', new: { accountId: id(50), seq: n, kind: 'expense', direction: 'out', amountMinor: 125000, date: '2026-12-24', description: 'Agua', notes: '', values: {}, ...o } });

describe('lo que propone una IA', () => {
  it('un gasto: qué es, cuánto y de dónde sale', () => {
    const { things } = readProposal(preview([entry({ params: { kind: 'expense', amountMinor: 125000, description: 'Agua', date: '2026-12-24' }, changes: [tx(2)] as AuditEntry['changes'] })]), ctx, []);
    expect(things).toHaveLength(1);
    expect(things[0]).toMatchObject({ deed: 'add', title: 'Agua', kind: 'expense', minor: 125000, wasMinor: null, accountId: id(50), parts: [] });
  });

  it('una corrección lleva el monto de antes, y no lo repite entre los demás datos', () => {
    const e = entry({ action: 'edit', message: 'audit.tx.edit', params: { kind: 'expense', amountMinor: 315000, description: 'Internet' }, changes: [{ entityId: id(2), path: 'amount_minor', old: 230000, new: 315000 }] as AuditEntry['changes'] });
    const [x] = readProposal(preview([e]), ctx, []).things;
    expect(x).toMatchObject({ deed: 'edit', minor: 315000, wasMinor: 230000 });
    expect(x!.lines.map((l) => l.path)).not.toContain('amount_minor');
  });

  it('las dudas del asistente y los avisos del libro van juntos, sin las marcas de lo de fuera', () => {
    const v = readProposal(preview([], { unsure: ['⟦Agua⟧ puede estar repetido'] }), ctx, ['Caja quedará en −5']);
    expect(v.doubts).toEqual(['Agua puede estar repetido', 'Caja quedará en −5']);
    expect(unmark('⟦a⟧ y ⟦b⟧')).toBe('a y b');
  });

  it('hace lo mismo aunque cambien los ids nuevos, el número y el saldo; no si cambia el dato', () => {
    const at = (n: number, o = {}) => preview([entry({ entityId: id(n), params: { seq: n }, changes: [tx(n, o)] as AuditEntry['changes'] })], { balances: [{ type: 'account', id: id(50), name: 'Caja', beforeMinor: n, afterMinor: n * 2 }] as BalanceChange[] });
    expect(sameDeed(at(7), at(8))).toBe(true);
    expect(sameDeed(at(7), at(8, { amountMinor: 1 }))).toBe(false);
  });

  it('el total solo cuenta las cuentas: pasar de una a otra no mueve nada', () => {
    const b = (type: string, before: number, after: number) => ({ type, id: id(1), name: '', beforeMinor: before, afterMinor: after }) as BalanceChange;
    expect(moneyMoved([b('account', 100, 50), b('account', 0, 50), b('debt', 900, 0)])).toBe(0);
  });
});

describe('quién fue', () => {
  const t = (k: string) => k;
  it('se reconoce por cómo se presenta, sin su versión', () => {
    expect([programOf('claude-ai 0.14'), programOf('claude-code/2.1'), programOf('nada')]).toEqual(['claude', 'claude_code', null]);
    expect(clientName('Zed 0.180.2', t)).toBe('Zed');
  });
  it('manda el nombre que le puso la persona, también si ya se quitó', () => {
    const c = { id: id(3), name: 'La de casa', program: 'claude' } as Parameters<typeof whoIs>[2][number];
    expect(whoIs(id(3), 'claude-ai 1', [c], t)).toEqual({ id: id(3), name: 'La de casa', program: 'claude' });
    expect(whoIs(null, '', [], t)).toMatchObject({ id: 'app', name: 'assistant.someone' });
  });
});

describe('dónde se cambia', () => {
  it('lo que no tiene formulario no ofrece cambiarse', () => {
    const { things } = readProposal(preview([entry({ action: 'void', message: 'audit.tx.void', params: { amountMinor: 1 } })]), ctx, []);
    expect(things[0]!.deed).toBe('void');
    expect(editPath(id(1), id(9), { things })).toBeNull();
    expect(editPath(id(1), id(9), { things: [] })).toBeNull();
  });
});
