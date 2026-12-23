import { toIsoDate, type AuditEntry, type Id } from '../../core';
import { formatDate } from '../../i18n/format';
import { hasKey, useT } from '../../i18n';
import { DetailHistory, Skeleton } from '../../ui';
import { useWorkspaceId } from './hooks';
import { queryDefs } from './queryDefs';
import { useCuadraQuery } from './useCuadraQuery';

const words = (e: AuditEntry): Record<string, string | number> => Object.fromEntries(Object.entries(e.params ?? {}).filter((x): x is [string, string | number] => typeof x[1] === 'string' || typeof x[1] === 'number'));

/** El historial de una cosa al pie de su ficha: lo mismo que dice Historial, solo lo suyo y de lo último a lo primero. */
export function EntityHistory({ entityType, id }: { entityType: string; id: Id }) {
  return (
    <DetailHistory>
      <Entries entityType={entityType} id={id} />
    </DetailHistory>
  );
}

function Entries({ entityType, id }: { entityType: string; id: Id }) {
  const t = useT();
  const q = useCuadraQuery(queryDefs.entityHistory(useWorkspaceId(), entityType, id));
  if (q.isError) return <p>{t('common.history.error')}</p>;
  if (q.data === undefined) return <Skeleton rows={2} />;
  if (q.data.length === 0) return <p>{t('common.history.none')}</p>;
  return (
    <ol className="ui-changes">
      {q.data.map((e) => (
        <li key={e.id}>
          <time dateTime={e.at}>{formatDate(toIsoDate(new Date(e.at)))}</time>
          <span>{hasKey(e.message) ? t(e.message, words(e)) : t(`auditlog.action.${e.action}`)}</span>
        </li>
      ))}
    </ol>
  );
}
