// Un libro pequeño e inventado para probar la captura por texto. Hoy es martes 22 de diciembre de 2026.
import type { AppliesTo, Field, FieldOption, FieldRole, FieldType } from '../types';
import { parseQuickText } from './parse';
import type { QuickDraft, QuickSuggestion, QuickTextContext } from './types';

export const TODAY = '2026-12-22';

const option = (fieldId: string, label: string, appliesTo: AppliesTo, i: number, extra: Partial<FieldOption> = {}): FieldOption => ({
  id: label, fieldId, key: null, label, color: null, appliesTo, sortOrder: i, active: true, mergedIntoId: null, ...extra,
});
export const field = (id: string, type: FieldType, role: FieldRole | null, options: ReadonlyArray<readonly [string, AppliesTo]> = [], extra: Partial<Field> = {}): Field => ({
  id, workspaceId: 'ws', key: id, label: id, type, role, appliesTo: 'both', sortOrder: 0, showInList: true, active: true, deactivatedAt: null,
  options: options.map(([label, applies], i) => option(id, label, applies, i)), ...extra,
});

export const FIELDS: Field[] = [
  field('Categoría', 'list', 'category', [
    ['Ventas', 'in'], ['Cobros de ventas a crédito', 'in'], ['Préstamo recibido', 'in'], ['Otros ingresos', 'in'], ['Compra de mercancía', 'out'],
    ['Alquiler del local', 'out'], ['Electricidad', 'out'], ['Agua', 'out'], ['Internet y teléfono', 'out'], ['Nómina', 'out'], ['Transporte y combustible', 'out'],
    ['Suministros y empaques', 'out'], ['Comisiones bancarias', 'out'], ['Pago de préstamo', 'out'], ['Otros gastos', 'out'],
  ]),
  field('Método de pago', 'list', 'payment_method', [['Efectivo', 'both'], ['Transferencia', 'both'], ['Tarjeta de crédito', 'both'], ['Cheque', 'both']]),
  field('Cliente o proveedor', 'list', 'contact', [['Distribuidora Sol', 'out'], ['Ana Pérez', 'both'], ['Ferretería Central', 'out']]),
  field('Comprobante', 'text', 'reference'),
  field('Conciliado', 'bool', 'reconciled'),
];

export const ACCOUNTS: QuickTextContext['accounts'] = [
  { id: 'caja', name: 'Caja', type: 'cash', archivedAt: null },
  { id: 'banco', name: 'Banco', type: 'bank', archivedAt: null },
  { id: 'tarjeta', name: 'Tarjeta de crédito', type: 'card', archivedAt: null },
  { id: 'ahorros', name: 'Ahorros', type: 'savings', archivedAt: null },
  { id: 'vieja', name: 'Cooperativa', type: 'savings', archivedAt: '2026-01-01T00:00:00.000Z' },
];

export const list = (optionId: string) => ({ type: 'list', optionId }) as const;

export const SUGGESTIONS: QuickSuggestion[] = [
  { description: 'Hielo para la nevera', uses: 40, kind: 'expense', accountId: 'caja', lastValues: { Categoría: list('Suministros y empaques'), 'Método de pago': list('Efectivo') } },
  { description: 'Pan del día', uses: 90, kind: 'expense', accountId: 'caja', lastValues: { Categoría: list('Compra de mercancía'), Comprobante: { type: 'text', value: 'B01' } } },
  { description: 'Clases de baile', uses: 3, kind: 'income', accountId: 'banco', lastValues: { Categoría: list('Otros ingresos') } },
  { description: 'Ajuste', uses: 5, kind: 'income', accountId: 'caja', lastValues: {} },
  { description: 'Ajuste', uses: 5, kind: 'expense', accountId: 'caja', lastValues: {} },
];

export const CTX: QuickTextContext = {
  today: TODAY, currency: { code: 'DOP', minorDigits: 2, symbol: 'RD$' }, accounts: ACCOUNTS, fields: FIELDS, suggestions: SUGGESTIONS,
};

export const read = (text: string, ctx: Partial<QuickTextContext> = {}) => parseQuickText(text, { ...CTX, ...ctx });

export function one(text: string, ctx: Partial<QuickTextContext> = {}): QuickDraft {
  const r = read(text, ctx);
  if (r.drafts.length !== 1) throw new Error(`se esperaba un borrador y hay ${r.drafts.length}: ${text}`);
  return r.drafts[0]!;
}

/** Un borrador en corto: solo los valores. */
export function brief(d: QuickDraft) {
  return {
    kind: d.kind?.value ?? null,
    amount: d.amountMinor?.value ?? null,
    date: d.date?.value ?? null,
    account: d.accountId?.value ?? null,
    to: d.toAccountId?.value ?? null,
    text: d.description?.value ?? null,
    category: ((v) => (v?.type === 'list' ? v.optionId : null))(d.values['Categoría']?.value),
  };
}
