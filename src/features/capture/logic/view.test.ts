import { describe, expect, it } from 'vitest';
import { MAX_ZOOM, START_VIEW, minZoom, pan, rotate, scaleOf, settle, transformOf, zoomAt } from './view';

const paper = { w: 1000, h: 2000 };
const box = { w: 500, h: 400 };

describe('mirar el papel', () => {
  it('empieza a lo ancho y por arriba', () => {
    const v = settle(START_VIEW, paper, box);
    expect(v).toEqual({ zoom: 1, x: 0.5, y: 0.2, turn: 0 });
    expect(scaleOf(v, paper, box)).toBe(0.5);
    expect(transformOf(v, paper, box)).toBe('translate(-50%, -50%) translate(0px, 300px) rotate(0deg) scale(0.5)');
  });
  it('no deja hueco al arrastrar de más', () => {
    expect(pan(settle(START_VIEW, paper, box), 900, 900, paper, box)).toMatchObject({ x: 0.5, y: 0.2 });
    expect(pan(settle(START_VIEW, paper, box), 0, -9000, paper, box).y).toBe(0.8);
  });
  it('alejar para en el papel entero, centrado; acercar tiene tope', () => {
    expect(minZoom(0, paper, box)).toBe(0.4);
    expect(zoomAt(START_VIEW, 0.01, { x: 0, y: 0 }, paper, box)).toMatchObject({ zoom: 0.4, x: 0.5, y: 0.5 });
    expect(zoomAt(START_VIEW, 1000, { x: 0, y: 0 }, paper, box).zoom).toBe(MAX_ZOOM);
  });
  it('acerca sin mover lo que está bajo el dedo', () => {
    const v = { zoom: 1, x: 0.5, y: 0.5, turn: 0 };
    const at = { x: 100, y: -50 };
    const under = (w: typeof v) => ({ x: w.x + at.x / (paper.w * scaleOf(w, paper, box)), y: w.y + at.y / (paper.h * scaleOf(w, paper, box)) });
    const after = zoomAt(v, 2, at, paper, box);
    expect(under(after).x).toBeCloseTo(under(v).x);
    expect(under(after).y).toBeCloseTo(under(v).y);
  });
  it('cuatro giros lo dejan como estaba, y el sitio gira con él', () => {
    const v = settle({ zoom: 4, x: 0.3, y: 0.6, turn: 0 }, paper, box);
    let w = rotate(v, paper, box);
    expect(w.turn).toBe(1);
    expect(w.x).toBeCloseTo(0.4);
    expect(w.y).toBeCloseTo(0.3);
    for (let i = 0; i < 3; i += 1) w = rotate(w, paper, box);
    expect(w.turn).toBe(0);
    expect(w.x).toBeCloseTo(0.3);
    expect(w.y).toBeCloseTo(0.6);
  });
  it('el sitio aguanta que el hueco se encoja', () => {
    const v = settle({ zoom: 2, x: 0.5, y: 0.5, turn: 0 }, paper, box);
    expect(settle(v, paper, { w: 500, h: 110 })).toMatchObject({ zoom: 2, x: 0.5, y: 0.5 });
  });
});
