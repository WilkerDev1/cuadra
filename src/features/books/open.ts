// De una cifra a lo que la forma, y de una línea a de dónde salió. Es el único sitio de Libros que arma direcciones.
import { encodeTxFilter, formatPeriodParam, movementsHref, PARAM } from '../../app/data/txFilterUrl';
import { hrefFor, resolveTo } from '../../app/registry/links';
import type { BookOpen, Id, IsoDate, LineSource } from '../../core';

/** Lo que se ve en Libros. El valor es el de la dirección (`?libro=`). */
export const BOOKS = {
  income: 'resultados',
  balance: 'balance',
  cash: 'flujo',
  trial: 'balanza',
  ledger: 'mayor',
  journal: 'diario',
  adjustments: 'asientos',
  chart: 'cuentas',
  links: 'enlaces',
  review: 'revisar',
  deliver: 'entregar',
} as const;
export type BookId = keyof typeof BOOKS;
export const parseBook = (value: string | null): BookId | null => (Object.keys(BOOKS) as BookId[]).find((k) => BOOKS[k] === value) ?? null;

/** Para qué se abre cada uno. El primero de cada grupo es al que se entra. */
export const GROUPS = {
  look: ['income', 'balance', 'cash', 'trial', 'ledger', 'journal'],
  fix: ['review', 'adjustments', 'chart', 'links'],
  hand: ['deliver'],
} as const satisfies Record<string, readonly BookId[]>;
export type GroupId = keyof typeof GROUPS;
export const groupOf = (book: BookId): GroupId => (Object.keys(GROUPS) as GroupId[]).find((g) => (GROUPS[g] as readonly BookId[]).includes(book)) ?? 'look';

/** Con qué se compara. `null`: nadie ha elegido y manda lo de siempre (el periodo anterior, si hubo algo). */
export const COMPARES = { none: 'no', previous: 'antes', last_year: 'ano' } as const;
export type Compare = keyof typeof COMPARES;
export const parseCompare = (value: string | null): Compare | null => (Object.keys(COMPARES) as Compare[]).find((k) => COMPARES[k] === value) ?? null;

interface Range {
  from: IsoDate | null;
  to: IsoDate;
}
const rangeParam = ({ from, to }: Range) => formatPeriodParam({ ...(from === null ? {} : { from }), to });

export function bookHref(wsId: Id, book: BookId | null, keep?: URLSearchParams): string {
  const out = new URLSearchParams();
  if (book !== null) out.set('libro', BOOKS[book]);
  for (const key of [PARAM.period, 'comparar']) {
    const value = keep?.get(key);
    if (value !== null && value !== undefined) out.set(key, value);
  }
  return `${resolveTo('workspace', 'libros', wsId)}${out.size === 0 ? '' : `?${out.toString()}`}`;
}

// ── Mayor ────────────────────────────────────────────────────────────────────────────

export interface LedgerView extends Range {
  accountIds: Id[];
  /** Solo lo que movió dinero, y si solo préstamos: lo pide el flujo de efectivo. */
  cashOnly: boolean;
  loans: boolean;
}

export function ledgerHref(wsId: Id, view: Partial<LedgerView> & Pick<LedgerView, 'accountIds'>): string {
  const [first = '', ...others] = view.accountIds;
  const out = new URLSearchParams();
  if (view.to !== undefined) out.set(PARAM.period, rangeParam({ from: view.from ?? null, to: view.to }));
  if (others.length > 0) out.set('con', others.join(','));
  if (view.cashOnly === true) out.set('solo', view.loans === true ? 'prestamos' : 'efectivo');
  else if (view.loans === true) out.set('solo', 'deudas');
  return `${hrefFor({ type: 'ledger_account', id: first }, wsId)}${out.size === 0 ? '' : `?${out.toString()}`}`;
}

/** Lo que pide la dirección de un mayor. El periodo va aparte: es el de Análisis. */
export function readLedger(accountId: Id, search: URLSearchParams): Pick<LedgerView, 'accountIds' | 'cashOnly' | 'loans'> {
  const only = search.get('solo');
  const others = (search.get('con') ?? '').split(',').filter((id) => id !== '');
  return { accountIds: [...new Set([accountId, ...others])], cashOnly: only === 'efectivo' || only === 'prestamos', loans: only === 'prestamos' || only === 'deudas' };
}

// ── Cualquier cifra ──────────────────────────────────────────────────────────────────

/** A dónde lleva una cifra. `null`: no hay nada que abrir. Sin `default`: una forma nueva sin destino no compila. */
export function openHref(wsId: Id, open: BookOpen): string | null {
  switch (open.type) {
    case 'ledger':
      return open.accountIds.length === 0 ? null : ledgerHref(wsId, { accountIds: open.accountIds, from: open.from, to: open.to, cashOnly: open.cashOnly ?? false, loans: open.loans ?? false });
    case 'movements':
      return movementsHref(wsId, open.filter);
    case 'debts':
      return open.ids.length === 0 ? null : open.ids.length === 1 ? hrefFor({ type: 'debt', id: open.ids[0]! }, wsId) : resolveTo('workspace', 'deudas', wsId);
    case 'invoices':
      return open.ids.length === 0 ? null : open.ids.length === 1 ? hrefFor({ type: 'invoice', id: open.ids[0]! }, wsId) : resolveTo('workspace', 'facturas', wsId);
    case 'money_accounts':
      return open.ids.length === 0 ? null : open.ids.length === 1 ? hrefFor({ type: 'account', id: open.ids[0]! }, wsId) : resolveTo('workspace', 'cuentas', wsId);
    case 'income_statement':
      return `${resolveTo('workspace', 'libros', wsId)}?${new URLSearchParams({ libro: BOOKS.income, [PARAM.period]: rangeParam(open) }).toString()}`;
    case 'links':
      return open.ids.length === 0 ? null : `${resolveTo('workspace', 'libros', wsId)}?${new URLSearchParams({ libro: BOOKS.links, solo: open.ids.join(',') }).toString()}`;
  }
}

/** La ficha de la que salió una línea del diario o del mayor. */
export function sourceHref(wsId: Id, source: LineSource): string {
  switch (source.type) {
    case 'movement':
      return hrefFor({ type: 'movement', id: source.id }, wsId);
    case 'debt':
      return hrefFor({ type: 'debt', id: source.id }, wsId);
    case 'invoice':
      return hrefFor({ type: 'invoice', id: source.id }, wsId);
    case 'journal':
      return hrefFor({ type: 'journal', id: source.id }, wsId);
  }
}

/** Los movimientos sin categoría de un lado, para ponérsela en bloque desde Movimientos. */
export function looseMovementsHref(wsId: Id, side: 'in' | 'out' | null, to: IsoDate): string {
  const query = new URLSearchParams({ [PARAM.period]: `..${to}`, [PARAM.filter]: encodeTxFilter({ incomplete: true, ...(side === null ? {} : { kinds: [side === 'in' ? 'income' : 'expense'] }) }) });
  return `${resolveTo('workspace', 'movimientos', wsId)}?${query.toString()}`;
}

