// Pendientes: qué se pasó, qué toca y qué va primero, con su botón. Arriba, cuánto hay por cobrar y por pagar; al final, lo
// que puede esperar. Sale del libro, así que se vacía al resolverlo: no hay nada que marcar como leído.
import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { CheckCheck } from 'lucide-react';
import { itemPath } from '../../../app/data/agendaPath';
import { usePostMany } from '../../../app/data/answers';
import type { AttentionLine } from '../../../app/data/attention';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useCurrency, useWorkspaceId, useWorkspaces } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { toldIn, useAttentionLines, usePostable, useSnooze, type Pending } from '../../../app/data/useAttentionLines';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useWaiting } from '../../../app/proposals/data';
import { Waiting } from '../../../app/proposals/Waiting';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useKeepFocus } from '../../../app/state/useKeepFocus';
import { useListKeys } from '../../../app/state/useListKeys';
import { attentionTotals } from '../../../core';
import { useT } from '../../../i18n';
import { formatLongDay, formatRelativeDay } from '../../../i18n/format';
import { Banner, Button, cx, Disclosure, EmptyState, InOut, List, ListGroup, ListItem, PageHeader, Skeleton, SpaceMark } from '../../../ui';
import { FirstUp } from '../components/FirstUp';
import { PendingIcon, PendingMark, SourceMark } from '../components/PendingMark';
import { PendingRow } from '../components/PendingRow';
import { useSettling } from '../components/useSettling';
import { arrange, isWorthTotalling, type Side } from '../logic/pending';
import '../home.css';

const SIDES: Record<string, Side> = { cobrar: 'in', pagar: 'out' };
const PARAM: Record<Side, string> = { in: 'cobrar', out: 'pagar' };

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { data, isError, refetch } = useAttentionLines();
  return (
    <div className="pend-page">
      <PageHeader title={t('attention.title')} />
      {data !== undefined ? (
        <Board key={ws} data={data} />
      ) : isError ? (
        <Banner tone="error" action={<Button onClick={refetch}>{t('attention.retry')}</Button>}>
          {t('attention.error')}
        </Banner>
      ) : (
        <Skeleton rows={5} />
      )}
    </div>
  );
}

function Board({ data }: { data: Pending }) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const dates = usePostable();
  const [params, setParams] = useSearchParams();
  const waiting = useWaiting(ws);
  // Lo que propone una IA va entero arriba, en sus tarjetas: aquí no se repite en una línea.
  const own = useMemo(() => data.lines.filter((l) => l.kind !== 'proposal_waiting'), [data.lines]);
  const { lines, done } = useSettling(own, data.later);
  const whole = arrange(lines, null);
  const totalled = whole.first !== null && isWorthTotalling(data.lines);
  // Un filtro que se quedó sin nada, o sin la cifra que lo quita, no deja la pantalla en blanco.
  const asked = SIDES[params.get('ver') ?? ''];
  const side = totalled && asked !== undefined && lines.some((l) => l.side === asked) ? asked : null;
  const { first, groups, chores } = side === null ? whole : arrange(lines, side);
  const keys = useListKeys({ rows: [...groups.flatMap((g) => g.rows), ...chores].map((l) => l.id) });
  const box = useKeepFocus(keys.ref);
  const row = (line: AttentionLine, dated = true) => <PendingRow key={line.id} line={line} dates={dates(line)} dated={dated} done={done.has(line.id)} menu />;

  const totals = attentionTotals(data.lines.flatMap((l) => l.items));
  const about = (of: Side) => (data.lines.some((l) => l.side === of && l.estimate) ? t('attention.about') : undefined);
  const toggle = (next: Side) => () => setParams(next === side ? {} : { ver: PARAM[next] }, { replace: true, preventScrollReset: true });

  // Sin nada con día, las tareas del libro son la lista: no se quedan solas en la columna de al lado.
  const idle = first === null;
  const calm = whole.first === null || (whole.groups.length === 0 && !done.has(whole.first.id));
  const tasks = chores.length === 0 ? null : (
    <List label={t('attention.group.whenever')} className="pend-groups">
      <ListGroup label={t('attention.group.whenever')}>{chores.map((l) => row(l))}</ListGroup>
    </List>
  );
  return (
    <div ref={box} className={cx('pend-two', side !== null && 'pend-two--side')}>
      <div className="pend-main">
        {!totalled ? null : (
          <InOut
            inMinor={totals.inMinor}
            outMinor={totals.outMinor}
            currency={currency}
            inLabel={t('attention.toCollect')}
            outLabel={t('attention.toPay')}
            inMeta={about('in')}
            outMeta={about('out')}
            pressed={side}
            onOpenIn={toggle('in')}
            onOpenOut={toggle('out')}
          />
        )}
        {side === null ? <Waiting ws={ws} waiting={waiting} /> : null}
        {idle && tasks === null && waiting.groups.length === 0 ? <AllDone data={data} /> : null}
        {first === null ? null : <FirstUp line={first} dates={dates(first)} done={done.has(first.id)} />}
        {groups.length === 0 ? null : (
          <List label={t('attention.title')} className="pend-groups">
            {groups.map((g) => (
              <ListGroup key={g.id} label={t(`attention.group.${g.id}`)} {...bulkOf(g.all.filter((l) => !done.has(l.id)).flatMap((l) => dates(l) ?? []))}>
                {g.rows.map((l) => row(l, g.id !== 'today'))}
              </ListGroup>
            ))}
          </List>
        )}
        {idle ? tasks : null}
        {calm && side === null ? <Next /> : null}
      </div>
      <div className="pend-aside">
        {idle ? null : tasks}
        <Snoozed lines={data.later} />
        <Others />
      </div>
    </div>
  );
}

/** Con dos o más que se anotan tal cual, todas de una vez. */
function bulkOf(refs: Parameters<ReturnType<typeof usePostMany>['mutate']>[0]) {
  return refs.length < 2 ? {} : { total: <PostAll refs={refs} /> };
}
function PostAll({ refs }: { refs: Parameters<ReturnType<typeof usePostMany>['mutate']>[0] }) {
  const t = useT();
  const many = usePostMany();
  return (
    <Button size="sm" variant="ghost" icon={CheckCheck} loading={many.isPending} onClick={() => many.mutate(refs)}>
      {t('upcoming.many', { n: refs.length })}
    </Button>
  );
}

/** Nada por hacer. Lo dejado para otro día no está hecho: ahí no hay nada que celebrar. */
function AllDone({ data }: { data: Pending }) {
  const t = useT();
  if (data.lines.length > 0) return null;
  return data.later.length > 0 ? <EmptyState message={t('attention.later.only')} /> : <EmptyState kind="clear" message={t('attention.none')} />;
}

/** Con la lista casi vacía, lo siguiente que viene: quien entra a mirar se va sabiendo hasta cuándo está tranquilo. */
function Next() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const told = useCuadraQuery({ ...queryDefs.attention(ws), select: toldIn }).data;
  const item = useCuadraQuery(queryDefs.forecast(ws, { days: 30 })).data?.items.find((i) => told?.(i) === false);
  if (item === undefined) return null;
  const path = itemPath(item, ws);
  return (
    <List label={t('attention.next')} className="pend-groups">
      <ListGroup label={t('attention.next')}>
        <ListItem
          className="pend-row"
          wrap
          lead={<SourceMark source={item.source} />}
          title={item.description}
          meta={formatLongDay(item.date)}
          trailing={<FixedAmount minor={item.amountMinor} kind={item.kind} estimate={item.amountIsEstimate} />}
          {...(path === null ? {} : { href: hrefOf(path), onOpen: () => go(path) })}
        />
      </ListGroup>
    </List>
  );
}

/** Lo que se dejó para otro día. Se puede traer de vuelta. */
function Snoozed({ lines }: { lines: readonly AttentionLine[] }) {
  const t = useT();
  const go = useGo();
  const today = useToday();
  const snooze = useSnooze();
  if (lines.length === 0) return null;
  return (
    <Disclosure label={t('attention.later.title')} aside={lines.length}>
      <List label={t('attention.later.title')}>
        {lines.map((line) => (
          <ListItem
            key={line.id}
            rowId={line.id}
            className="pend-row"
            wrap
            lead={line.group === 'whenever' ? <PendingIcon kind={line.kind} /> : <PendingMark line={line} />}
            title={line.title}
            meta={t('attention.later.back', { when: formatRelativeDay(line.items[0]?.snoozedUntil ?? today, today) })}
            control={
              <Button size="sm" variant="ghost" className="nowrap" loading={snooze.isPending} aria-label={t('attention.later.nowOf', { name: line.title })} onClick={() => snooze.mutate({ keys: line.items.map((it) => it.key), until: null, toast: { key: 'attention.later.returned', params: { name: line.title } } })}>
                {t('attention.later.now')}
              </Button>
            }
            href={hrefOf(line.href)}
            onOpen={() => go(line.href)}
          />
        ))}
      </List>
    </Disclosure>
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
              className="pend-space pend-row"
              wrap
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
