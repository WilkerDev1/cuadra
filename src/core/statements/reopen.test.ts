import { describe, expect, it } from 'vitest';
import { reopenBlock } from './reopen';

describe('reabrir', () => {
  const item = (id: string, status: 'open' | 'done', throughDate: string) => ({ statement: { id, status, throughDate } });
  it('solo la última, y si no hay otra a medias', () => {
    const list = [item('nov', 'done', '2026-11-30'), item('oct', 'done', '2026-10-31')];
    expect(reopenBlock(list, 'nov')).toBeNull();
    expect(reopenBlock(list, 'oct')).toEqual({ why: 'latest', statementId: 'nov', throughDate: '2026-11-30' });
    expect(reopenBlock([item('dic', 'open', '2026-12-20'), ...list], 'nov')).toEqual({ why: 'open', statementId: 'dic', throughDate: '2026-12-20' });
  });
});
