import { describe, expect, it } from 'vitest';
import { BUNDLED_TEMPLATES } from '../../templates';
import { DEFAULT_NAV_BAR } from '../registry/destinations';
import { profileOf } from './spaceProfile';

const navBar = (templateId: string | null) => profileOf({ templateId }, BUNDLED_TEMPLATES).navBar;

describe('perfil del espacio', () => {
  it('en un negocio el cuarto sitio del móvil es Personas; en los demás, Análisis', () => {
    expect(navBar('negocio')).toEqual(['home', 'movements', 'upcoming', 'people']);
    for (const id of ['personal', 'despacho', 'organizacion', 'blanco']) expect(navBar(id), id).toEqual(DEFAULT_NAV_BAR);
  });
  it('sin plantilla, o con una que ya no viene con la app, el de siempre', () => {
    expect(navBar(null)).toEqual(DEFAULT_NAV_BAR);
    expect(navBar('mi_taller')).toEqual(DEFAULT_NAV_BAR);
  });
});
