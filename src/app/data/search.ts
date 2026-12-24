// El contrato del buscador con su pantalla: aquí se pregunta al núcleo y se deja cada resultado listo para pintar (qué
// dice, a dónde lleva, con qué marca). La pantalla pinta; no consulta.
import { useEffect, useMemo, useState } from 'react';
import { withoutPiece, type AccountType, type ContactKind, type Currency, type DebtSide, type Id, type IsoDate, type Minor, type QueryPiece, type SearchHit, type SearchKind, type SearchResults, type TableName, type TxKind } from '../../core';
import { fold } from '../../core/quicktext/text';
import { t } from '../../i18n';
import { formatShortDate } from '../../i18n/format';
import { ACCOUNT_ICON, DEFAULT_CURRENCY } from '../../ui';
import { entityIcon, entityPath, type EntityKind } from '../registry/entities';
import { useModules } from '../registry/hooks';
import { joined } from '../registry/match';
import { hrefFor, resolveTo } from '../registry/links';
import { thingMark, type ThingMark } from '../registry/marks';
import { useToday } from '../state/day';
import { useOptionalWorkspaceId, useWorkspace } from './hooks';
import { useRecent } from './recent';
import { pieceLabel } from './searchWords';
import { movementsHref } from './txFilterUrl';
import { useCuadraQuery } from './useCuadraQuery';

export type FoundKind = EntityKind | 'category' | 'report';

export interface FoundHit {
  kind: FoundKind;
  id: Id;
  to: string;
  title: string;
  /** Lo que coincide en el título. */
  marks: ReadonlyArray<readonly [start: number, end: number]>;
  /** Segunda línea, ya dicha: «15 ene, Caja chica»; «Te debe desde el 3 de marzo». */
  about: string | null;
  when: IsoDate | null;
  amount: { minor: Minor; currency: Currency; tone: 'in' | 'out' | 'neutral' } | null;
  /** De qué lado está lo que falta: `owed` se cobra, `owe` se paga. `null`: no falta nada, o no es de nadie. */
  side: DebtSide | null;
  /** Qué es: de un movimiento o de un fijo. */
  txKind: TxKind | null;
  /** De una cuenta. */
  accountType: AccountType | null;
  /** De una persona: qué es y, sin nada pendiente, lo que más se hace con ella al contado. */
  contactKind: ContactKind | null;
  usual: 'income' | 'expense' | null;
  /** De un fijo: su monto cambia cada vez. */
  estimate: boolean;
  /** De una categoría, la lista a la que pertenece: hace falta para filtrar por ella. */
  field: Id | null;
  /** Lo que necesita `thingMark`. Una persona se pinta con su inicial (su `title`). */
  mark: ThingMark;
  state: 'active' | 'voided' | 'archived';
}

export interface FoundGroup {
  kind: FoundKind;
  total: number;
  /** De esos, los que van dentro de otra fila (la entrada de una transferencia). */
  folded?: number;
  hits: readonly FoundHit[];
  /** La lista con ese mismo filtro (hoy, solo la de Movimientos). Las demás se amplían con `only`. */
  more: string | null;
}

export interface UnderstoodPiece {
  raw: string;
  type: 'word' | 'amount' | 'date';
  label: string;
  /** Lo escrito sin este trozo. */
  without: string;
}

export interface Found {
  /** De qué texto (recortado) son estos resultados: Enter antes de tiempo espera a que sea el escrito. */
  query: string;
  pieces: readonly UnderstoodPiece[];
  /** Cuando un nombre coincide entero: la ficha que va primero. No se repite en su grupo. */
  best: FoundHit | null;
  groups: readonly FoundGroup[];
  /** Con todo no hay nada, sin este trozo sí. */
  without: { dropped: UnderstoodPiece; query: string; total: number } | null;
  /** Se lee como un movimiento: abre el formulario ya leído. */
  capture: { text: string; to: string } | null;
}

export interface FoundContext {
  wsId: Id;
  currency: Currency;
  today: IsoDate;
}

/** Dónde coincide lo escrito en un título, sin contar tildes ni mayúsculas. */
export function marksOf(title: string, pieces: readonly QueryPiece[]): Array<[number, number]> {
  const folded = fold(title);
  const found: Array<[number, number]> = [];
  for (const term of pieces.flatMap((p) => p.terms)) {
    if (term === '') continue;
    for (let at = folded.indexOf(term); at >= 0; at = folded.indexOf(term, at + term.length)) found.push([at, at + term.length]);
  }
  return joined(found.sort((a, b) => a[0] - b[0] || a[1] - b[1]));
}

const said = (...parts: ReadonlyArray<string | null>): string | null => parts.filter((p) => p !== null && p !== '').join(', ') || null;

function titleOf(h: SearchHit): string {
  if (h.kind === 'transaction') return h.title || h.category || t(`ledger.kind.${h.txKind}`);
  if (h.kind === 'invoice') return h.title || t(`invoices.kind.${h.docKind}`);
  return h.title;
}

function aboutOf(h: SearchHit, today: IsoDate): string | null {
  const day = (date: IsoDate) => formatShortDate(date, today);
  const off = h.state === 'voided' ? t('search.voided') : h.state === 'archived' ? t('search.archived') : null;
  switch (h.kind) {
    case 'transaction': {
      const where = h.counterAccount === null ? h.account : t('search.transfer', h.direction === 'out' ? { from: h.account, to: h.counterAccount } : { from: h.counterAccount, to: h.account });
      return said(off, h.date === null ? null : day(h.date), h.category === titleOf(h) ? null : h.category, where);
    }
    case 'contact': {
      if (h.side === null) return said(off, t(`search.person.${h.contactKind ?? 'other'}`));
      return said(off, h.since === null ? t(`search.person.${h.side}`) : t(`search.person.${h.side}Since`, { date: day(h.since) }));
    }
    case 'account':
      return said(off, t(`accounts.type.${h.accountType}`));
    case 'invoice':
      return said(h.number === null ? null : t('search.invoice', { kind: t(`invoices.kind.${h.docKind}`), number: h.number }), h.date === null ? null : day(h.date), t(`invoices.state.${h.invoiceState}`));
    case 'debt': {
      const due = h.settled ? t('search.debt.settled') : h.date === null ? null : t(h.overdueMinor > 0 ? 'search.debt.overdue' : 'search.debt.due', { date: day(h.date) });
      return said(t(`search.debt.${h.side}`), due);
    }
    case 'schedule':
      return said(t(h.subscription ? 'search.subscription' : 'search.fixed'), h.account, h.date === null ? null : t(h.date < today ? 'search.debt.overdue' : 'search.debt.due', { date: day(h.date) }));
    case 'goal':
      return said(off, t('search.goal'));
    case 'san':
      return said(off, t('search.san'));
    case 'category':
      return said(off, h.field);
    case 'report':
      return t(`search.view.${h.view}`);
    case 'reconciliation':
      return h.date === null ? null : t('search.reconciliation', { date: day(h.date) });
  }
}

function sideOf(h: SearchHit): DebtSide | null {
  if (h.kind === 'contact') return h.side;
  if (h.kind === 'debt') return h.settled || h.amountMinor === null || h.amountMinor <= 0 ? null : h.side;
  // Un presupuesto o un borrador tienen total, pero todavía no los debe nadie.
  if (h.kind === 'invoice') return h.docKind === 'invoice' && h.state === 'active' && h.pendingMinor > 0 ? 'owed' : null;
  return null;
}

function markFor(h: SearchHit): ThingMark {
  if (h.kind === 'contact') return { icon: entityIcon('contact'), tint: 2 };
  if (h.kind === 'account') return { icon: ACCOUNT_ICON[h.accountType], tint: thingMark('account').tint };
  return thingMark(h.kind === 'category' ? 'option' : h.kind === 'report' ? 'view' : h.kind === 'reconciliation' ? 'statement' : h.kind);
}

function linkOf(h: SearchHit, wsId: Id): string | null {
  const view = (path: string) => resolveTo('workspace', `${path}?vista=${encodeURIComponent(h.id)}`, wsId);
  switch (h.kind) {
    case 'transaction':
      return hrefFor({ type: 'movement', id: h.id }, wsId);
    case 'category':
      return movementsHref(wsId, { period: { preset: 'all' }, fields: [{ fieldId: h.fieldId, op: 'any_of', optionIds: [h.id] }] });
    case 'report':
      return h.view === 'report' ? hrefFor({ type: 'view', id: h.id }, wsId) : view(h.view === 'summary' ? 'resumen' : 'movimientos');
    default:
      return entityPath(wsId, h.kind, h.id);
  }
}

export function toHit(h: SearchHit, ctx: FoundContext, pieces: readonly QueryPiece[]): FoundHit | null {
  const to = linkOf(h, ctx.wsId);
  if (to === null) return null;
  const title = titleOf(h).normalize('NFC');
  const kind = h.kind === 'transaction' || h.kind === 'schedule' ? h.txKind : null;
  // Un saldo inicial no entró ni salió: va sin color, con su signo (en una tarjeta, lo que se debía).
  const minor = h.amountMinor !== null && h.kind === 'transaction' && h.txKind === 'opening' && h.direction === 'out' ? -h.amountMinor : h.amountMinor;
  return {
    kind: h.kind,
    id: h.id,
    to,
    title,
    marks: marksOf(title, pieces),
    about: aboutOf(h, ctx.today),
    when: h.date,
    amount: minor === null ? null : { minor, currency: ctx.currency, tone: kind === 'income' ? 'in' : kind === 'expense' ? 'out' : 'neutral' },
    side: sideOf(h),
    txKind: kind,
    accountType: h.kind === 'account' ? h.accountType : null,
    contactKind: h.kind === 'contact' ? h.contactKind : null,
    usual: h.kind === 'contact' ? h.usual : null,
    estimate: h.kind === 'schedule' && h.estimate,
    field: h.kind === 'category' ? h.fieldId : null,
    mark: markFor(h),
    state: h.state,
  };
}

const present = (hits: readonly SearchHit[], ctx: FoundContext, pieces: readonly QueryPiece[]): FoundHit[] => hits.flatMap((h) => toHit(h, ctx, pieces) ?? []);

export function toFound(results: SearchResults, ctx: FoundContext): Found {
  const understood = (p: QueryPiece): UnderstoodPiece => ({ raw: p.raw, type: p.type, label: pieceLabel(p, ctx.currency, ctx.today), without: withoutPiece(results.text, p) });
  return {
    query: results.text,
    pieces: results.pieces.map(understood),
    best: results.best === null ? null : toHit(results.best, ctx, results.pieces),
    groups: results.groups.map((g) => ({
      kind: g.kind,
      total: g.total,
      ...(g.folded === undefined ? {} : { folded: g.folded }),
      hits: present(g.hits, ctx, results.pieces),
      more:
        g.kind === 'transaction'
          ? movementsHref(ctx.wsId, { period: { preset: 'all' }, text: results.text, ...(g.hits.every((h) => h.state === 'voided') ? { status: 'voided' as const } : {}) })
          : null,
    })),
    without: results.without === null ? null : { dropped: understood(results.without.piece), query: results.without.text, total: results.without.total },
    capture: results.capture === null ? null : { text: results.capture, to: resolveTo('workspace', `nuevo?modo=texto&texto=${encodeURIComponent(results.capture)}`, ctx.wsId) },
  };
}

/** Todo lo que puede cambiar un resultado. */
export const SEARCH_TABLES: TableName[] = [
  'transactions', 'transaction_field_values', 'transaction_groups', 'accounts', 'fields', 'field_options', 'contacts', 'batches', 'invoices', 'invoice_lines', 'invoice_payments',
  'debts', 'debt_entries', 'schedules', 'schedule_field_values', 'schedule_occurrences', 'subscriptions', 'goals', 'goal_moves', 'sans', 'san_members', 'san_payments',
  'saved_views', 'statements', 'statement_items', 'vouchers', 'voucher_links', 'workspaces', 'settings',
];

/** Lo que no se ofrece: los módulos apagados y lo que todavía no tiene pantalla. */
function useSkippedKinds(wsId: Id | undefined): SearchKind[] {
  const modules = useModules(wsId);
  const off = modules.filter((m) => !m.on).map((m) => m.id);
  const key = off.join();
  return useMemo(() => {
    const skip: SearchKind[] = [];
    if (off.includes('invoices')) skip.push('invoice');
    if (off.includes('goals')) skip.push('goal');
    if (off.includes('san')) skip.push('san');
    for (const kind of ['contact', 'account', 'invoice', 'debt', 'schedule', 'goal', 'san', 'reconciliation'] as const) {
      if (entityPath('-', kind, '-') === null && !skip.includes(kind)) skip.push(kind);
    }
    return skip;
    // `key` resume `off`.
  }, [key]);
}

function useFoundContext(): FoundContext | null {
  const wsId = useOptionalWorkspaceId();
  const currency = useWorkspace(wsId).data?.currency ?? DEFAULT_CURRENCY;
  const today = useToday();
  return useMemo(() => (wsId === undefined ? null : { wsId, currency, today }), [wsId, currency, today]);
}

export function useSearch(query: string, only?: FoundKind): { found: Found | undefined; pending: boolean; failed: boolean; retry: () => void } {
  const ctx = useFoundContext();
  const wsId = ctx?.wsId;
  const skip = useSkippedKinds(wsId);
  const text = query.trim();
  // Una sola consulta en camino: mientras se contesta, lo que se sigue escribiendo espera, y al volver se pide solo lo
  // último. Así las teclas no hacen cola detrás de respuestas que ya nadie quiere.
  const [asked, setAsked] = useState(text);
  const request = useCuadraQuery({
    key: ['search', wsId, asked, only ?? null, skip],
    tables: SEARCH_TABLES,
    fn: (c) => c.search.find(wsId!, { text: asked, ...(only === undefined ? {} : { only: only as SearchKind }), skip }),
    enabled: wsId !== undefined && asked !== '',
    keepPrevious: true,
  });
  useEffect(() => {
    if (text !== asked && !request.isFetching) setAsked(text);
  }, [text, asked, request.isFetching]);

  const data = wsId === undefined || text === '' ? undefined : request.data;
  const found = useMemo(() => (data === undefined || ctx === null ? undefined : toFound(data, ctx)), [data, ctx]);
  const failed = text !== '' && asked === text && request.isError;
  const pending = wsId !== undefined && text !== '' && !failed && (data === undefined || data.text !== text || request.isPlaceholderData);
  return { found, pending, failed, retry: () => void request.refetch() };
}

/** Sin escribir: lo último abierto en este espacio (hasta 4) y lo que más se mueve (personas y cuentas). */
export function useSearchStart(): { recent: readonly FoundHit[]; frequent: readonly FoundHit[] } {
  const ctx = useFoundContext();
  const wsId = ctx?.wsId;
  const skip = useSkippedKinds(wsId);
  const refs = useRecent(wsId).filter((r) => !skip.includes(r.kind));
  const recent = useCuadraQuery({
    key: ['search.recent', wsId, refs],
    tables: SEARCH_TABLES,
    fn: (c) => c.search.lookup(wsId!, refs),
    enabled: wsId !== undefined && refs.length > 0,
    keepPrevious: true,
  }).data;
  const frequent = useCuadraQuery({ key: ['search.frequent', wsId], tables: SEARCH_TABLES, fn: (c) => c.search.frequent(wsId!), enabled: wsId !== undefined }).data;
  return useMemo(() => {
    if (ctx === null) return { recent: [], frequent: [] };
    const shown = (hits: readonly SearchHit[] | undefined) => present((hits ?? []).filter((h) => !skip.includes(h.kind)), ctx, []);
    return { recent: refs.length === 0 ? [] : shown(recent), frequent: shown(frequent) };
  }, [ctx, skip, recent, frequent, refs.length]);
}
