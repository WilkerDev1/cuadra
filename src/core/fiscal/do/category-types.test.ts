import { describe, expect, it } from 'vitest';
import { suggestIncomeType, suggestPurchaseType } from './category-types';

describe('tipo de gasto o de ingreso por el nombre de la categoría', () => {
  it.each([
    ['Alquiler de oficina', 3], ['Electricidad, agua e internet', 2], ['Nómina', 1], ['Seguridad social (TSS)', 1], ['Seguro del vehículo', 11], ['Comisiones bancarias', 7],
    ['Publicidad y mercadeo', 5], ['Mantenimiento', 4], ['Honorarios profesionales', 2], ['Mercancía', 9], ['Combustible', 2], ['Mobiliario', 10],
  ])('gasto: %s → %i', (label, type) => expect(suggestPurchaseType(label)).toBe(type));
  it.each([['Venta de servicios', 1], ['Intereses ganados', 2], ['Alquiler del local', 4], ['Venta de equipos usados', 5]])('ingreso: %s → %i', (label, type) => expect(suggestIncomeType(label)).toBe(type));
  it('lo que no reconoce no lo adivina', () => {
    for (const label of ['Varios', 'Aportes de socios', 'Lo de Pedro']) expect([suggestPurchaseType(label), suggestIncomeType(label)]).toEqual([null, null]);
  });
});
