// Lista de libro aplanada para el virtualizador: cabeceras de día con subtotal + filas.
import { Money, type Id, type IsoDate, type Minor, type TransactionRow } from '../../../core';

export interface DayItem {
  type: 'day';
  key: string;
  date: IsoDate;
  inMinor: Minor;
  outMinor: Minor;
  netMinor: Minor;
  count: number;
}
export interface RowItem {
  type: 'row';
  key: string;
  /** De una compra dividida, su primera parte con el monto de todas las que están en la lista. */
  row: TransactionRow;
  /** Las partes de esa compra, si hay más de una en la lista. */
  parts?: readonly TransactionRow[];
}
/** Una parte, con su compra desplegada. */
export interface PartItem {
  type: 'part';
  key: string;
  row: TransactionRow;
}
export type LedgerItem = DayItem | RowItem | PartItem;

/**
 * Una compra dividida es UNA fila, no una por categoría: en el sitio de la primera que aparece, con lo que suman las que
 * pasaron el filtro. Si el filtro deja una sola, es una fila corriente.
 */
export function collapseSplits(rows: readonly TransactionRow[]): Array<{ row: TransactionRow; parts?: readonly TransactionRow[] }> {
  const groups = new Map<string, TransactionRow[]>();
  const keyOf = (r: TransactionRow) => (r.split === null ? null : `${r.split.groupId} ${r.date} ${r.status}`);
  for (const r of rows) {
    const key = keyOf(r);
    if (key !== null) groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const done = new Set<string>();
  return rows.flatMap((row) => {
    const key = keyOf(row);
    const all = key === null ? undefined : groups.get(key);
    if (key === null || all === undefined || all.length < 2) return [{ row }];
    if (done.has(key)) return [];
    done.add(key);
    const parts = [...all].sort((a, b) => (a.split?.part ?? 0) - (b.split?.part ?? 0));
    // El saldo corrido de la compra es el de la que quedó encima.
    return [{ row: { ...parts[0]!, amountMinor: Money.sum(parts.map((p) => p.amountMinor)), runningMinor: row.runningMinor }, parts }];
  });
}

/** Con las compras de `open` desplegadas: sus partes debajo. */
export function withParts(items: readonly LedgerItem[], open: ReadonlySet<Id>): LedgerItem[] {
  if (open.size === 0) return [...items];
  return items.flatMap((it): LedgerItem[] =>
    it.type === 'row' && it.parts !== undefined && open.has(it.row.id) ? [it, ...it.parts.map((row): PartItem => ({ type: 'part', key: `p:${row.id}`, row }))] : [it],
  );
}

/** Qué sitio ocupa una fila en su grupo, para sus esquinas: la lista está virtualizada y el CSS no lo sabe. */
export function placeOf(items: readonly LedgerItem[], i: number): 'first' | 'middle' | 'last' | 'only' {
  const first = i === 0 || items[i - 1]?.type === 'day';
  const last = i === items.length - 1 || items[i + 1]?.type === 'day';
  return first ? (last ? 'only' : 'first') : last ? 'last' : 'middle';
}

/**
 * Una transferencia es UNA fila en la vista de espacio (DESIGN §10.7): se oculta el lado de entrada cuando el de
 * salida también entra en el listado (sin filtro de cuenta, o con su cuenta en el filtro).
 */
export function collapseTransfers(rows: readonly TransactionRow[], accountIds: readonly Id[] | undefined): TransactionRow[] {
  if (accountIds !== undefined && accountIds.length === 1) return [...rows];
  const scope = accountIds === undefined || accountIds.length === 0 ? null : new Set(accountIds);
  return rows.filter((r) => {
    if (r.kind !== 'transfer' || r.direction !== 'in' || r.counterpart === null) return true;
    const outVisible = scope === null || scope.has(r.counterpart.accountId);
    return !outVisible;
  });
}

/**
 * Agrupa filas ya ordenadas por fecha descendente. El subtotal del día cuenta solo entradas y salidas activas
 * (las transferencias y los saldos iniciales quedan fuera, como en los totales del núcleo).
 *
 * `hasMore`: el último día puede estar cortado por la paginación; si hay más de un día cargado se retiene hasta
 * que llegue la página siguiente, para que ningún subtotal se muestre a medias.
 */
export function groupByDay(rows: readonly TransactionRow[], opts: { hasMore: boolean }): LedgerItem[] {
  const days: Array<{ head: DayItem; rows: RowItem[] }> = [];
  for (const { row, parts } of collapseSplits(rows)) {
    let day = days.at(-1);
    if (day === undefined || day.head.date !== row.date) {
      day = { head: { type: 'day', key: `d:${row.date}`, date: row.date, inMinor: 0, outMinor: 0, netMinor: 0, count: 0 }, rows: [] };
      days.push(day);
    }
    day.rows.push({ type: 'row', key: `r:${row.id}`, row, ...(parts === undefined ? {} : { parts }) });
    day.head.count += 1;
    if (row.status === 'active') {
      if (row.kind === 'income') day.head.inMinor = Money.add(day.head.inMinor, row.amountMinor);
      if (row.kind === 'expense') day.head.outMinor = Money.add(day.head.outMinor, row.amountMinor);
    }
  }
  if (opts.hasMore && days.length > 1) days.pop();
  const out: LedgerItem[] = [];
  for (const d of days) {
    d.head.netMinor = Money.sub(d.head.inMinor, d.head.outMinor);
    out.push(d.head, ...d.rows);
  }
  return out;
}

/** Índice de la cabecera de día que debe quedar pegada arriba cuando el primer elemento visible es `start`. */
export function activeDayIndex(items: readonly LedgerItem[], dayIndexes: readonly number[], start: number): number | null {
  let found: number | null = null;
  for (const i of dayIndexes) {
    if (i > start) break;
    found = i;
  }
  return items.length === 0 ? null : found;
}

/** N.º de movimiento con ceros a la izquierda (DESIGN §10.5: «n.º 0142»). */
export function padSeq(seq: number): string {
  return String(seq).padStart(4, '0');
}
