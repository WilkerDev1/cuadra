import { describe, expect, it } from 'vitest';
import type { Signal } from '../../core';
import { barWidths, countIdOf, ruleCounts } from './logic';

const signal = (rule: Signal['rule'], key: string, cashCountId: string | null = null): Signal => ({
  key, rule, weight: 'normal', date: '2026-11-01', transactionId: null, cashCountId, accountId: null, facts: {}, reviewed: null,
});

describe('señales', () => {
  it('cuenta por regla en el orden en que aparecen', () => {
    expect(ruleCounts([signal('duplicate', 'a'), signal('lowered', 'b'), signal('duplicate', 'c')])).toEqual([{ rule: 'duplicate', n: 2 }, { rule: 'lowered', n: 1 }]);
    expect(ruleCounts([])).toEqual([]);
  });
  it('sabe de qué conteo habla', () => {
    expect(countIdOf(signal('count_difference', 'count_difference:k1:-500', 'k1'))).toBe('k1');
    expect(countIdOf(signal('changed_after_count', 'changed_after_count:t1:k2:active:expense:500:2026-01-02'))).toBe('k2');
    expect(countIdOf(signal('duplicate', 'duplicate:t1:t2'))).toBeNull();
  });
  it('las dos barras se miden sobre la mayor', () => {
    expect(barWidths(100, 400)).toEqual([0.25, 1]);
    expect(barWidths(1, 1_000_000)).toEqual([0.02, 1]);
    expect(barWidths(0, 0)).toEqual([0, 0]);
    expect(barWidths(-50, 100)).toEqual([0.5, 1]);
  });
});
