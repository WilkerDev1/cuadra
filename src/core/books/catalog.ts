// Catálogo de cuentas de serie (docs/PLAN-0.2.md §9.1). Puro: aquí no hay base de datos.
//
// Cada cuenta lleva una clave estable (`system_key`). El motor usa las de ENGINE_KEYS; las demás existen para que las
// categorías de las plantillas tengan a dónde ir. Se les puede cambiar el nombre y el código, la clave no cambia.
//
// El código dice dónde se presenta la cuenta: el primer número es la clase (1 activo … 6 gasto) y el segundo separa
// lo corriente de lo no corriente (1.1 y 1.2, 2.1 y 2.2) y las ventas de los otros ingresos (4.1 y 4.2).
import type { LedgerClass } from '../types';

export type ChartKind = 'business' | 'professional' | 'organization' | 'personal';

/** Cuentas que el motor necesita siempre: no se archivan. */
export const ENGINE_KEYS = [
  'receivable',
  'payable',
  'vat_advance',
  'vat_payable',
  'withholding_advance',
  'withholding_payable',
  'opening_equity',
  'retained_earnings',
  'other_income',
  'interest_income',
  'interest_expense',
  'bad_debts',
  'cash_over_short',
  'unclassified_in',
  'unclassified_out',
] as const;
export type EngineKey = (typeof ENGINE_KEYS)[number];
const ENGINE: ReadonlySet<string> = new Set(ENGINE_KEYS);
export const isEngineKey = (key: string | null): key is EngineKey => key !== null && ENGINE.has(key);

/** Cuentas que restan dentro de su clase: su saldo natural es el contrario. */
export const CONTRA_KEYS: ReadonlySet<string> = new Set(['doubtful_allowance', 'accumulated_depreciation', 'owner_draws']);
/** Pueden quedar de un lado o del otro sin que sea un error. */
export const TWO_SIDED_KEYS: ReadonlySet<string> = new Set(['cash_over_short', 'opening_equity', 'retained_earnings', 'unclassified_in', 'unclassified_out']);

export interface ChartAccount {
  key: string;
  code: string;
  name: string;
  class: LedgerClass;
}

const CLASS_BY_DIGIT: Record<string, LedgerClass> = { 1: 'asset', 2: 'liability', 3: 'equity', 4: 'income', 5: 'cost', 6: 'expense' };
export const CLASS_DIGIT: Record<LedgerClass, string> = { asset: '1', liability: '2', equity: '3', income: '4', cost: '5', expense: '6' };
/** Los saldos de estas clases suben por el debe; los de las demás, por el haber. */
export const isDebitClass = (c: LedgerClass): boolean => c === 'asset' || c === 'cost' || c === 'expense';
/** Cuentas de resultado: empiezan de cero cada año fiscal. */
export const isResultClass = (c: LedgerClass): boolean => c === 'income' || c === 'cost' || c === 'expense';

/** Dónde van las cuentas de dinero que se crean solas. */
export const MONEY_PREFIX = '1.1.1';
export const CARD_PREFIX = '2.1.2';
/** La que guarda un san, junto a por cobrar: no es dinero que se tenga, es dinero que le deben (o que debe, si ya cobró). */
export const HELD_PREFIX = '1.1.2';

type Row = readonly [key: string, code: string, name: string];
const rows = (...list: Row[]): Row[] => list;

const COMMON = rows(
  ['receivable', '1.1.2.01', 'Cuentas por cobrar'],
  ['vat_advance', '1.1.4.01', 'ITBIS adelantado'],
  ['withholding_advance', '1.1.4.02', 'Retenciones a favor'],
  ['payable', '2.1.1.01', 'Cuentas por pagar'],
  ['vat_payable', '2.1.3.01', 'ITBIS por pagar'],
  ['withholding_payable', '2.1.3.02', 'Retenciones por pagar'],
  ['loans', '2.2.1.01', 'Préstamos por pagar'],
  ['opening_equity', '3.1.01', 'Capital inicial'],
  ['retained_earnings', '3.2.01', 'Resultados acumulados'],
  ['other_income', '4.2.01', 'Otros ingresos'],
  ['interest_income', '4.2.02', 'Intereses ganados'],
  ['unclassified_in', '4.9.01', 'Entradas sin clasificar'],
  ['interest_expense', '6.8.01', 'Intereses pagados'],
  ['bank_fees', '6.8.02', 'Cargos bancarios'],
  ['bad_debts', '6.8.03', 'Cuentas incobrables'],
  ['cash_over_short', '6.8.04', 'Faltantes y sobrantes'],
  ['other_expense', '6.8.09', 'Otros gastos'],
  ['unclassified_out', '6.9.01', 'Salidas sin clasificar'],
);

/** Lo que solo tiene sentido si hay negocio. */
const FIRM = rows(
  ['doubtful_allowance', '1.1.2.02', 'Provisión para cuentas incobrables'],
  ['prepaid', '1.1.5.01', 'Gastos pagados por adelantado'],
  ['equipment', '1.2.1.01', 'Mobiliario y equipos'],
  ['accumulated_depreciation', '1.2.1.02', 'Depreciación acumulada'],
  ['customer_advances', '2.1.4.01', 'Anticipos de clientes'],
  ['payroll', '6.1.01', 'Sueldos y salarios'],
  ['social_security', '6.1.02', 'Seguridad social (TSS)'],
  ['rent', '6.2.01', 'Alquiler'],
  ['utilities', '6.2.02', 'Electricidad y agua'],
  ['communications', '6.2.03', 'Internet y teléfono'],
  ['maintenance', '6.2.04', 'Mantenimiento y reparaciones'],
  ['supplies', '6.3.01', 'Materiales y suministros'],
  ['transport', '6.3.02', 'Transporte y combustible'],
  ['advertising', '6.3.03', 'Publicidad'],
  ['fees', '6.3.04', 'Honorarios profesionales'],
  ['software', '6.3.05', 'Programas y suscripciones'],
  ['insurance', '6.3.06', 'Seguros'],
  ['taxes_expense', '6.4.01', 'Impuestos y tasas'],
  ['depreciation', '6.5.01', 'Depreciación'],
);

const CHARTS: Record<ChartKind, Row[]> = {
  business: rows(
    ...FIRM,
    ['inventory', '1.1.3.01', 'Inventario de mercancía'],
    ['owner_contributions', '3.1.02', 'Aportes del dueño'],
    ['owner_draws', '3.1.03', 'Retiros del dueño'],
    ['sales', '4.1.01', 'Ventas'],
    ['services', '4.1.02', 'Servicios'],
    ['cost_of_sales', '5.1.01', 'Compra de mercancía'],
  ),
  professional: rows(
    ...FIRM,
    ['owner_contributions', '3.1.02', 'Aportes de socios'],
    ['owner_draws', '3.1.03', 'Retiros de socios'],
    ['services', '4.1.01', 'Venta de servicios'],
    ['sales', '4.1.02', 'Venta de bienes'],
    ['cost_of_sales', '5.1.01', 'Costo de bienes y servicios'],
  ),
  organization: rows(
    ...FIRM,
    ['donations_in', '4.1.01', 'Ofrendas y donaciones'],
    ['dues', '4.1.02', 'Cuotas de miembros'],
    ['activities', '4.1.03', 'Actividades'],
    ['grants', '4.1.04', 'Subvenciones y aportes'],
    ['construction', '1.2.1.03', 'Obras y construcción'],
    ['aid', '6.3.07', 'Ayuda social'],
    ['events', '6.3.08', 'Gastos de actividades'],
  ),
  personal: rows(
    ['salary', '4.1.01', 'Salario'],
    ['side_income', '4.1.02', 'Trabajos extra'],
    ['remittances', '4.1.03', 'Remesas'],
    ['pension', '4.1.04', 'Pensión'],
    ['own_business', '4.1.05', 'Negocio propio'],
    ['gifts_in', '4.2.03', 'Regalos recibidos'],
    ['groceries', '6.1.01', 'Supermercado y colmado'],
    ['restaurants', '6.1.02', 'Restaurantes y salidas'],
    ['rent', '6.2.01', 'Vivienda'],
    ['utilities', '6.2.02', 'Luz, agua y gas'],
    ['communications', '6.2.03', 'Internet y teléfono'],
    ['household', '6.2.04', 'Hogar'],
    ['transport', '6.3.01', 'Transporte y combustible'],
    ['health', '6.3.02', 'Salud y farmacia'],
    ['insurance', '6.3.03', 'Seguros'],
    ['education', '6.3.04', 'Educación'],
    ['clothing', '6.3.05', 'Ropa y calzado'],
    ['software', '6.3.06', 'Suscripciones'],
    ['gifts_out', '6.3.07', 'Regalos y donaciones'],
    ['family', '6.3.08', 'Ayuda a la familia'],
    ['taxes_expense', '6.4.01', 'Impuestos y tasas'],
  ),
};
/** En lo personal, los mismos conceptos con palabras de casa. */
const PERSONAL_NAMES: Record<string, string> = { receivable: 'Me deben', payable: 'Debo', opening_equity: 'Lo que tenía al empezar', retained_earnings: 'Acumulado de años anteriores' };

const KIND_BY_TEMPLATE: Record<string, ChartKind> = { negocio: 'business', despacho: 'professional', organizacion: 'organization', personal: 'personal' };
/** El catálogo que toca según la plantilla con la que nació el espacio. En blanco o desconocida: el de negocio. */
export const chartKindOf = (templateId: string | null): ChartKind => (templateId === null ? undefined : KIND_BY_TEMPLATE[templateId]) ?? 'business';

export function defaultChart(kind: ChartKind): ChartAccount[] {
  return [...COMMON, ...CHARTS[kind]]
    .map(([key, code, name]) => ({ key, code, name: (kind === 'personal' ? PERSONAL_NAMES[key] : undefined) ?? name, class: CLASS_BY_DIGIT[code[0]!]! }))
    .sort((a, b) => compareCodes(a.code, b.code));
}

// ── Códigos ──────────────────────────────────────────────────────────────────────────

/** Números separados por puntos y sin empezar por cero: lo que admite el esquema, sin puntos sueltos. */
export const isLedgerCode = (code: unknown): code is string => typeof code === 'string' && code.length <= 30 && /^[1-9]\d*(\.\d+)*$/.test(code);

/** Orden del catálogo: tramo a tramo como números (1.1.2 antes que 1.1.10). */
export function compareCodes(a: string, b: string): number {
  const x = a.split('.');
  const y = b.split('.');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    const d = Number(x[i]) - Number(y[i]);
    if (d !== 0) return d;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/** El siguiente código libre bajo un prefijo: 1.1.1 → 1.1.1.01, 1.1.1.02… */
export function nextCode(prefix: string, used: Iterable<string>): string {
  const taken = new Set(used);
  let last = 0;
  for (const code of taken) {
    const tail = code.startsWith(`${prefix}.`) ? code.slice(prefix.length + 1) : '';
    if (/^\d+$/.test(tail)) last = Math.max(last, Number(tail));
  }
  for (let n = last + 1; ; n++) {
    const code = `${prefix}.${String(n).padStart(2, '0')}`;
    if (!taken.has(code)) return code;
  }
}

/** Grupo de una cuenta nueva de esa clase si no se dice otro. */
export const DEFAULT_PREFIX: Record<LedgerClass, string> = { asset: '1.1.5', liability: '2.1.4', equity: '3.1', income: '4.1', cost: '5.1', expense: '6.3' };

export type BalanceGroup = 'current' | 'non_current';
/** 1.2 y 2.2 en adelante son a largo plazo. */
export const balanceGroupOf = (code: string): BalanceGroup => (Number(code.split('.')[1] ?? '1') >= 2 ? 'non_current' : 'current');
/** 4.2 en adelante no son ventas: otros ingresos, intereses y lo que está sin clasificar. */
export const isOtherIncomeCode = (code: string): boolean => Number(code.split('.')[1] ?? '1') >= 2;
