import { describe, expect, it } from 'vitest';
import { splitAside } from './rowTitle';

describe('splitAside', () => {
  it('aparta lo que va entre paréntesis al final', () => {
    expect(splitAside('Nómina de la quincena (los tres empleados)')).toEqual(['Nómina de la quincena', '(los tres empleados)']);
  });
  it.each(['Alquiler', '(sin nombre)', 'Cuota (2) del carro', 'Luz ((x))', ''])('«%s» se queda entero', (title) => expect(splitAside(title)).toEqual([title, null]));
});
