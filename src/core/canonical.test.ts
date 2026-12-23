import { describe, expect, it } from 'vitest';
import { canonicalOf, withMerged } from './canonical';

const options = new Map<string, { mergedIntoId: string | null }>([
  ['ana', { mergedIntoId: null }], ['anita', { mergedIntoId: 'ana' }], ['a. perez', { mergedIntoId: 'ana' }], ['luis', { mergedIntoId: null }],
]);

describe('opciones canónicas', () => {
  it('una fusionada cuenta por su destino; las demás y las desconocidas, por sí mismas', () => {
    expect(['ana', 'anita', 'luis', 'otra'].map((id) => canonicalOf(options, id))).toEqual(['ana', 'ana', 'luis', 'otra']);
  });
  it('buscar una trae las que absorbió, sin repetir', () => {
    expect(withMerged(options, ['ana', 'anita'])).toEqual(['ana', 'anita', 'a. perez']);
    expect(withMerged(options, ['luis'])).toEqual(['luis']);
    expect(withMerged(options, [])).toEqual([]);
  });
});
