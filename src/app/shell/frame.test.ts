// El marco acompaña también a las pantallas que no son de un espacio (Respaldo, Seguridad, una dirección perdida). Ninguna
// de sus piezas puede leer el espacio de la ruta: la que lo hace tumba la app entera, no solo su hueco.
import { QueryClient } from '@tanstack/react-query';
import { createElement, type ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { CuadraProvider } from '../data/CuadraProvider';
import { NotFound } from './NotFound';
import { PhoneBar } from './PhoneBar';
import { PhoneTop } from './PhoneTop';
import { Rail } from './Rail';

let h: TestCuadra;
beforeAll(async () => {
  h = await createTestCuadra();
});
afterAll(() => h.driver.close());

const at = (path: string, piece: ReactElement) =>
  renderToString(createElement(MemoryRouter, { initialEntries: [path] }, createElement(CuadraProvider, { cuadra: h.cuadra, queryClient: new QueryClient(), children: piece })));

describe('el marco fuera de un espacio', () => {
  it('el riel y la barra llevan al espacio que les dicen', () => {
    expect(at('/respaldo', createElement(Rail, { wsId: 'w1', active: 'settings', open: true }))).toContain('/e/w1/movimientos');
    for (const layout of ['center', 'pill'] as const) expect(at('/respaldo', createElement(PhoneBar, { wsId: 'w1', layout, active: 'settings' }))).toContain('/e/w1/movimientos');
  });
  it('el encabezado y la página perdida también se pintan', () => {
    expect(at('/respaldo', createElement(PhoneTop, { wsId: 'w1', layout: 'center', active: 'settings' }))).toContain('topbar');
    expect(at('/nada', createElement(NotFound))).toContain('No encontramos esa página');
  });
});
