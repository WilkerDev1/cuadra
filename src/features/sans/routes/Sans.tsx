import { Plus } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { SanView } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, EmptyState, List, ListItem, PageHeader, Skeleton } from '../../../ui';
import { NumberMark, useSanLine } from '../components/parts';
import { roundOf } from '../logic';
import '../sans.css';

/** Personas → Sanes: cada uno con su ronda y lo que me deben o debo. */
export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const line = useSanLine();
  const currency = useCurrency();
  const q = useCuadraQuery(queryDefs.sans(ws, { includeClosed: true }));
  const base = `/e/${ws}/personas/sanes`;
  const header = (
    <PageHeader
      title={t('sans.title')}
      actions={
        <Button variant="secondary" icon={Plus} onClick={() => go(`${base}/nuevo`)}>
          {t('sans.add')}
        </Button>
      }
    />
  );
  if (q.isError) return <>{header}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('sans.retry')}</Button>}>{t('sans.error')}</Banner></>;
  if (q.data === undefined) return <>{header}<Skeleton rows={4} /></>;
  const open = q.data.filter((s) => s.closedAt === null);
  const closed = q.data.filter((s) => s.closedAt !== null);

  const row = (s: SanView) => {
    const position = s.state === null || s.closedAt !== null ? 0 : s.state.owedMinor - s.state.owingMinor;
    return (
      <ListItem
        key={s.id}
        lead={<NumberMark n={roundOf(s)} mine={false} past={false} />}
        title={s.name}
        name={s.name}
        meta={s.closedAt === null ? line(s, today, true) : undefined}
        muted={s.closedAt !== null}
        {...(position === 0 ? {} : { trailing: <AmountText minor={Math.abs(position)} currency={currency} neutral />, trailingMeta: t(position > 0 ? 'sans.owed' : 'sans.owing') })}
        href={hrefOf(`${base}/${s.id}`)}
        onOpen={() => go(`${base}/${s.id}`)}
      />
    );
  };

  return (
    <div className="sans">
      {header}
      {open.length === 0 ? closed.length === 0 ? <EmptyState message={t('sans.empty')} /> : null : <List label={t('sans.title')}>{open.map(row)}</List>}
      {closed.length === 0 ? null : (
        <section className="sans-part" aria-labelledby="sans-closed">
          <h2 id="sans-closed" className="t-title-lg">
            {t('sans.closed')}
          </h2>
          <List label={t('sans.closed')}>{closed.map(row)}</List>
        </section>
      )}
    </div>
  );
}
