import { describe, expect, it } from 'vitest';
import { CALENDAR } from '../../core';
import { BUNDLED_TEMPLATES } from '../../templates';
import { DEFAULT_NAV_BAR } from '../registry/destinations';
import { profileOf, type SpaceChoices } from './spaceProfile';

const of = (templateId: string | null, own: Partial<SpaceChoices> = {}) =>
  profileOf({ templateId }, BUNDLED_TEMPLATES, { modules: {}, 'nav.bar': [], 'nav.order': [], 'home.cards': [], 'period.unit': 'month', 'period.monthStart': 1, 'period.weekStart': 1, ...own });

describe('perfil del espacio', () => {
  it('en un negocio el cuarto sitio del móvil es Personas; en los demás, Análisis', () => {
    expect(of('negocio').navBar).toEqual(['home', 'movements', 'upcoming', 'people']);
    for (const id of ['personal', 'despacho', 'organizacion', 'blanco']) expect(of(id).navBar, id).toEqual(DEFAULT_NAV_BAR);
  });
  it('sin plantilla, o con una que ya no viene con la app, el de siempre y sin módulos', () => {
    for (const id of [null, 'mi_taller']) expect(of(id)).toEqual({ templateId: id, navBar: DEFAULT_NAV_BAR, modules: [], homeCards: null, navOrder: [], rules: CALENDAR, periodUnit: 'month' });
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
  it('Facturas trae Personas a la barra, y al quitarlo vuelve la de antes', () => {
    expect(of('despacho').navBar).toEqual(['home', 'movements', 'upcoming', 'analysis']);
    expect(of('despacho', { modules: { invoices: true } }).navBar).toEqual(['home', 'movements', 'upcoming', 'people']);
    expect(of('despacho', { modules: { invoices: false } }).navBar).toEqual(DEFAULT_NAV_BAR);
  });
  it('cuándo empieza su mes y por qué periodo abre Inicio', () => {
    expect(of('personal', { 'period.monthStart': 25, 'period.weekStart': 7, 'period.unit': 'half_month' })).toMatchObject({ rules: { monthStart: 25, weekStart: 7 }, periodUnit: 'half_month' });
  });
  it('la barra que eligió la persona no se la cambia ningún módulo', () => {
    expect(of('despacho', { modules: { invoices: true }, 'nav.bar': ['home', 'accounts'] }).navBar).toEqual(['home', 'accounts']);
  });
});
