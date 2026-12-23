import { matchRoutes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { features } from './registry/collect';
import { buildLentRoutes } from './router';

const routes = buildLentRoutes(features);
const last = (path: string) => matchRoutes(routes, path)?.at(-1)?.route;

describe('con el aparato prestado', () => {
  // Con «/» sin índice se quedaba en el marco vacío: es la dirección con la que abre la app instalada.
  it('«/» lleva a anotar, no se queda en blanco', () => {
    expect(last('/')).toMatchObject({ index: true, element: expect.anything() });
  });

  it.each(['/seguridad', '/respaldo', '/atajo/gasto', '/e/x/cuentas', '/e/x/movimientos', '/e/x/ajustes/reglas', '/e/x/transferencia'])('«%s» vuelve a anotar', (path) => {
    expect(last(path)?.path).toBe('*');
  });

  it('el inicio del espacio es la única pantalla propia', () => {
    expect(matchRoutes(routes, '/e/x')?.map((m) => m.route.path)).toContain('/e/:wsId');
  });
});
