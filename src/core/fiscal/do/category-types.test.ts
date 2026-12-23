import { describe, expect, it } from 'vitest';
import { outsideFormats, suggestIncomeType, suggestPurchaseType } from './category-types';

describe('tipo de gasto o de ingreso por el nombre de la categoría', () => {
  it.each([
    ['Alquiler de oficina', 3], ['Electricidad, agua e internet', 2], ['Uniformes', 1], ['Seguro médico de empleados', 11], ['Seguro del vehículo', 11], ['Comisiones bancarias', 7],
    ['Publicidad y mercadeo', 5], ['Mantenimiento', 4], ['Honorarios profesionales', 2], ['Mercancía', 9], ['Combustible', 2], ['Mobiliario', 10],
  ])('gasto: %s → %i', (label, type) => expect(suggestPurchaseType(label)).toBe(type));
  it.each([['Venta de servicios', 1], ['Intereses ganados', 2], ['Alquiler del local', 4], ['Venta de equipos usados', 5]])('ingreso: %s → %i', (label, type) => expect(suggestIncomeType(label)).toBe(type));
  it('la nómina y la seguridad social no van al 606: no se les propone tipo, y así no piden comprobante', () => {
    for (const label of ['Nómina', 'Sueldos de empleados', 'Seguridad social (TSS)', 'INFOTEP', 'Regalía pascual', 'Vacaciones', 'Bonificación', 'Personal']) expect(suggestPurchaseType(label)).toBeNull();
  });
  it('pagar impuestos, sueldos o sacar dinero no es compra ni venta: no sale en la lista de tipos', () => {
    for (const label of ['Nómina', 'Impuestos', 'ITBIS pagado', 'Retenciones pagadas', 'Retiros del dueño']) expect(outsideFormats(label)).toBe(true);
    for (const label of ['Seguro médico de empleados', 'Equipos y mobiliario', 'Gastos bancarios', 'Materiales de oficina']) expect(outsideFormats(label)).toBe(false);
  });
  it('lo que no reconoce no lo adivina', () => {
    for (const label of ['Varios', 'Aportes de socios', 'Lo de Pedro']) expect([suggestPurchaseType(label), suggestIncomeType(label)]).toEqual([null, null]);
  });
});
