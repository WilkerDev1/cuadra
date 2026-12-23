// Pendientes: todo lo que pide algo, por cuándo toca, y cuánto espera en los demás espacios. Sale del libro, así que se
// vacía al resolverlo; no hay nada que marcar como leído.
import { CheckCheck } from 'lucide-react';
import { usePostMany } from '../../../app/data/answers';
import type { AttentionGroup, AttentionLine } from '../../../app/data/attention';
import { useWorkspaceId, useWorkspaces } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useAttentionLines, usePostable } from '../../../app/data/useAttentionLines';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { Banner, Button, EmptyState, List, ListGroup, ListItem, Skeleton, SpaceMark } from '../../../ui';
import { PendingRow } from '../components/PendingRow';
import '../home.css';

export function Component() {
  const t = useT();
  const { data, isError, refetch } = useAttentionLines();
  if (data === undefined)
    return isError ? (
      <Banner tone="error" action={<Button onClick={refetch}>{t('attention.retry')}</Button>}>
        {t('attention.error')}
      </Banner>
    ) : (
      <Skeleton rows={5} />
    );
  return (
    <div className="pend-sheet">
      {data.lines.length === 0 ? <EmptyState variant="no-results" message={t('attention.none')} /> : <Groups lines={data.lines} />}
      <Others />
    </div>
  );
}

function Groups({ lines }: { lines: readonly AttentionLine[] }) {
  const t = useT();
  const dates = usePostable();
  const many = usePostMany();
  const groups = new Map<AttentionGroup, AttentionLine[]>();
  for (const line of lines) groups.set(line.group, [...(groups.get(line.group) ?? []), line]);
  const row = (line: AttentionLine) => <PendingRow key={line.id} line={line} dates={dates(line)} dated={line.group !== 'today'} />;
  // El libro dañado no es un grupo más: va en su propia pieza, delante y sin cabecera.
  const damaged = groups.get('first');
  const rest = [...groups].filter(([group]) => group !== 'first');
  return (
    <>
      {damaged === undefined ? null : <List label={damaged[0]!.title}>{damaged.map(row)}</List>}
      {rest.length === 0 ? null : (
        <List label={t('attention.title')} className="pend-groups">
          {rest.map(([group, own]) => {
            const bulk = own.flatMap(dates);
            return (
              <ListGroup
                key={group}
                label={t(`attention.group.${group}`)}
                {...(bulk.length < 2
                  ? {}
                  : {
                      total: (
                        <Button size="sm" variant="filled" icon={CheckCheck} loading={many.isPending} onClick={() => many.mutate(bulk)}>
                          {t('upcoming.many', { n: bulk.length })}
                        </Button>
                      ),
                    })}
              >
                {own.map(row)}
              </ListGroup>
            );
          })}
        </List>
      )}
    </>
  );
}

/** Los demás espacios, solo si algo espera ahí. Cada uno abre sus pendientes. */
function Others() {
  const t = useT();
  const go = useGo();
  const spaces = useWorkspaces().data;
  const waiting = useCuadraQuery(queryDefs.waiting(useWorkspaceId())).data?.filter((w) => w.count > 0) ?? [];
  if (waiting.length === 0) return null;
  return (
    <List label={t('attention.others')} className="pend-groups">
      <ListGroup label={t('attention.others')}>
        {waiting.map((w) => {
          const space = spaces?.find((s) => s.id === w.workspaceId);
          const to = `/e/${w.workspaceId}/pendientes`;
          return (
            <ListItem
              key={w.workspaceId}
              lead={<SpaceMark id={w.workspaceId} name={w.name} color={space?.color ?? null} />}
              title={w.name}
              trailing={
                <>
                  <span className="num" aria-hidden="true">{w.count}</span>
                  <span className="visually-hidden">{t('attention.badge', { n: w.count })}</span>
                </>
              }
              chevron
              href={hrefOf(to)}
              onOpen={() => go(to)}
            />
          );
        })}
      </ListGroup>
    </List>
  );
}
