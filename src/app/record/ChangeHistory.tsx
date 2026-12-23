// El pie de una ficha: qué le ha pasado, de lo primero a lo último, en palabras (`app/data/changes`). Va dentro de
// `DetailHistory`, que no lo monta hasta que se abre.
import { useMemo } from 'react';
import type { AuditEntry, Id } from '../../core';
import { useT } from '../../i18n';
import { formatDate } from '../../i18n/format';
import { DetailHistory, Skeleton } from '../../ui';
import { changeLines, entryText, oldestFirst, type ChangeContext } from '../data/changes';
import { errorMessage } from '../data/errorMessage';
import { useAccounts, useFields, useMoneyFormat, useWorkspaceId } from '../data/hooks';
import { queryDefs } from '../data/queryDefs';
import { useCuadraQuery } from '../data/useCuadraQuery';
import './record.css';

/** Lo que hace falta para leer cualquier cambio: campos, cuentas e impuestos por su nombre, también los que ya no se usan. */
export function useChangeContext(): ChangeContext {
  const t = useT();
  const formatMoney = useMoneyFormat();
  const fields = useFields({ includeInactive: true }).data;
  const accounts = useAccounts({ includeArchived: true }).data;
  const taxes = useCuadraQuery(queryDefs.allTaxes(useWorkspaceId())).data;
  return useMemo(() => {
    const names = { account: new Map((accounts ?? []).map((a) => [a.id, a.name])), tax: new Map((taxes ?? []).map((x) => [x.id, x.name])) };
    return { t, formatMoney, formatDate, fields: fields ?? [], nameOf: (type, id) => names[type].get(id) ?? null };
  }, [t, formatMoney, fields, accounts, taxes]);
}

const clock = new Intl.DateTimeFormat('es-DO', { hour: 'numeric', minute: '2-digit' });
const localDay = (at: string): string => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** El historial de una cosa (una deuda, una factura, una persona) al pie de su ficha. */
export function EntityHistory({ entityType, id }: { entityType: string; id: Id }) {
  return (
    <DetailHistory>
      <Entries entityType={entityType} id={id} />
    </DetailHistory>
  );
}

function Entries({ entityType, id }: { entityType: string; id: Id }) {
  const q = useCuadraQuery(queryDefs.entityHistory(useWorkspaceId(), entityType, id));
  return <ChangeHistory entries={q.data} error={q.error} />;
}

export function ChangeHistory({ entries, error }: { entries: readonly AuditEntry[] | undefined; error?: unknown }) {
  const t = useT('auditlog');
  const tAll = useT();
  const ctx = useChangeContext();
  if (error !== undefined && error !== null) return <p className="rec-empty">{errorMessage(error, tAll)}</p>;
  if (entries === undefined) return <Skeleton rows={2} />;
  if (entries.length === 0) return <p className="rec-empty">{t('empty')}</p>;
  return (
    <ol className="rec-history">
      {oldestFirst(entries).map((e) => (
        <li key={e.id}>
          <p className="rec-history__what">{entryText(e, ctx)}</p>
          <time className="rec-history__when num" dateTime={e.at}>
            {formatDate(localDay(e.at))}, {clock.format(new Date(e.at))}
          </time>
          {changeLines(e, ctx).map((l) => (
            <p key={`${l.path} ${l.label}`} className="rec-change">
              <span className="rec-change__label">{l.label}</span>
              <span className="rec-change__values">
                <span className="visually-hidden">{t('changeFrom')} </span>
                <del>{l.old ?? t('empty.value')}</del>
                <span aria-hidden="true"> → </span>
                <span className="visually-hidden"> {t('changeTo')} </span>
                <ins>{l.new ?? t('empty.value')}</ins>
              </span>
            </p>
          ))}
        </li>
      ))}
    </ol>
  );
}
