import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { atLeast, breakpointFor } from './breakpoint';

describe('breakpointFor (DESIGN §2.5)', () => {
  it.each([
    [0, 'compact'],
    [390, 'compact'],
    [599, 'compact'],
    [600, 'medium'],
    [820, 'medium'],
    [1023, 'medium'],
    [1024, 'expanded'],
    [1279, 'expanded'],
    [1280, 'wide'],
    [1920, 'wide'],
  ] as const)('%ipx → %s', (width, expected) => {
    expect(breakpointFor(width)).toBe(expected);
  });
  it('con la letra al doble, los cortes también: no cabe el inspector en 1440 px', () => {
    expect(breakpointFor(1440, 32)).toBe('medium');
    expect(breakpointFor(2560, 32)).toBe('wide');
    expect(breakpointFor(1440, 21)).toBe('expanded');
  });
  it('el CSS mide `page` en rem, como aquí: en px, con la letra grande, el CSS y el JS no estarían de acuerdo', () => {
    const src = fileURLToPath(new URL('../../', import.meta.url));
    const px = globSync('**/*.css', { cwd: src }).filter((f) => /@container page [^{]*\dpx/.test(readFileSync(src + f, 'utf8')));
    expect(px).toEqual([]);
  });
  it('atLeast compara por orden de ancho', () => {
    expect(atLeast('wide', 'expanded')).toBe(true);
    expect(atLeast('medium', 'expanded')).toBe(false);
    expect(atLeast('compact', 'compact')).toBe(true);
  });
});
