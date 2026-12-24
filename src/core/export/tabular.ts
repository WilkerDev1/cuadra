// Tablas neutras para exportar (ARCHITECTURE.md 3.5): listados, resúmenes, informes e historial → Sheet.
// Sin DOM ni librerías: la feature de informes pasa cada Sheet a papaparse (CSV) o write-excel-file (XLSX).
//
// - El dinero va en unidad menor (entero); `Sheet.currency` dice cuántos decimales tiene y el escritor aplica
//   el formato. Para CSV, `sheetToRows` lo convierte a texto decimal canónico ("1234.50") sin flotantes.
// - Fechas de calendario como 'YYYY-MM-DD'; marcas del sistema como texto ISO.
// - Los textos salen de `t(clave)`; si no hay traducción (t ausente o devuelve la clave) se usa el español
//   por defecto de LABELS_ES, así la exportación nunca muestra claves crudas.
import { toIsoDate } from '../dates';
import { FISCAL_LABELS } from './fiscal-labels';
import { Money } from '../money';
import type {
  Account,
  AuditEntry,
  Currency,
  Field,
  FieldValue,
  Id,
  IsoDate,
  SummaryGroup,
  SummaryResult,
  TransactionRow,
  TxKind,
} from '../types';
import type { ReportDocument } from '../services/reports';

export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string;

/** 'number' (añadido por 2C): cantidades de campos numéricos, que pueden tener decimales. */
export type ColumnType = 'text' | 'date' | 'money' | 'integer' | 'number';
export type Cell = string | number | null;

export interface SheetColumn {
  /** Clave estable de la columna ('date', 'in', o el id del campo). */
  key: string;
  header: string;
  type: ColumnType;
  width?: number;
}

export interface Sheet {
  name: string;
  columns: SheetColumn[];
  /** Dinero en unidad menor; el escritor aplica formato. */
  rows: Cell[][];
  /** Moneda de las columnas 'money' (decimales y símbolo). */
  currency?: Currency;
  /** Celdas que en Excel son una fórmula. Su valor ya calculado sigue en `rows` (o en `footer`): es el que lee el CSV. */
  formulas?: SheetFormula[];
  /** Filas de totales solo para Excel. En un CSV serían movimientos para quien lo lea. */
  footer?: Cell[][];
}

export interface SheetFormula {
  /** Índice en `rows`; los que siguen al último son los de `footer`. */
  row: number;
  column: number;
  /** Sin el «=», con los nombres en inglés que guarda el archivo. */
  formula: string;
}

/** Celda de Excel de una de `rows`: la cabecera ocupa la fila 1. */
function cellRef(row: number, column: number): string {
  let letters = '';
  for (let n = column + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return `${letters}${row + 2}`;
}
/** Columna entera de datos: las primeras `count` filas. */
const columnRef = (column: number, count: number) => `${cellRef(0, column)}:${cellRef(count - 1, column)}`;

export const LABELS_ES: Readonly<Record<string, string>> = {
  ...FISCAL_LABELS,
  'export.sheet.movements': 'Movimientos',
  'export.sheet.voided': 'Anulados',
  'export.sheet.summary': 'Resumen',
  'export.sheet.statement': 'Estado',
  'export.sheet.byAccount': 'Cuentas',
  'export.sheet.transfers': 'Transferencias',
  'export.sheet.audit': 'Historial',
  'export.col.date': 'Fecha',
  'export.col.scheduled': 'Con lo ya fechado',
  'export.col.seq': 'Nº',
  'export.col.account': 'Cuenta',
  'export.col.kind': 'Tipo',
  'export.col.description': 'Descripción',
  'export.col.in': 'Entrada',
  'export.col.out': 'Salida',
  'export.col.net': 'Neto',
  'export.col.running': 'Saldo',
  'export.col.counterpart': 'Contrapartida',
  'export.col.notes': 'Notas',
  'export.col.part': 'Parte',
  'export.col.status': 'Estado',
  'export.col.voidReason': 'Motivo de anulación',
  'export.col.count': 'Movimientos',
  'export.col.group': 'Grupo',
  'export.col.split': 'Detalle',
  'export.col.concept': 'Concepto',
  'export.col.amount': 'Monto',
  'export.col.from': 'Desde',
  'export.col.to': 'Hacia',
  'export.col.at': 'Fecha y hora',
  'export.col.action': 'Acción',
  'export.col.entity': 'Elemento',
  'export.col.message': 'Detalle',
  'export.col.changes': 'Cambios',
  'export.col.author': 'Hecho con',
  'export.author.unnamed': 'Asistente',
  'export.author.cli': 'Terminal',
  'export.author.android': 'Teléfono',
  'export.col.periodOpening': 'Saldo inicial del periodo',
  'export.col.openingsInPeriod': 'Saldos iniciales en el periodo',
  'export.col.transfersIn': 'Transferencias entrantes',
  'export.col.transfersOut': 'Transferencias salientes',
  'export.col.closing': 'Saldo final',
  'export.kind.income': 'Entrada',
  'export.kind.expense': 'Salida',
  'export.kind.transfer': 'Transferencia',
  'export.kind.opening': 'Saldo inicial',
  'export.status.active': 'Activo',
  'export.status.voided': 'Anulado',
  'export.status.scheduled': 'Programado',
  'export.part': '{part} de {parts}',
  'export.bool.true': 'Sí',
  'export.bool.false': 'No',
  'export.total': 'Total',
  'export.total.transfers': 'Total transferencias',
  'export.total.opening': 'Total saldos iniciales',
  'export.total.scheduled': 'Total programado',
  'export.meta.workspace': 'Espacio: {name}',
  'export.meta.owner': 'Titular: {name}',
  'export.meta.period': 'Periodo: {label}',
  'export.meta.generatedAt': 'Generado: {at}',
  'export.meta.filter': 'Filtro: {text}',
  'export.meta.unfiltered': 'Sin filtros',
  // ── Libros (books.ts). Los 'books.*' son copia de src/i18n/es/books.ts; una prueba vigila que no se separen. ──
  'export.sheet.books': 'Libros',
  'export.sheet.income': 'Resultados',
  'export.sheet.balance': 'Balance general',
  'export.sheet.cash': 'Flujo de efectivo',
  'export.sheet.trial': 'Balanza',
  'export.sheet.journal': 'Diario',
  'export.sheet.ledger': 'Mayor',
  'export.col.document': 'Documento',
  'export.col.period': 'Periodo',
  'export.col.basis': 'Qué cuenta',
  'export.col.code': 'Código',
  'export.col.class': 'Clase',
  'export.col.change': 'Cambio',
  'export.col.entry': 'Asiento',
  'export.col.memo': 'Detalle',
  'export.col.source': 'De dónde sale',
  'export.col.against': 'Contra',
  'export.col.debit': 'Debe',
  'export.col.credit': 'Haber',
  'export.col.openingDebit': 'Saldo inicial, debe',
  'export.col.openingCredit': 'Saldo inicial, haber',
  'export.col.closingDebit': 'Saldo final, debe',
  'export.col.closingCredit': 'Saldo final, haber',
  'export.books.range': '{from} a {to}',
  'export.books.until': 'Hasta el {to}',
  'export.books.opening': 'Saldo inicial',
  'export.books.totalIncome': 'Total de ingresos',
  'export.books.totalCost': 'Total del costo',
  'export.books.totalOtherIncome': 'Total de otros ingresos',
  'export.books.totalExpense': 'Total de gastos',
  'export.books.total_operating': 'Total de operación',
  'export.books.total_investing': 'Total de inversión',
  'export.books.total_financing': 'Total de financiación',
  'books.basis.accrual': 'Cuenta lo que se vendió y se gastó, aunque no se haya cobrado o pagado',
  'books.basis.cash': 'Cuenta el dinero cuando se mueve',
  'books.class.asset': 'Activo',
  'books.class.liability': 'Pasivo',
  'books.class.equity': 'Patrimonio',
  'books.class.income': 'Ingresos',
  'books.class.cost': 'Costos',
  'books.class.expense': 'Gastos',
  'books.source.movement': 'Movimiento n.º {seq}',
  'books.source.debt': 'Deuda',
  'books.source.invoice': 'Factura n.º {number}',
  'books.source.journal': 'Asiento n.º {number}',
  'books.income.income': 'Ingresos',
  'books.income.cost': 'Costo de lo vendido',
  'books.income.gross': 'Ganancia bruta',
  'books.income.other_income': 'Otros ingresos',
  'books.income.expense': 'Gastos',
  'books.income.net': 'Resultado',
  'books.income.net.scheduled': 'Resultado con lo ya fechado',
  'books.balance.current': 'Corriente',
  'books.balance.non_current': 'No corriente',
  'books.balance.assets': 'Total activo',
  'books.balance.liabilities': 'Total pasivo',
  'books.balance.equity': 'Total patrimonio',
  'books.balance.liabilitiesAndEquity': 'Total pasivo y patrimonio',
  'books.balance.accumulated': 'Resultados de años anteriores',
  'books.balance.year_result': 'Resultado del ejercicio',
  'books.cash.opening': 'Dinero al empezar',
  'books.cash.operating': 'Operación',
  'books.cash.investing': 'Inversión',
  'books.cash.financing': 'Financiación',
  'books.cash.openingBalances': 'Saldos iniciales anotados en el periodo',
  'books.cash.net': 'Aumento o disminución',
  'books.cash.net.scheduled': 'Aumento o disminución con lo ya fechado',
  'books.cash.closing': 'Dinero al terminar',
  'export.unknownAccount': '(cuenta desconocida)',
  'export.unknownOption': '(opción desconocida)',
};

function interpolate(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

/** Texto de una clave: la traducción de `t` si la hay, si no el español por defecto. */
export function label(t: Translate | undefined, key: string, params?: Readonly<Record<string, string | number>>): string {
  const translated = t?.(key, params);
  if (translated !== undefined && translated !== key) return translated;
  const fallback = LABELS_ES[key];
  return fallback === undefined ? key : interpolate(fallback, params);
}

/** Nombre de hoja válido para Excel: ≤ 31 caracteres, sin : \ / ? * [ ], único dentro del libro. */
export function sheetName(name: string, taken: Set<string> = new Set()): string {
  const clean = name.replace(/[:\\/?*[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Hoja';
  let candidate = clean;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    const suffix = ` (${n})`;
    candidate = `${clean.slice(0, 31 - suffix.length)}${suffix}`;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

// ── Movimientos ───────────────────────────────────────────────────────────────────────

const FIXED_COLUMNS = [
  'date',
  'seq',
  'account',
  'kind',
  'description',
  'in',
  'out',
  'running',
  'counterpart',
  'notes',
  'part',
  'status',
  'voidReason',
] as const;
type FixedColumn = (typeof FIXED_COLUMNS)[number];
const FIXED_TYPES: Record<FixedColumn, ColumnType> = {
  date: 'date',
  seq: 'integer',
  account: 'text',
  kind: 'text',
  description: 'text',
  in: 'money',
  out: 'money',
  running: 'money',
  counterpart: 'text',
  notes: 'text',
  part: 'text',
  status: 'text',
  voidReason: 'text',
};
const isFixed = (key: string): key is FixedColumn => (FIXED_COLUMNS as readonly string[]).includes(key);

function fieldColumnType(field: Field): ColumnType {
  switch (field.type) {
    case 'number':
      return 'number';
    case 'date':
      return 'date';
    default:
      return 'text';
  }
}

function fieldCell(field: Field, value: FieldValue | undefined, t: Translate | undefined): Cell {
  if (value === undefined) return field.type === 'bool' ? label(t, 'export.bool.false') : null;
  switch (value.type) {
    case 'list':
      return field.options.find((o) => o.id === value.optionId)?.label ?? label(t, 'export.unknownOption');
    case 'bool':
      return label(t, value.value ? 'export.bool.true' : 'export.bool.false');
    case 'number':
      return value.value;
    case 'date':
      return value.value;
    case 'text':
      return value.value;
  }
}

/** Lo fechado después de hoy todavía no se ha movido: la app no lo cuenta en los saldos. */
const isScheduled = (r: TransactionRow, today: IsoDate | undefined): boolean => r.status === 'active' && today !== undefined && r.date > today;

/**
 * Listado de movimientos como hoja. `columns` (opcional) elige y ordena: claves fijas
 * (date, seq, account, kind, description, in, out, running, counterpart, notes, part, status, voidReason) e ids de
 * campo. Sin `columns`: todas las fijas que tengan sentido (saldo solo si alguna fila lo trae, parte
 * solo si hay compras divididas, motivo solo si hay anulados) y los campos activos más los inactivos que tengan algún valor en estas filas.
 */
export function transactionsToSheet(
  rows: TransactionRow[],
  fields: Field[],
  ctx: { accounts: Account[]; currency: Currency; columns?: string[]; name?: string; today?: IsoDate },
  t?: Translate,
): Sheet {
  const accountName = new Map(ctx.accounts.map((a) => [a.id, a.name]));
  const fieldById = new Map(fields.map((f) => [f.id, f]));
  let keys: string[];
  if (ctx.columns && ctx.columns.length > 0) {
    keys = ctx.columns.filter((k) => isFixed(k) || fieldById.has(k));
  } else {
    const hasRunning = rows.some((r) => r.runningMinor !== null);
    const hasVoided = rows.some((r) => r.status === 'voided');
    const hasSplits = rows.some((r) => r.split !== null);
    const hasTransfers = rows.some((r) => r.counterpart !== null);
    keys = FIXED_COLUMNS.filter(
      (k) => (k !== 'running' || hasRunning) && (k !== 'voidReason' || hasVoided) && (k !== 'counterpart' || hasTransfers) && (k !== 'part' || hasSplits),
    );
    const used = new Set(rows.flatMap((r) => Object.keys(r.values)));
    keys.push(...fields.filter((f) => f.active || used.has(f.id)).map((f) => f.id));
  }
  const columns: SheetColumn[] = keys.map((key) => {
    if (isFixed(key)) return { key, header: label(t, `export.col.${key}`), type: FIXED_TYPES[key] };
    const field = fieldById.get(key) as Field;
    return { key, header: field.label, type: fieldColumnType(field) };
  });
  const account = (id: Id) => accountName.get(id) ?? label(t, 'export.unknownAccount');
  const out: Cell[][] = rows.map((r) =>
    keys.map((key): Cell => {
      switch (key) {
        case 'date':
          return r.date;
        case 'seq':
          return r.seq;
        case 'account':
          return account(r.accountId);
        case 'kind':
          return label(t, `export.kind.${r.kind satisfies TxKind}`);
        case 'description':
          return r.description;
        case 'in':
          return r.direction === 'in' ? r.amountMinor : null;
        case 'out':
          return r.direction === 'out' ? r.amountMinor : null;
        case 'running':
          return r.runningMinor;
        case 'counterpart':
          return r.counterpart ? account(r.counterpart.accountId) : null;
        case 'notes':
          return r.notes === '' ? null : r.notes;
        case 'part':
          return r.split === null ? null : label(t, 'export.part', { part: r.split.part, parts: r.split.parts });
        case 'status':
          return label(t, `export.status.${isScheduled(r, ctx.today) ? 'scheduled' : r.status}`);
        case 'voidReason':
          return r.voidReason;
        default: {
          const field = fieldById.get(key) as Field;
          return fieldCell(field, r.values[key], t);
        }
      }
    }),
  );
  const sheet: Sheet = { name: ctx.name ?? label(t, 'export.sheet.movements'), columns, rows: out, currency: ctx.currency };
  return { ...sheet, ...movementsTotal(sheet, rows, t, ctx.today) };
}

/**
 * Los totales al pie, solo para Excel. «Total» es lo que entró y salió de verdad, como en la app; las transferencias y los
 * saldos iniciales van en renglones propios (entre los tres sale el saldo) y lo programado, en el suyo. Con un solo renglón
 * `SUBTOTAL` sigue al filtro que ponga quien lo abre; si hay que separar, se suma por tipo y estado. Sin la columna que
 * separa no hay pie: mejor sin total que con uno que miente.
 */
function movementsTotal(sheet: Sheet, rows: readonly TransactionRow[], t: Translate | undefined, today: IsoDate | undefined): Pick<Sheet, 'formulas' | 'footer'> {
  const index = (key: string) => sheet.columns.findIndex((c) => c.key === key);
  const kindAt = index('kind');
  const statusAt = index('status');
  const done = rows.filter((r) => r.status === 'active' && !isScheduled(r, today));
  const scheduled = rows.filter((r) => isScheduled(r, today));
  // Qué hay que mirar para que cada renglón sume solo lo suyo.
  const byKind = done.some((r) => r.kind === 'transfer' || r.kind === 'opening');
  const byStatus = scheduled.length > 0 || rows.some((r) => r.status === 'voided');
  if ((byKind && kindAt < 0) || (byStatus && statusAt < 0)) return {};
  const groups: Array<{ title: string; rows: readonly TransactionRow[]; kinds: Record<'in' | 'out', TxKind> | null }> = [
    { title: 'export.total', rows: done.filter((r) => r.kind === 'income' || r.kind === 'expense'), kinds: { in: 'income', out: 'expense' } },
    { title: 'export.total.transfers', rows: done.filter((r) => r.kind === 'transfer'), kinds: { in: 'transfer', out: 'transfer' } },
    { title: 'export.total.opening', rows: done.filter((r) => r.kind === 'opening'), kinds: { in: 'opening', out: 'opening' } },
    { title: 'export.total.scheduled', rows: scheduled, kinds: null },
  ];
  const footer: Cell[][] = [];
  const formulas: SheetFormula[] = [];
  for (const group of groups.filter((g) => g.rows.length > 0)) {
    const line: Cell[] = sheet.columns.map(() => null);
    for (const direction of ['in', 'out'] as const) {
      const column = index(direction);
      if (column < 0) continue;
      const range = columnRef(column, rows.length);
      const where = [
        ...(byKind && group.kinds !== null ? [`${columnRef(kindAt, rows.length)},"${label(t, `export.kind.${group.kinds[direction]}`)}"`] : []),
        ...(byStatus ? [`${columnRef(statusAt, rows.length)},"${label(t, `export.status.${group.kinds === null ? 'scheduled' : 'active'}`)}"`] : []),
      ];
      line[column] = group.rows.reduce((sum, r) => (r.direction === direction ? Money.add(sum, r.amountMinor) : sum), 0);
      formulas.push({ row: rows.length + footer.length, column, formula: where.length === 0 ? `SUBTOTAL(109,${range})` : `SUMIFS(${range},${where.join(',')})` });
    }
    const title = sheet.columns.findIndex((c, i) => c.type === 'text' && line[i] === null);
    if (title >= 0) line[title] = label(t, group.title);
    footer.push(line);
  }
  return formulas.length === 0 ? {} : { formulas, footer };
}

// ── Resúmenes ─────────────────────────────────────────────────────────────────────────

function groupsSheet(
  name: string,
  groups: SummaryGroup[],
  currency: Currency,
  t: Translate | undefined,
  headers: { group: string; split?: string },
): Sheet {
  const hasSplit = groups.some((g) => g.split !== undefined);
  const columns: SheetColumn[] = [
    { key: 'group', header: headers.group, type: 'text' },
    ...(hasSplit ? [{ key: 'split', header: headers.split ?? label(t, 'export.col.split'), type: 'text' as const }] : []),
    { key: 'in', header: label(t, 'export.col.in'), type: 'money' },
    { key: 'out', header: label(t, 'export.col.out'), type: 'money' },
    { key: 'net', header: label(t, 'export.col.net'), type: 'money' },
    { key: 'count', header: label(t, 'export.col.count'), type: 'integer' },
  ];
  const rows: Cell[][] = [];
  const line = (g: SummaryGroup, sub: SummaryGroup | null): Cell[] => [
    g.label,
    ...(hasSplit ? [sub?.label ?? null] : []),
    (sub ?? g).inMinor,
    (sub ?? g).outMinor,
    (sub ?? g).netMinor,
    (sub ?? g).count,
  ];
  for (const g of groups) {
    rows.push(line(g, null));
    for (const s of g.split ?? []) rows.push(line(g, s));
  }
  const sum = (pick: (g: SummaryGroup) => number) => groups.reduce((s, g) => Money.add(s, pick(g)), 0);
  rows.push([
    label(t, 'export.total'),
    ...(hasSplit ? [null] : []),
    sum((g) => g.inMinor),
    sum((g) => g.outMinor),
    sum((g) => g.netMinor),
    groups.reduce((s, g) => s + g.count, 0),
  ]);
  // Con detalle, solo suman las filas de grupo: las que no tienen nada en la columna del detalle.
  const last = rows.length - 1;
  const formulas = columns.flatMap(({ type }, column): SheetFormula[] => {
    if (type === 'text' || last === 0) return [];
    const range = columnRef(column, last);
    return [{ row: last, column, formula: hasSplit ? `SUMIFS(${range},${columnRef(1, last)},"=")` : `SUM(${range})` }];
  });
  return { name, columns, rows, currency, formulas };
}

/** Resumen agrupado como hoja: una fila por grupo (y por subgrupo si hay split) más el total. */
export function summaryToSheet(
  result: SummaryResult,
  ctx: { currency: Currency; groupHeader?: string; splitHeader?: string; name?: string },
  t?: Translate,
): Sheet {
  return groupsSheet(ctx.name ?? label(t, 'export.sheet.summary'), result.groups, ctx.currency, t, {
    group: ctx.groupHeader ?? label(t, 'export.col.group'),
    ...(ctx.splitHeader !== undefined ? { split: ctx.splitHeader } : {}),
  });
}

// ── Historial ─────────────────────────────────────────────────────────────────────────

function changeText(c: AuditEntry['changes'][number]): string {
  const show = (v: unknown) => (v === undefined ? '∅' : typeof v === 'string' ? v : JSON.stringify(v));
  if (c.path === '*') return `* ${show(c.new)}`;
  return `${c.path}: ${show(c.old)} → ${show(c.new)}`;
}

/** El programa y, si no fue en la app, por dónde entró. */
function madeWith({ via, client }: NonNullable<AuditEntry['author']>, t: Translate | undefined): string {
  if (via !== 'cli' && via !== 'android') return client || label(t, 'export.author.unnamed');
  const door = label(t, `export.author.${via}`);
  return client === '' ? door : `${client} (${door.toLowerCase()})`;
}

/** Historial como hoja. El mensaje se traduce con `t(message, params)` (claves 'audit.*'). */
export function auditToSheet(
  entries: AuditEntry[],
  ctx: { accounts?: Account[]; name?: string } = {},
  t?: Translate,
): Sheet {
  const names = new Map((ctx.accounts ?? []).map((a) => [a.id, a.name]));
  // Sin asistente, la hoja de siempre.
  const assisted = entries.some((e) => e.author !== undefined);
  const columns: SheetColumn[] = [
    { key: 'at', header: label(t, 'export.col.at'), type: 'text' },
    { key: 'action', header: label(t, 'export.col.action'), type: 'text' },
    { key: 'entity', header: label(t, 'export.col.entity'), type: 'text' },
    { key: 'account', header: label(t, 'export.col.account'), type: 'text' },
    { key: 'message', header: label(t, 'export.col.message'), type: 'text' },
    { key: 'changes', header: label(t, 'export.col.changes'), type: 'text' },
    ...(assisted ? [{ key: 'author', header: label(t, 'export.col.author'), type: 'text' as const }] : []),
  ];
  const rows: Cell[][] = entries.map((e) => {
    const params = Object.fromEntries(
      Object.entries(e.params ?? {}).filter((kv): kv is [string, string | number] => typeof kv[1] === 'string' || typeof kv[1] === 'number'),
    );
    return [
      e.at,
      e.action,
      e.entityType,
      e.accountId === null ? null : (names.get(e.accountId) ?? e.accountId),
      label(t, e.message, params),
      e.changes.length === 0 ? null : e.changes.map(changeText).join('; '),
      ...(!assisted ? [] : [e.author === undefined ? null : madeWith(e.author, t)]),
    ];
  });
  return { name: ctx.name ?? label(t, 'export.sheet.audit'), columns, rows };
}

// ── Informes ─────────────────────────────────────────────────────────────────────────

/** Marca de tiempo legible en hora local («2026-11-27 03:32»), no el ISO en UTC. Si no se puede leer, tal cual. */
export function localStamp(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return `${toIsoDate(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Informe completo como libro de hojas: resumen + estado, por cuenta, por campo, transferencias, movimientos…
 * `first`: una hoja que va delante en el mismo libro; las demás no repiten su nombre.
 */
export function reportToSheets(doc: ReportDocument, t?: Translate, first?: Sheet): Sheet[] {
  const taken = new Set<string>();
  const currency = doc.meta.currency;
  const accountName = new Map(doc.accounts.map((a) => [a.id, a.name]));
  const sheets: Sheet[] = first === undefined ? [] : [{ ...first, name: sheetName(first.name, taken) }];
  const s = doc.statement;
  // Lo ya fechado después de hoy no está en los saldos: lleva su renglón y, por cuenta, su columna.
  const scheduled = doc.scheduled?.balanceMinor ?? 0;
  const later = scheduled !== 0 || doc.byAccount.some((line) => line.scheduledMinor !== 0);

  const metaRows: Cell[][] = [
    [label(t, 'export.meta.workspace', { name: doc.meta.workspaceName }), null],
    ...(doc.meta.ownerName ? [[label(t, 'export.meta.owner', { name: doc.meta.ownerName }), null]] : []),
    [label(t, 'export.meta.period', { label: doc.meta.period.label }), null],
    [label(t, 'export.meta.generatedAt', { at: localStamp(doc.meta.generatedAt) }), null],
    ...(doc.meta.filterDescription.length > 0
      ? doc.meta.filterDescription.map((text) => [label(t, 'export.meta.filter', { text }), null])
      : [[label(t, 'export.meta.unfiltered'), null]]),
  ];
  const statementRows: Cell[][] = [
    [label(t, 'export.col.periodOpening'), s.periodOpeningMinor],
    [label(t, 'export.col.openingsInPeriod'), s.openingsInPeriodMinor],
    [label(t, 'export.col.in'), s.inMinor],
    [label(t, 'export.col.out'), s.outMinor],
    [label(t, 'export.col.transfersIn'), s.transfersInMinor],
    [label(t, 'export.col.transfersOut'), s.transfersOutMinor],
    [label(t, 'export.col.closing'), s.closingMinor],
    ...(scheduled === 0 ? [] : [[label(t, 'export.col.scheduled'), Money.add(s.closingMinor, scheduled)]]),
  ];
  const top = metaRows.length;
  const at = (i: number) => cellRef(top + i, 1);
  sheets.push({
    name: sheetName(label(t, 'export.sheet.summary'), taken),
    columns: [
      { key: 'concept', header: label(t, 'export.col.concept'), type: 'text' },
      { key: 'amount', header: label(t, 'export.col.amount'), type: 'money' },
    ],
    rows: [...metaRows, ...statementRows],
    currency,
    formulas: [{ row: top + 6, column: 1, formula: `${at(0)}+${at(1)}+${at(2)}-${at(3)}+${at(4)}-${at(5)}` }],
  });

  const moneyCols = (keys: string[]): SheetColumn[] =>
    keys.map((key) => ({ key, header: label(t, `export.col.${key}`), type: 'money' as const }));
  const lineCells = (l: ReportDocument['statement']): Cell[] => [
    l.periodOpeningMinor,
    l.openingsInPeriodMinor,
    l.inMinor,
    l.outMinor,
    l.transfersInMinor,
    l.transfersOutMinor,
    l.closingMinor,
  ];
  if (doc.byAccount.length > 0) {
    const total = doc.byAccount.length;
    const cells = (l: ReportDocument['statement'], next: number): Cell[] => [...lineCells(l), ...(later ? [Money.add(l.closingMinor, next)] : [])];
    const totals = cells(s, scheduled);
    // Lo que no es de ninguna cuenta a la vista (la de un san) también entra en el total: ahí no vale sumar la columna.
    const complete = totals.every((v, i) => v === doc.byAccount.reduce((sum, line) => Money.add(sum, cells(line, line.scheduledMinor)[i] as number), 0));
    const closing = (row: number) => `${cellRef(row, 1)}+${cellRef(row, 2)}+${cellRef(row, 3)}-${cellRef(row, 4)}+${cellRef(row, 5)}-${cellRef(row, 6)}`;
    sheets.push({
      name: sheetName(label(t, 'export.sheet.byAccount'), taken),
      columns: [
        { key: 'account', header: label(t, 'export.col.account'), type: 'text' },
        ...moneyCols(['periodOpening', 'openingsInPeriod', 'in', 'out', 'transfersIn', 'transfersOut', 'closing', ...(later ? ['scheduled'] : [])]),
      ],
      rows: [
        ...doc.byAccount.map((line) => [line.account.name, ...cells(line, line.scheduledMinor)]),
        [label(t, 'export.total'), ...totals],
      ],
      currency,
      formulas: [
        ...doc.byAccount.map((_, row) => ({ row, column: 7, formula: closing(row) })),
        ...(complete ? [1, 2, 3, 4, 5, 6, ...(later ? [8] : [])].map((column) => ({ row: total, column, formula: `SUM(${columnRef(column, total)})` })) : []),
        { row: total, column: 7, formula: closing(total) },
      ],
    });
  }

  for (const { field, groups } of doc.byField) {
    sheets.push(groupsSheet(sheetName(field.label, taken), groups, currency, t, { group: field.label }));
  }

  if (doc.transfers.length > 0) {
    const name = (id: Id) => accountName.get(id) ?? label(t, 'export.unknownAccount');
    sheets.push({
      name: sheetName(label(t, 'export.sheet.transfers'), taken),
      columns: [
        { key: 'date', header: label(t, 'export.col.date'), type: 'date' },
        { key: 'from', header: label(t, 'export.col.from'), type: 'text' },
        { key: 'to', header: label(t, 'export.col.to'), type: 'text' },
        { key: 'description', header: label(t, 'export.col.description'), type: 'text' },
        { key: 'amount', header: label(t, 'export.col.amount'), type: 'money' },
      ],
      rows: doc.transfers.map((x) => [x.date, name(x.fromAccountId), name(x.toAccountId), x.description, x.amountMinor]),
      currency,
    });
  }

  const columns = doc.recipe.columns.length > 0 ? doc.recipe.columns : undefined;
  if (doc.movements !== null) {
    const sheet = transactionsToSheet(
      doc.movements,
      doc.fields,
      { accounts: doc.accounts, currency, today: toIsoDate(new Date(doc.meta.generatedAt)), ...(columns ? { columns } : {}) },
      t,
    );
    sheets.push({ ...sheet, name: sheetName(sheet.name, taken) });
  }
  if (doc.voided !== null) {
    const sheet = transactionsToSheet(
      doc.voided,
      doc.fields,
      { accounts: doc.accounts, currency, name: label(t, 'export.sheet.voided') },
      t,
    );
    sheets.push({ ...sheet, name: sheetName(sheet.name, taken) });
  }
  if (doc.audit !== null) {
    const sheet = auditToSheet(doc.audit, { accounts: doc.accounts }, t);
    sheets.push({ ...sheet, name: sheetName(sheet.name, taken) });
  }
  return sheets;
}

// ── Para CSV ──────────────────────────────────────────────────────────────────────────

/**
 * Cabecera + filas listas para un CSV: el dinero pasa a texto decimal canónico ("1234.50", sin separador de
 * miles) con los decimales de la moneda; el resto queda igual. Nunca divide en flotante.
 */
export function sheetToRows(sheet: Sheet): Cell[][] {
  const digits = sheet.currency?.minorDigits ?? 2;
  const money = sheet.columns.map((c) => c.type === 'money');
  return [
    // Las cabeceras también: los nombres de campo los escribe el usuario o llegan en una plantilla compartida.
    sheet.columns.map((c) => csvSafeText(c.header)),
    ...sheet.rows.map((row) =>
      row.map((cell, i) =>
        money[i] && typeof cell === 'number' ? Money.toDecimalString(cell, digits) : typeof cell === 'string' ? csvSafeText(cell) : cell,
      ),
    ),
  ];
}

/** Lo que hace que una hoja de cálculo ejecute un texto: también tras un salto de línea y en ancho completo (＝ ＋ － ＠). */
const FORMULA_START = String.raw`[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]`;
const UNSAFE = new RegExp(`^${FORMULA_START}`);
const NEUTRALIZED = new RegExp(`^'${FORMULA_START}`);

/**
 * Inyección de fórmulas en CSV (OWASP "CSV Injection"): Excel, LibreOffice y Sheets ejecutan una celda de texto
 * que empieza por = + - @ (o un salto o tabulador seguido de eso). Las descripciones y notas las escribe
 * el usuario o vienen de un archivo importado, así que se antepone un apóstrofo. El dinero no pasa por aquí: sale
 * como decimal canónico ("-50.00") de las columnas 'money', que sí debe leerse como número.
 */
export function csvSafeText(text: string): string {
  return UNSAFE.test(text) ? `'${text}` : text;
}

/**
 * Inversa exacta de `csvSafeText`, para importar un CSV: quita UN apóstrofo inicial solo si lo que sigue empieza
 * como una fórmula. Así exportar e importar devuelve «-Devolución», no «'-Devolución».
 */
export function csvUnsafeText(text: string): string {
  return NEUTRALIZED.test(text) ? text.slice(1) : text;
}
