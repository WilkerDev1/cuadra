// Por venir → Agenda: cuánto sale, qué días y qué toca hoy, con su respuesta en la fila. En ancho, al lado va lo primero que
// toca o la ficha elegida. La tabla del contador es la misma agenda vista de otra forma (`?vista=tabla`).
import { useContext, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { List as ListIcon, Plus, Table2 } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { itemPath } from '../../../app/data/agendaPath';
import { InspectorContext, useOpenDetail } from '../../../app/registry/inspector';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useListKeys } from '../../../app/state/useListKeys';
import { addDays, isIsoDate } from '../../../core';
import { useT } from '../../../i18n';
import { formatDayMonth } from '../../../i18n/format';
import { Banner, Button, Disclosure, EmptyState, IconButton, List, PageHeader, Skeleton } from '../../../ui';
import { AgendaDays, OneDay, SettledRow } from '../components/AgendaDays';
import { AgendaHead, NEAR_DAYS } from '../components/AgendaHead';
import { AgendaRest, TryOther } from '../components/AgendaRest';
import { AgendaExport, AgendaTable } from '../components/AgendaTable';
import { ArrivalLine } from '../components/ArrivalLine';
import { StartFixed } from '../components/Ideas';
import { refKey, splitDay } from '../logic/agenda';
import { agendaDays, backTo, firstDay, outUntil } from '../logic/days';
import { newFixedPath } from '../logic/form';
import '../upcoming.css';

/** Hasta dónde mira la lista. Con el cobro más lejos (quien cobra al mes), un tramo más. */
const NEAR = 30;
const FAR = 60;
/** Los tramos que se proyectan, de menos a más. */
const SPANS = [NEAR, FAR, 90] as const;
/** Lo ya pagado: tantos días hacia atrás. */
const PAID_BACK = 30;

export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const payday = useCuadraQuery(queryDefs.payday(ws, NEAR));
  const far = (payday.data?.days ?? 0) > NEAR;
  const [longer, setLonger] = useState(0);
  const span = SPANS[Math.min((far ? 1 : 0) + longer, SPANS.length - 1)]!;
  const forecast = useCuadraQuery({ ...queryDefs.forecast(ws, { days: span }), enabled: payday.data !== undefined, keepPrevious: true });
  const fixed = useCuadraQuery(queryDefs.schedules(ws));
  const settled = useCuadraQuery(queryDefs.settled(ws, { from: addDays(today, -PAID_BACK), to: today }));
  const noted = useCuadraQuery(queryDefs.noted(ws)).data;
  const seen = useMemo(() => new Map((noted ?? []).map((n) => [refKey(n), n])), [noted]);
  const days = useMemo(() => (forecast.data === undefined ? [] : agendaDays(forecast.data, settled.data ?? [], backTo(forecast.data.items, today))), [forecast.data, settled.data, today]);
  const opened = useOpenDetail();
  // Con el panel al lado, lo que ayuda a decidir va en él.
  const beside = useContext(InspectorContext).mode === 'inspector';

  const table = params.get('vista') === 'tabla';
  const asked = params.get('dia');
  const day = (isIsoDate(asked) ? days.find((d) => d.date === asked && d.items.length + d.done.length > 0) : undefined) ?? null;
  const put = (key: string, value: string | null) =>
    setParams((p) => {
      const out = new URLSearchParams(p);
      if (value === null) out.delete(key);
      else out.set(key, value);
      return out;
    }, { replace: true });

  const items = forecast.data?.items ?? [];
  const keys = useListKeys({ rows: (day?.items ?? items).map((i) => i.key) });

  const bare = <PageHeader title={t('upcoming.agenda')} />;
  const failed = payday.isError ? payday : forecast.isError ? forecast : fixed.isError ? fixed : settled.isError ? settled : null;
  if (failed !== null)
    return (
      <div className="up">
        {bare}
        <Banner tone="error" action={<Button onClick={() => void failed.refetch()}>{t('upcoming.retry')}</Button>}>
          {t('upcoming.error')}
        </Banner>
      </div>
    );
  // Hasta saber si hay algo, ni el vacío ni el botón de crear.
  if (payday.data === undefined || forecast.data === undefined || fixed.data === undefined || settled.data === undefined)
    return (
      <div className="up">
        {bare}
        <Skeleton rows={7} />
      </div>
    );

  const view = forecast.data;
  const done = settled.data;
  const split = splitDay(payday.data, today);
  if (view.items.length === 0 && fixed.data.every((s) => s.status === 'ended' || s.status === 'finished'))
    return (
      <div className="up">
        {bare}
        <ArrivalLine />
        <StartFixed
          extra={[
            { id: 'san', label: t('upcoming.start.san'), ...thingMark('san'), module: 'san', to: `/e/${ws}/personas/sanes/nuevo` },
            { id: 'invoice', label: t('upcoming.start.invoice'), ...thingMark('invoice'), tint: 3, module: 'invoices', to: `/e/${ws}/facturas/nueva` },
          ]}
        />
      </div>
    );
  const open = view.items.find((i) => opened !== null && itemPath(i, ws)?.split('?')[0] === opened)?.key ?? null;
  const { next } = payday.data;
  const crowd = beside || view.crowded === null ? null : { date: view.crowded.date, node: <TryOther view={view} /> };
  return (
    <div className="up">
      <PageHeader
        title={t('upcoming.agenda')}
        actions={
          <>
            {table ? <AgendaExport items={view.items} days={days} /> : null}
            <IconButton icon={table ? ListIcon : Table2} label={t(table ? 'upcoming.table.off' : 'upcoming.table')} onClick={() => put('vista', table ? null : 'tabla')} />
            <IconButton icon={Plus} label={t('upcoming.new')} className="up-new" onClick={() => go(newFixedPath(ws))} />
          </>
        }
      />
      {table ? null : <AgendaHead days={days} outMinor={outUntil(items, next === null ? addDays(today, NEAR) : addDays(next.date, -1))} payday={payday.data} today={today} first={firstDay(days, today, NEAR_DAYS)} split={split} span={NEAR} day={day} onDay={(d) => put('dia', d)} crowded={crowd?.date ?? null} />}
      {table ? null : <ArrivalLine />}
      <div ref={keys.ref} className="up-list">
        {table ? (
          <AgendaTable items={items} days={days} selected={open} />
        ) : day !== null ? (
          <OneDay day={day} noted={seen} opened={open} aside={crowd?.date === day.date ? crowd.node : null} />
        ) : items.length === 0 ? (
          <EmptyState
            message={t('upcoming.nothing', { date: formatDayMonth(addDays(today, span)) })}
            {...(span === SPANS[SPANS.length - 1] ? {} : { action: <Button variant="ghost" loading={forecast.isFetching} onClick={() => setLonger((n) => n + 1)}>{t('upcoming.nothing.more')}</Button> })}
          />
        ) : (
          <AgendaDays items={items} days={days} split={split} today={today} payday={payday.data} noted={seen} opened={open} aside={crowd ?? undefined} />
        )}
      </div>
      {day !== null && !table ? <Button variant="secondary" className="up-all" onClick={() => put('dia', null)}>{t('upcoming.days.all')}</Button> : null}
      {beside || table || day !== null || done.length === 0 ? null : (
        <Disclosure label={t('upcoming.settled')} aside={String(done.length)}>
          <List label={t('upcoming.settled')}>{done.map((d) => <SettledRow key={d.transactionId} item={d} />)}</List>
        </Disclosure>
      )}
      {table ? null : <AgendaRest view={view} done={done} />}
    </div>
  );
}
