import { describe, expect, it } from 'vitest';
import type { DestinationId } from '../registry/types';
import { barPlaces, keyboardOpen, siblingNames, tabGap } from './phone';

const d = (...ids: DestinationId[]) => ids.map((id) => ({ id }));
const ids = (list: readonly { id: DestinationId }[]) => list.map((x) => x.id);

describe('barPlaces', () => {
  const tabs = d('home', 'movements', 'upcoming', 'analysis');
  const rest = d('accounts', 'people', 'settings');
  it('en uno de los elegidos no cambia nada', () => {
    expect(ids(barPlaces(tabs, rest, 'upcoming'))).toEqual(['home', 'movements', 'upcoming', 'analysis']);
  });
  it('fuera de los elegidos, donde se está toma el último sitio: siempre hay algo encendido', () => {
    for (const id of ['accounts', 'people', 'settings'] as const) expect(ids(barPlaces(tabs, rest, id))).toEqual(['home', 'movements', 'upcoming', id]);
  });
  it('sin destino, o con uno que este espacio no tiene, quedan los elegidos', () => {
    expect(ids(barPlaces(tabs, rest, null))).toEqual(ids(tabs));
    expect(ids(barPlaces(tabs, rest, 'control'))).toEqual(ids(tabs));
  });
});

describe('siblingNames', () => {
  const more = (n: number) => `${n} más`;
  it('hasta tres, todas', () => expect(siblingNames(['Deudas', 'Sanes', 'Facturas'], more)).toBe('Deudas · Sanes · Facturas'));
  it('si son más, dos y cuántas quedan', () => expect(siblingNames(['Fijos', 'Proyección', 'Presupuesto', 'Apartados'], more)).toBe('Fijos · Proyección · 2 más'));
  it('sola, nada', () => expect(siblingNames([], more)).toBe(''));
});

describe('tabGap', () => {
  it('con sitio de sobra, la separación de siempre', () => expect(tabGap([60, 60, 60], 400, 20)).toBe(20));
  it('si apretando un poco caben todas, caben', () => expect(tabGap([60, 60, 60], 212, 20)).toBe(16));
  it('si no caben, la del borde se corta a media palabra', () => {
    const widths = [60, 50, 80, 90, 80];
    const gap = tabGap(widths, 236, 20);
    let start = 0;
    const cut = widths.find((w) => {
      const over = start + w > 236;
      if (!over) start += w + gap;
      return over;
    });
    expect(236 - start).toBeGreaterThanOrEqual(14);
    expect(start + (cut ?? 0) - 236).toBeGreaterThanOrEqual(14);
  });
});

describe('keyboardOpen', () => {
  it('escribiendo y con la ventana encogida, sí', () => expect(keyboardOpen(500, 844, true)).toBe(true));
  it('sin escribir, o si solo salió la barra del navegador, no', () => {
    expect(keyboardOpen(500, 844, false)).toBe(false);
    expect(keyboardOpen(760, 844, true)).toBe(false);
  });
});
