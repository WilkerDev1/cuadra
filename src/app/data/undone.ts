// Deshacer algo del historial, dicho en palabras: a qué pantalla lleva cada entrada, qué cambió después y qué se queda. Lo usan
// Historial y lo que hizo un asistente.
import { isDomainError, undoOutlook, type AuditEntry, type Id, type UndoOutlook } from '../../core';
import { formatPeriod } from '../../i18n/format';
import { entityPath } from '../registry/entities';
import { hrefFor } from '../registry/links';
import { entryName, entryParts, type ChangeContext } from './changes';
import { movementsHref } from './txFilterUrl';

/** Más de estos no caben en una dirección: entonces la entrada no lleva a la lista. */
const MAX_IDS = 60;

/** A qué pantalla lleva la entrada; `null` si no hay a dónde. */
export function entryTarget(e: AuditEntry, wsId: Id): string | null {
  const { entityId: id } = e;
  switch (e.entityType) {
    case 'transaction': {
      if (id !== null) return hrefFor({ type: 'movement', id }, wsId);
      // Un cambio a varios a la vez: la lista de esos mismos, también los que se anularon.
      const ids = [...new Set(e.changes.flatMap((c) => c.entityId ?? []))];
      return ids.length === 0 || ids.length > MAX_IDS ? null : movementsHref(wsId, { period: { preset: 'all' }, ids, status: 'all' });
    }
    // Un grupo no tiene pantalla propia: se abre por uno de sus movimientos.
    case 'split':
    case 'transfer': {
      const side = e.changes.find((c) => c.entityId !== null)?.entityId ?? null;
      return side === null ? null : hrefFor({ type: 'movement', id: side }, wsId);
    }
    case 'batch': {
      const batch = e.batchId ?? id;
      return batch === null ? null : hrefFor({ type: 'batch', id: batch }, wsId);
    }
    case 'journal_entry':
      return id === null ? null : hrefFor({ type: 'journal', id }, wsId);
    case 'account':
    case 'schedule':
    case 'goal':
    case 'debt':
    case 'san':
    case 'closing':
      return id === null ? null : entityPath(wsId, e.entityType, id);
    // El arqueo y la conciliación abren la suya; sin su id, la cuenta.
    case 'cash_count':
    case 'statement': {
      const own = id === null ? null : entityPath(wsId, e.entityType === 'statement' ? 'reconciliation' : 'count', id);
      return own ?? (e.accountId === null ? null : entityPath(wsId, 'account', e.accountId));
    }
    // Un borrador descartado ya no tiene ficha.
    case 'invoice':
      return id === null || e.message.endsWith('.discard') ? null : entityPath(wsId, 'invoice', id);
    // Una persona es una opción de su lista: la distingue lo que dice la entrada. Las demás viven en su campo.
    case 'option': {
      if (isContact(e)) return id === null ? null : entityPath(wsId, 'contact', id);
      const field = e.params?.['fieldId'];
      return typeof field === 'string' ? `/e/${wsId}/ajustes/campos/${field}` : null;
    }
    case 'field':
      return id === null || e.message === 'audit.field.delete' ? null : `/e/${wsId}/ajustes/campos/${id}`;
    default:
      return null;
  }
}

export const isContact = (e: Pick<AuditEntry, 'message'>): boolean => e.message.startsWith('audit.contact.');

/** Cuánto de un grupo se lee de una vez, que es lo más que da el historial. */
export const WHOLE_GROUP = 500;

/** Si no se deshizo porque algo cambió después: cómo se llama y dónde verlo. `whole`: las entradas del grupo. */
export function changedSince(error: unknown, whole: readonly AuditEntry[], ctx: Pick<ChangeContext, 't' | 'formatDate'>, ws: string): { name: string; to: string | null } | null {
  if (!isDomainError(error) || error.code !== 'changed_later') return null;
  const id = error.details?.['entityId'];
  const entry = whole.find((e) => e.entityId === id) ?? whole.find((e) => e.changes.some((l) => l.entityId === id));
  return entry === undefined ? null : { name: entryName(entry) ?? entryParts(entry, ctx).title, to: entryTarget(entry, ws) };
}

/** Lo que se dice al deshacer un grupo. Lo que no se borra se nombra: la cuenta que se creó sigue ahí, archivada. */
export function groupUndone(entries: readonly AuditEntry[], t: (key: string, params?: Record<string, string>) => string, filed: UndoOutlook['filed'] = []): { key: string; params?: Record<string, string> } {
  const { leaves } = undoOutlook(entries);
  const more = [...leaves.map((l) => t(`auditlog.undo.left.${l}`)), ...(filed.length === 0 ? [] : [t('auditlog.undo.left.filed', { what: filedText(filed) })])];
  return more.length === 0 ? { key: 'auditlog.undo.done' } : { key: 'auditlog.undo.left', params: { what: more.join(' ') } };
}

/** «606 de junio 2026, IT-1 de junio 2026». */
export const filedText = (filed: NonNullable<UndoOutlook['filed']>): string =>
  filed.map((f) => `${f.obligation.toUpperCase().replace(/^(IT|IR)/, '$1-')} de ${formatPeriod(`${f.period}-01`, 'month')}`).join(', ');

/** Lo que se dice al deshacer. Si algo se quedó como está, cuánto y por qué, con las palabras del cambio en bloque. */
export function undoReport(done: number, kept: ReadonlyArray<{ reason: string; count: number }>, t: (key: string, params?: Record<string, string | number>) => string): { key: string; params?: Record<string, string | number> } {
  const n = kept.reduce((sum, k) => sum + k.count, 0);
  if (n === 0) return { key: done > 0 ? 'auditlog.undo.done' : 'auditlog.undo.nothing' };
  const why = kept.map((k) => t(`ledger.bulk.skip.${k.reason}`)).join(', ');
  return done === 0 ? { key: 'auditlog.undo.kept', params: { n, why } } : { key: 'auditlog.undo.some', params: { n: done, rest: t('ledger.bulk.left', { n }), why } };
}
