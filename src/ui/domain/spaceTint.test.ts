import { describe, expect, it } from 'vitest';
import { spaceInitial, spaceTint } from './spaceTint';

describe('spaceTint', () => {
  it('respeta colores CSS y fichas de tinta', () => {
    expect(spaceTint('#3a7d44', 'x')).toBe('#3a7d44');
    expect(spaceTint('oklch(0.62 0.09 155)', 'x')).toBe('oklch(0.62 0.09 155)');
    expect(spaceTint('tint-3', 'x')).toBe('var(--tint-3)');
    expect(spaceTint('5', 'x')).toBe('var(--tint-5)');
  });
  it('sin color usa una tinta estable por id', () => {
    const a = spaceTint(null, 'espacio-a');
    expect(a).toMatch(/^var\(--tint-[1-8]\)$/);
    expect(spaceTint(null, 'espacio-a')).toBe(a);
    expect(spaceTint('no es un color; } body{', 'espacio-a')).toBe(a);
  });
  it('reparte los ids entre las ocho tintas', () => {
    const seen = new Set(Array.from({ length: 60 }, (_, n) => spaceTint(null, `id-${n}`)));
    expect(seen.size).toBeGreaterThanOrEqual(6);
  });
});

describe('spaceInitial', () => {
  it('toma la primera letra en mayúscula, con acentos', () => {
    expect(spaceInitial('colmado La Esquina')).toBe('C');
    expect(spaceInitial('  ñandú')).toBe('Ñ');
    expect(spaceInitial('3 Hermanos')).toBe('3');
    expect(spaceInitial('   ')).toBe('·');
  });
});
