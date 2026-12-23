// Lo que entiende el analizador de la app, listo para pintarlo: qué trozo del texto dice qué y qué se anotaría.
// Se usa al compilar (el HTML ya llega leído) y en la página, mientras se escribe.
import { parseQuickText } from '../../../src/core/quicktext';
import type { AppliesTo, Field } from '../../../src/core/types';

export type Role = 'in' | 'out' | 'move' | 'amount' | 'date' | 'what' | 'where';

export interface Segment {
  text: string;
  role: Role | null;
}

export interface Line {
  kind: 'income' | 'expense' | 'transfer' | null;
  cents: number | null;
  /** Fecha escrita, 'YYYY-MM-DD'. Sin ella, hoy. */
  date: string | null;
  what: string;
  category: string;
  where: string;
}

export interface Reading {
  segments: Segment[];
  lines: Line[];
}

/** Las categorías de la plantilla de negocio que hacen falta aquí. */
const CATEGORIES: ReadonlyArray<readonly [string, AppliesTo]> = [
  ['Ventas', 'in'], ['Otros ingresos', 'in'], ['Compra de mercancía', 'out'], ['Alquiler del local', 'out'], ['Electricidad', 'out'], ['Agua', 'out'],
  ['Internet y teléfono', 'out'], ['Nómina', 'out'], ['Transporte y combustible', 'out'], ['Suministros y empaques', 'out'], ['Otros gastos', 'out'],
];
const CATEGORY: Field = {
  id: 'category', workspaceId: '', key: 'category', label: 'Categoría', type: 'list', role: 'category', appliesTo: 'both', sortOrder: 0,
  showInList: true, active: true, deactivatedAt: null,
  options: CATEGORIES.map(([label, appliesTo], i) => ({
    id: label, fieldId: 'category', key: null, label, color: null, appliesTo, sortOrder: i, active: true, mergedIntoId: null,
  })),
};
const ACCOUNTS = [
  { id: 'Caja', name: 'Caja', type: 'cash', archivedAt: null },
  { id: 'Banco', name: 'Banco', type: 'bank', archivedAt: null },
  { id: 'Tarjeta', name: 'Tarjeta', type: 'card', archivedAt: null },
  { id: 'Ahorros', name: 'Ahorros', type: 'savings', archivedAt: null },
] as const;

const KIND_ROLE = { income: 'in', expense: 'out', transfer: 'move' } as const;
/** Si dos datos salen de la misma palabra, manda el primero de esta lista. */
const ORDER: readonly Role[] = ['amount', 'date', 'where', 'in', 'out', 'move', 'what'];

export function read(input: string, today: string): Reading {
  const { text, drafts } = parseQuickText(input, {
    today, currency: { code: 'DOP', minorDigits: 2, symbol: 'RD$' }, accounts: ACCOUNTS, fields: [CATEGORY], suggestions: [],
  });

  const roles = new Array<Role | null>(text.length).fill(null);
  const said: Array<{ role: Role; start: number; end: number }> = [];
  for (const d of drafts) {
    const add = (role: Role, spans: ReadonlyArray<{ start: number; end: number }> | undefined) =>
      spans?.forEach(({ start, end }) => said.push({ role, start, end }));
    add('amount', d.amountMinor?.spans);
    add('date', d.date?.spans);
    add('where', d.accountId?.spans);
    add('where', d.toAccountId?.spans);
    if (d.kind) add(KIND_ROLE[d.kind.value], d.kind.spans);
    add('what', d.description?.spans);
  }
  // Un trozo que contiene a otros (el aviso entero, para la cuenta) no dice de dónde salió nada.
  const exact = said.filter((a) => !said.some((b) => b !== a && b.role !== a.role && b.start >= a.start && b.end <= a.end && b.end - b.start < a.end - a.start));
  exact.sort((a, b) => ORDER.indexOf(b.role) - ORDER.indexOf(a.role));
  for (const { role, start, end } of exact) roles.fill(role, start, end);

  const segments: Segment[] = [];
  for (let i = 0; i < text.length; i++) {
    const role = roles[i] ?? null;
    const last = segments.at(-1);
    // Palabra a palabra: así una marca puede seguir en el renglón de abajo.
    const breaks = role !== null && text[i - 1] === ' ';
    if (last && last.role === role && !breaks) last.text += text[i];
    else segments.push({ text: text[i] ?? '', role });
  }

  const lines = drafts.map((d): Line => {
    const category = d.values['category']?.value;
    const [from, to] = [d.accountId?.value ?? '', d.toAccountId?.value ?? ''];
    const where = d.kind?.value === 'transfer' ? `${from || '¿?'} a ${to || '¿?'}` : from;
    return {
      kind: d.kind?.value ?? null,
      cents: d.amountMinor?.value ?? null,
      date: d.date?.value ?? null,
      what: d.description?.value ?? (d.kind?.value === 'transfer' ? 'Transferencia' : ''),
      category: category?.type === 'list' ? category.optionId : '',
      where,
    };
  });
  return { segments, lines };
}

export const signed = ({ kind, cents }: Line): number => (cents === null ? 0 : kind === 'expense' ? -cents : kind === 'income' ? cents : 0);

const day = (date: Date): string => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
export const todayIso = (): string => day(new Date());

const short = new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** «Hoy», «Ayer» o «15 nov». */
export function dayName(iso: string | null, today: string): string {
  if (iso === null || iso === today) return 'Hoy';
  const at = new Date(`${iso}T00:00:00Z`);
  if (new Date(`${today}T00:00:00Z`).getTime() - at.getTime() === 86_400_000) return 'Ayer';
  return short.format(at).replace('.', '');
}
