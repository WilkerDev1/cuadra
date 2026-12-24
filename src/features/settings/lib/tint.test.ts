import { describe, expect, it } from 'vitest';
import { TINTS, tintNumber } from './tint';

describe('tint', () => {
  it('numera las tintas', () => {
    expect(TINTS).toHaveLength(8);
    expect(tintNumber('tint-8')).toBe(8);
    expect(tintNumber('#112233')).toBeNull();
  });
});
