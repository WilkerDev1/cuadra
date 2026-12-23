import { describe, expect, it } from 'vitest';
import { toBar, toMore, type Places } from './bar';

const places: Places = { bar: ['movements', 'accounts', 'analysis'], more: ['upcoming', 'control'] };

describe('barra y menú', () => {
  it('uno de «Más» entra al final de la barra y el que sale ocupa su sitio', () => {
    expect(toBar(places, 'control')).toEqual({ bar: ['movements', 'accounts', 'control'], more: ['upcoming', 'analysis'] });
  });
  it('uno de la barra se cambia por el primero de «Más»', () => {
    expect(toMore(places, 'movements')).toEqual({ bar: ['upcoming', 'accounts', 'analysis'], more: ['movements', 'control'] });
  });
  it('sin nada en «Más», o con uno que no está, no cambia nada', () => {
    expect(toMore({ bar: ['movements'], more: [] }, 'movements')).toEqual({ bar: ['movements'], more: [] });
    expect(toBar(places, 'movements')).toEqual(places);
    expect(toBar({ bar: [], more: ['control'] }, 'control')).toEqual({ bar: [], more: ['control'] });
  });
});
