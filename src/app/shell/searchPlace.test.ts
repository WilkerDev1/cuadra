import { describe, expect, it } from 'vitest';
import { placeSearch } from './searchPlace';

/** El botón del riel abierto: 48 px de alto, con la lupa de 24 a 16 del borde. */
const rail = (top: number) => ({ box: { left: 12, top, width: 216, height: 48 }, lens: { left: 28, top: top + 12, width: 24, height: 24 } });
const desk = { width: 1440, height: 900 };

describe('dónde se abre Buscar', () => {
  it('la lupa del panel cae sobre la del botón, y el panel nace del hueco del botón', () => {
    const p = placeSearch({ button: rail(200), view: desk, rem: 16, width: 60 });
    expect(p).toMatchObject({ x: 12, y: 192, width: 960, height: 608 });
    expect(p.from).toBe('inset(8px 744px 552px 0px round 24px)');
  });

  it('en una ventana baja sube lo justo y no se sale por abajo', () => {
    const p = placeSearch({ button: rail(300), view: { width: 1280, height: 720 }, rem: 16, width: 60 });
    expect(p.y).toBe(192);
    expect(p.y + p.height).toBe(704);
  });

  it('con poco sitio cabe entero', () => {
    const p = placeSearch({ button: rail(400), view: { width: 620, height: 400 }, rem: 16, width: 60 });
    expect(p.x + p.width).toBeLessThanOrEqual(604);
    expect([p.y, p.y + p.height]).toEqual([16, 384]);
  });

  it('en el teléfono ocupa la pantalla y nace de la lupa de arriba', () => {
    const button = { box: { left: 338, top: 8, width: 48, height: 48 }, lens: { left: 350, top: 20, width: 24, height: 24 } };
    expect(placeSearch({ button, view: { width: 390, height: 844 }, rem: 16, width: 'full' })).toEqual({ x: 0, y: 0, width: 390, height: 844, from: 'inset(8px 4px 788px 338px round 24px)' });
  });

  it('sin botón a la vista, centrado', () => {
    expect(placeSearch({ button: null, view: desk, rem: 16, width: 40 })).toMatchObject({ x: 400, y: 90, width: 640, from: null });
  });
});
