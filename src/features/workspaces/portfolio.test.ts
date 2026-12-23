import { describe, expect, it } from 'vitest';
import type { ClientRow } from '../../core';
import { CLIENT_TABLES, pendingParts, shortDate, workMonth } from './portfolio';

const row = (over: Partial<ClientRow>): ClientRow => ({
  workspaceId: 'w', name: 'Ferretería Ejemplo', color: '', step: 'sorting', next: null, unclassified: 0, receiptsMissing: 0, openQuestions: 0, unreconciled: 0, uncounted: 0,
  bookReceivedAt: null, lastMovementDate: '2026-11-30', ...over,
});

describe('cartera', () => {
  it('se trabaja el mes que ya terminó', () => {
    expect([workMonth('2026-12-23'), workMonth('2027-01-04'), workMonth('2026-10-01')]).toEqual(['2026-11', '2026-12', '2026-09']);
  });
  it('una fecha solo lleva año si no es el de hoy', () => {
    const date = (iso: string) => `10 dic ${iso.slice(0, 4)}`;
    expect([shortDate('2026-12-10', '2026-12-23', date), shortDate('2025-12-10', '2026-12-23', date)]).toEqual(['10 dic', '10 dic 2025']);
  });
  it('un conteo que cuadra, sin ajuste, vuelve a leer la cartera', () => {
    expect(CLIENT_TABLES).toContain('cash_counts');
  });
  it('dice las dos cosas que más frenan', () => {
    expect(pendingParts(row({ openQuestions: 3, unclassified: 23, unreconciled: 1 }), '2026-11')).toEqual([{ key: 'questions', n: 3 }, { key: 'unclassified', n: 23 }]);
  });
  it('si faltan papeles, desde cuándo', () => {
    expect(pendingParts(row({ step: 'waiting', bookReceivedAt: '2026-11-02T10:00:00.000Z' }), '2026-11')).toEqual([{ key: 'receivedSince', date: '2026-11-02' }]);
    expect(pendingParts(row({ step: 'waiting', lastMovementDate: '2026-10-28' }), '2026-11')).toEqual([{ key: 'lastMovement', date: '2026-10-28' }]);
    expect(pendingParts(row({ step: 'waiting', lastMovementDate: null }), '2026-11')).toEqual([{ key: 'empty' }]);
  });
  it('terminado, nada', () => {
    expect(pendingParts(row({ step: 'closed', unclassified: 4 }), '2026-11')).toEqual([]);
  });
});
