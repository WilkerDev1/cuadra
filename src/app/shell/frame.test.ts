// El marco acompaña también a las pantallas que no son de un espacio (Respaldo, Seguridad, una dirección perdida). Ninguna
// de sus piezas puede leer el espacio de la ruta: la que lo hace tumba la app entera, no solo su hueco.
import { QueryClient } from '@tanstack/react-query';
import { createElement, type ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { CuadraProvider } from '../data/CuadraProvider';
import { queryDefs } from '../data/queryDefs';
import { DEFAULT_PROFILE } from '../data/spaceProfile';
import { NotFound } from './NotFound';
import { PhoneBar } from './PhoneBar';
import { PhoneTop } from './PhoneTop';
import { Rail } from './Rail';

let h: TestCuadra;
beforeAll(async () => {
  h = await createTestCuadra();
});
afterAll(() => h.driver.close());

const at = (path: string, piece: ReactElement, queryClient = new QueryClient()) =>
  renderToString(createElement(MemoryRouter, { initialEntries: [path] }, createElement(CuadraProvider, { cuadra: h.cuadra, queryClient, children: piece })));
/** Con el perfil de ese espacio ya leído: la barra no se ordena sin él. */
const read = (ws: string): QueryClient => {
  const client = new QueryClient();
  client.setQueryData(queryDefs.spaceProfile(ws).key, DEFAULT_PROFILE);
  return client;
};

describe('el marco fuera de un espacio', () => {
  it('el riel y la barra llevan al espacio que les dicen', () => {
    expect(at('/respaldo', createElement(Rail, { wsId: 'w1', active: 'settings', open: true }))).toContain('/e/w1/movimientos');
    for (const layout of ['center', 'pill'] as const) expect(at('/respaldo', createElement(PhoneBar, { wsId: 'w1', layout, active: 'settings' }), read('w1'))).toContain('/e/w1/movimientos');
  });
  it('la primera vez que se abre un espacio la barra espera a su perfil: la de serie no asoma', () => {
    for (const layout of ['center', 'pill'] as const) {
      const bar = createElement(PhoneBar, { wsId: 'w2', layout, active: 'home' });
      const waiting = at('/respaldo', bar);
      expect(waiting).toContain('class="navbar"'); // el hueco está: nada salta al llegar
      expect(waiting).not.toContain('/e/w2');
      expect(at('/respaldo', bar, read('w2'))).toContain('/e/w2/movimientos');
    }
  });
  it('el encabezado y la página perdida también se pintan', () => {
    expect(at('/respaldo', createElement(PhoneTop, { wsId: 'w1', layout: 'center', active: 'settings' }))).toContain('topbar');
    expect(at('/nada', createElement(NotFound))).toContain('No encontramos esa página');
  });
});
