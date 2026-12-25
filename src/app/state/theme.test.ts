import { describe, expect, it } from 'vitest';
import { themeAttribute } from './theme';

describe('tema', () => {
  it('sistema no fuerza ningún atributo', () => {
    expect(themeAttribute('system')).toBeNull();
    expect(themeAttribute('light')).toBe('light');
    expect(themeAttribute('dark')).toBe('dark');
  });
});
