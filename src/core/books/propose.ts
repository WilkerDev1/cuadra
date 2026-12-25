// A qué cuenta del catálogo va cada categoría si nadie lo ha dicho. Puro.
// Las de plantilla se reconocen por su clave; las que crea la persona, por las palabras de la etiqueta. Lo que no se
// reconoce no se adivina: va a «Sin clasificar» y `books.check` lo pide.
import { normalizeSearch } from '../text';
import type { AppliesTo, Direction } from '../types';

type Target = readonly string[]; // por orden de preferencia: la primera que exista en el catálogo

const IN_KEYS: Record<string, Target> = {
  ventas: ['sales'],
  // Cobrar un crédito sin deuda anotada es la única noticia de esa venta. Con deuda, manda la deuda.
  cobros_credito: ['sales'],
  servicios: ['services'],
  bienes: ['sales'],
  aporte_dueno: ['owner_contributions'],
  aportes_socios: ['owner_contributions'],
  prestamo_recibido: ['loans'],
  anticipos_clientes: ['customer_advances'],
  reembolsos: ['other_income'],
  intereses: ['interest_income'],
  otros_ingresos: ['other_income'],
  diezmos: ['donations_in'],
  ofrendas: ['donations_in'],
  donaciones: ['donations_in'],
  cuotas: ['dues'],
  actividades: ['activities'],
  subvenciones: ['grants'],
  salario: ['salary'],
  propinas: ['salary'],
  pension: ['pension'],
  mi_negocio: ['own_business'],
  ingresos_extra: ['side_income'],
  remesas: ['remittances'],
  regalos_recibidos: ['gifts_in'],
};

const OUT_KEYS: Record<string, Target> = {
  mercancia: ['cost_of_sales'],
  alquiler: ['rent'],
  vivienda: ['rent'],
  electricidad: ['utilities'],
  agua: ['utilities'],
  servicios: ['utilities'],
  servicios_basicos: ['utilities'],
  internet: ['communications'],
  telefono: ['communications'],
  nomina: ['payroll'],
  salarios: ['payroll'],
  tss: ['social_security'],
  impuestos: ['taxes_expense'],
  retenciones: ['withholding_payable'],
  contador: ['fees'],
  honorarios: ['fees'],
  transporte: ['transport'],
  vehiculo: ['transport'],
  viaticos: ['transport'],
  mantenimiento: ['maintenance'],
  suministros: ['supplies'],
  materiales: ['supplies'],
  publicidad: ['advertising'],
  comisiones: ['bank_fees'],
  gastos_bancarios: ['bank_fees'],
  pago_prestamo: ['loans'],
  deudas: ['loans'],
  retiro_dueno: ['owner_draws'],
  software: ['software'],
  suscripciones: ['software'],
  seguros: ['insurance'],
  seguro: ['insurance'],
  ayuda_social: ['aid'],
  familia: ['family'],
  eventos: ['events'],
  construccion: ['construction'],
  supermercado: ['groceries'],
  restaurantes: ['restaurants'],
  salud: ['health'],
  educacion: ['education'],
  ropa: ['clothing'],
  hogar: ['household'],
  regalos_donaciones: ['gifts_out'],
  otros_gastos: ['other_expense'],
};

// Palabras de la etiqueta, sin tildes. Se prueban en orden: lo específico antes que lo general.
const IN_WORDS: ReadonlyArray<readonly [RegExp, Target]> = [
  [/\binteres/, ['interest_income']],
  [/\bprestamos?\b/, ['loans']],
  [/\b(aportes?|capital|inversion del? (dueno|socios?))\b/, ['owner_contributions', 'grants', 'other_income']],
  [/\b(anticipos?|avances?|depositos? de clientes?)\b/, ['customer_advances']],
  [/\b(diezmos?|ofrendas?|donacion(es)?|donativos?)\b/, ['donations_in', 'other_income']],
  [/\b(cuotas?|membresias?)\b/, ['dues', 'sales']],
  [/\b(rifas?|actividad(es)?|eventos?|kermes)\b/, ['activities', 'sales', 'other_income']],
  [/\bsubvencion(es)?\b/, ['grants', 'other_income']],
  [/\b(salarios?|sueldos?|nomina|quincena)\b/, ['salary', 'other_income']],
  [/\bremesas?\b/, ['remittances', 'other_income']],
  [/\bregalos?\b/, ['gifts_in', 'other_income']],
  [/\b(honorarios?|consultas?|asesorias?|servicios?|recargas?|reparacion(es)?|instalacion(es)?|trabajos?|iguala)\b/, ['services', 'side_income']],
  [/\b(ventas?|vendido|mostrador|delivery|pedidos?|cobros?)\b/, ['sales', 'services', 'side_income']],
  [/\b(alquiler(es)?|rentas?|reembolsos?|devolucion(es)?|otros?|propinas?|comision(es)?)\b/, ['other_income']],
];

const OUT_WORDS: ReadonlyArray<readonly [RegExp, Target]> = [
  [/\b(retiros?|dividendos?)\b/, ['owner_draws']],
  [/\binteres/, ['interest_expense']],
  [/\bprestamos?\b/, ['loans']],
  [/\bretencion(es)?\b/, ['withholding_payable']],
  [/\b(tss|seguridad social|afp|sfs|infotep)\b/, ['social_security', 'payroll']],
  [/\b(itbis|isr|impuestos?|dgii|ayuntamiento|tasas?|arbitrios?)\b/, ['taxes_expense']],
  [/\bcomision(es)?( de)? (banc|tarjeta|del banco)|\b(cargos?|gastos?) banc|\bbanco\b/, ['bank_fees']],
  [/\b(nomina|salarios?|sueldos?|empleados?|jornales?|vacaciones|regalia|liquidacion(es)?)\b/, ['payroll']],
  [/\b(mercancias?|inventario|suplidor(es)?|proveedor(es)?|materia prima|reventa|costo)\b/, ['cost_of_sales', 'other_expense']],
  [/\b(supermercado|colmado|comida|alimentos?|compra del? (mes|semana))\b/, ['groceries', 'supplies']],
  [/\b(restaurantes?|salidas?|cafe|almuerzos?|cenas?|entretenimiento|diversion)\b/, ['restaurants', 'other_expense']],
  [/\bseguros?\b/, ['insurance']],
  [/\b(telefonos?|celular(es)?|internet|cable|telecable|datos)\b/, ['communications']],
  [/\b(electricidad|luz|agua|gas|basura|servicios basicos|energia|planta|inversor)\b/, ['utilities']],
  [/\b(alquiler(es)?|rentas?|hipoteca|vivienda|local)\b/, ['rent']],
  [/\b(transportes?|combustible|gasolina|gasoil|pasajes?|uber|taxi|peajes?|viaticos?|fletes?|envios?|parqueos?|delivery)\b/, ['transport']],
  [/\b(mantenimiento|reparacion(es)?|repuestos?|taller)\b/, ['maintenance', 'household']],
  [/\b(publicidad|mercadeo|marketing|anuncios?|promocion(es)?)\b/, ['advertising', 'other_expense']],
  [/\b(contador(a|es)?|abogad[oa]s?|honorarios?|asesorias?|notario|legal(es)?)\b/, ['fees', 'other_expense']],
  [/\b(software|suscripcion(es)?|aplicacion(es)?|programas?|licencias?|dominio|hosting)\b/, ['software']],
  [/\b(suministros?|materiales?|papeleria|empaques?|limpieza|oficina|fundas?)\b/, ['supplies', 'household']],
  [/\b(construccion(es)?|obras?)\b/, ['construction', 'maintenance']],
  [/\b(ayudas?|donacion(es)?|regalos?|diezmos?|ofrendas?)\b/, ['aid', 'gifts_out', 'other_expense']],
  [/\b(eventos?|actividad(es)?)\b/, ['events', 'other_expense']],
  [/\b(salud|farmacia|medic[oa]s?|medicinas?|medicamentos?|clinica|dentista)\b/, ['health', 'other_expense']],
  [/\b(educacion|colegio|escuela|universidad|cursos?|utiles)\b/, ['education', 'other_expense']],
  [/\b(ropa|calzado|zapatos?)\b/, ['clothing', 'other_expense']],
  [/\b(hogar|casa|muebles?)\b/, ['household', 'other_expense']],
  [/\b(equipos?|mobiliario|computadoras?|laptop|nevera|freezer|vehiculos?|motor)\b/, ['equipment', 'household']],
  [/\bdepreciacion\b/, ['depreciation']],
  [/\b(otros?|varios|miscelaneos?|imprevistos?)\b/, ['other_expense']],
];

export interface ProposableOption {
  key: string | null;
  label: string;
  appliesTo: AppliesTo;
}

/** Sentido propio de una categoría; null si sirve para los dos. */
export const naturalDirection = (o: Pick<ProposableOption, 'appliesTo'>): Direction | null => (o.appliesTo === 'both' ? null : o.appliesTo);

/** Clave de la cuenta que se propone para esa categoría en ese sentido, o null si no se reconoce. */
export function proposeAccount(option: ProposableOption, direction: Direction, available: ReadonlySet<string>): string | null {
  const first = (target: Target | undefined): string | null => target?.find((k) => available.has(k)) ?? null;
  const keys = direction === 'in' ? IN_KEYS : OUT_KEYS;
  const byKey = option.key !== null && Object.hasOwn(keys, option.key) ? first(keys[option.key]) : null;
  if (byKey !== null) return byKey;
  const label = normalizeSearch(option.label);
  for (const [pattern, target] of direction === 'in' ? IN_WORDS : OUT_WORDS) {
    if (!pattern.test(label)) continue;
    const found = first(target);
    if (found !== null) return found;
  }
  return null;
}
