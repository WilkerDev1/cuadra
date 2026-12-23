import { describe, expect, it } from 'vitest';
import { BUNDLED_TEMPLATES } from '../../templates';
import { DEFAULT_NAV_BAR } from '../registry/destinations';
import { profileOf, type SpaceChoices } from './spaceProfile';

const of = (templateId: string | null, own: Partial<SpaceChoices> = {}) => profileOf({ templateId }, BUNDLED_TEMPLATES, { modules: {}, 'nav.bar': [], 'home.cards': [], ...own });

describe('perfil del espacio', () => {
  it('en un negocio el cuarto sitio del móvil es Personas; en los demás, Análisis', () => {
    expect(of('negocio').navBar).toEqual(['home', 'movements', 'upcoming', 'people']);
    for (const id of ['personal', 'despacho', 'organizacion', 'blanco']) expect(of(id).navBar, id).toEqual(DEFAULT_NAV_BAR);
  });
  it('sin plantilla, o con una que ya no viene con la app, el de siempre y sin módulos', () => {
    for (const id of [null, 'mi_taller']) expect(of(id)).toEqual({ navBar: DEFAULT_NAV_BAR, modules: [], homeCards: null });
  });
  it('cada plantilla trae sus módulos', () => {
    expect(of('negocio').modules).toEqual(['invoices']);
    expect(of('despacho').modules).toEqual(['taxes', 'books']);
    expect(of('organizacion').modules).toEqual(['books', 'budget', 'goals']);
    expect(of('personal').modules).toEqual(['budget', 'goals', 'subscriptions', 'small_spend']);
    expect(of('blanco').modules).toEqual([]);
  });
  it('lo que decide el espacio gana a su plantilla, módulo a módulo', () => {
    expect(of('negocio', { modules: { invoices: false, taxes: true, desconocido: true } }).modules).toEqual(['taxes']);
    expect(of('negocio', { 'nav.bar': ['home', 'control'] }).navBar).toEqual(['home', 'control']);
    expect(of('personal', { 'home.cards': ['san', 'fijos'] }).homeCards).toEqual(['san', 'fijos']);
  });
});
