import { describe, expect, it } from 'vitest';
import { tabScroll } from './tabScroll';

// Agenda, Fijos, Proyección, Presupuesto y Apartados en un teléfono de 390 px.
const TABS = [[16, 90], [106, 149], [165, 268], [284, 404], [420, 517]].map(([start, end]) => ({ start: start!, end: end! }));

describe('tabScroll', () => {
  it('mientras quepa desde el principio, no se mueve', () => {
    for (const at of [0, 1, 2]) expect(tabScroll(TABS, at, 390, 16)).toBe(0);
  });
  it('si no cabe, la primera a la vista empieza entera', () => {
    expect(tabScroll(TABS, 3, 390, 16)).toBe(106 - 16);
    expect(tabScroll(TABS, 4, 390, 16)).toBe(165 - 16);
  });
  it('con todo a la vista o con una más ancha que el hueco, la actual', () => {
    expect(tabScroll(TABS, 4, 900, 16)).toBe(0);
    expect(tabScroll(TABS, 3, 100, 16)).toBe(284 - 16);
  });
});
