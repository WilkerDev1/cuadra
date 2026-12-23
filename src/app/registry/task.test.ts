import { describe, expect, it } from 'vitest';
import { stepFor } from './task';

const STEPS = ['archivo', 'columnas', 'revisar'] as const;

describe('paso de una tarea', () => {
  it('sin paso o con uno que no existe, el primero', () => {
    expect(stepFor(STEPS, null, () => true)).toBe('archivo');
    expect(stepFor(STEPS, 'otro', () => true)).toBe('archivo');
  });
  it('el pedido si se puede llegar; si no, el último al que se llega', () => {
    expect(stepFor(STEPS, 'revisar', () => true)).toBe('revisar');
    expect(stepFor(STEPS, 'revisar', (s) => s !== 'revisar')).toBe('columnas');
    expect(stepFor(STEPS, 'revisar', (s) => s !== 'columnas')).toBe('archivo');
  });
});
