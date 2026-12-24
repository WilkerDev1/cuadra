// Qué tipo de gasto (606) o de ingreso (607) suele ser una categoría, por su nombre. Solo propone: lo decide la persona,
// una vez por categoría. Lo que no se reconoce devuelve null, porque un tipo mal puesto no lo avisa nadie.
import { normalizeSearch } from '../../text';

type Rule = readonly [type: number, words: RegExp];

/** El orden manda: «seguro del vehículo» es un seguro, y «alquiler de equipos», un alquiler. */
const PURCHASE: readonly Rule[] = [
  [11, /\bseguros?\b(?! social)|\bpolizas?\b/],
  [1, /\b(uniformes?|capacitacion|empleados?)\b/],
  [3, /\b(alquiler(es)?|renta|arrendamientos?)\b/],
  [7, /\b(interes(es)?|comision(es)? (bancarias?|del banco)|cargos? bancarios?|banco|bancarios?|prestamos?|financier[oa]s?|tarjeta)\b/],
  [5, /\b(representacion|atencion(es)?|comidas?|restaurantes?|clientes|publicidad|mercadeo|promocion(es)?|relaciones publicas|viaticos?|viajes?|hotel(es)?)\b/],
  [4, /\b(mantenimiento|reparacion(es)?|repuestos|depreciacion)\b/],
  [10, /\b(equipos?|mobiliario|muebles|maquinaria|computadoras?|vehiculos? nuevos?|activos? fijos?)\b/],
  [9, /\b(mercancias?|inventario|materia prima|materiales de (obra|construccion)|insumos|compras? de productos|suplidores?|proveedores?|costo de ventas?)\b/],
  [2, /\b(luz|electricidad|agua|internet|telefonos?|celular(es)?|servicios?|suministros?|materiales|papeleria|oficina|limpieza|honorarios|contador|abogado|software|suscripcion(es)?|combustible|gasolina|transporte|envios?|fletes?|mensajeria|vigilancia|basura|gas)\b/],
  [8, /\b(perdidas?|robos?|multas?|donacion(es)?|extraordinarios?)\b/],
];
const INCOME: readonly Rule[] = [
  [2, /\b(interes(es)?|dividendos?|financieros?)\b/],
  [4, /\b(alquiler(es)?|rentas?|arrendamientos?)\b/],
  [5, /\b(venta de (activos?|equipos?|vehiculos?))\b/],
  [3, /\b(extraordinarios?|donacion(es)?|premios?)\b/],
  [1, /\b(ventas?|servicios?|honorarios|proyectos?|contratos?|consultas?|clases|fiado|cobros?|mostrador)\b/],
];

/**
 * La nómina y lo que sale de ella van en la TSS y el IR-3, no en el 606: no llevan comprobante. Proponerles un tipo haría
 * que cada sueldo pagado saliera como un comprobante que falta.
 */
const PAYROLL = /\b(nominas?|sueldos?|salarios?|tss|seguridad social|infotep|regalia|vacaciones|bonificacion(es)?|dietas?|personal)\b/;

/** Lo que nunca es una compra ni una venta: la nómina, los impuestos que se pagan y lo que saca el dueño. */
const NOT_A_PURCHASE = /\b(impuestos?|itbis pagado|retencion(es)?|retiros?)\b/;
export function outsideFormats(label: string): boolean {
  const text = normalizeSearch(label);
  return !/\bseguros? (?!social)/.test(text) && (PAYROLL.test(text) || NOT_A_PURCHASE.test(text));
}

const match = (rules: readonly Rule[], label: string): number | null => {
  const text = normalizeSearch(label);
  return rules.find(([, words]) => words.test(text))?.[0] ?? null;
};
export const suggestPurchaseType = (label: string): number | null => (PAYROLL.test(normalizeSearch(label)) && !/\bseguros? (?!social)/.test(normalizeSearch(label)) ? null : match(PURCHASE, label));
export const suggestIncomeType = (label: string): number | null => match(INCOME, label);
