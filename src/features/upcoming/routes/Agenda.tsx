// Por venir → Agenda: lo que sale de aquí al día de cobro, y cada cosa con su «Pagado». En ancho, el saldo va al lado.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { CheckCheck, ChevronRight, Plus } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useListKeys } from '../../../app/state/useListKeys';
import type { ForecastView, IsoDate, PaydayView } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, EmptyState, HeroAmount, List, ListGroup, PageHeader, Skeleton } from '../../../ui';
import { bulkOf, groupAgenda, refKey, splitDay, type AgendaGroup } from '../logic/agenda';
import { newFixedPath } from '../logic/form';
import { AgendaRow } from '../components/AgendaRow';
import { ArrivalLine } from '../components/ArrivalLine';
import { Balance, useLowWords } from '../components/Balance';
import { StartFixed } from '../components/Ideas';
import { usePostMany } from '../components/answers';
import { useWords } from '../components/words';
import '../upcoming.css';

/** Hasta dónde mira la lista. Con el cobro más lejos (quien cobra al mes), un tramo más. */
const NEAR = 30;
const FAR = 60;

export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const payday = useCuadraQuery(queryDefs.payday(ws, NEAR));
  const far = (payday.data?.days ?? 0) > NEAR;
  const forecast = useCuadraQuery({ ...queryDefs.forecast(ws, { days: far ? FAR : NEAR }), enabled: payday.data !== undefined });
  const fixed = useCuadraQuery(queryDefs.schedules(ws));
  const wide = atLeast(useBreakpoint(), 'expanded');
  const [day, setDay] = useState<IsoDate | null>(null);

  const header = (
    <PageHeader
      title={t('upcoming.agenda')}
      actions={
        <Button variant="secondary" icon={Plus} onClick={() => go(newFixedPath(ws))}>
          {t('upcoming.new')}
        </Button>
      }
    />
  );
  const failed = payday.isError ? payday : forecast.isError ? forecast : fixed.isError ? fixed : null;
  if (failed !== null)
    return (
      <div className="up">
        {header}
        <Banner tone="error" action={<Button onClick={() => void failed.refetch()}>{t('upcoming.retry')}</Button>}>
          {t('upcoming.error')}
        </Banner>
      </div>
    );
  if (payday.data === undefined || forecast.data === undefined || fixed.data === undefined)
    return (
      <div className="up">
        {header}
        <Skeleton rows={7} />
      </div>
    );

  const items = forecast.data.items;
  const groups = groupAgenda(items, splitDay(payday.data, today));
  if (groups.length === 0 && fixed.data.every((s) => s.status === 'ended' || s.status === 'finished'))
    return (
      <div className="up">
        {header}
        <ArrivalLine />
        <StartFixed />
      </div>
    );
  return (
    <div className="up">
      {header}
      <Owed payday={payday.data} />
      <ArrivalLine />
      <div className="up-two">
        {groups.length === 0 ? <EmptyState variant="no-results" message={t('upcoming.nothing', { days: far ? FAR : NEAR })} /> : <Groups groups={groups} payday={payday.data} day={day} />}
        {wide ? <Side view={forecast.data} day={day} onDay={setDay} /> : null}
      </div>
    </div>
  );
}

/** Lo que sale antes de cobrar: la misma cifra, y la misma lista detrás, que en Inicio. */
function Owed({ payday }: { payday: PaydayView }) {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const { next, leftMinor } = payday;
  const known = next !== null && leftMinor !== null;
  return (
    <HeroAmount
      label={next === null ? t('upcoming.out.days', { n: NEAR }) : t('upcoming.out.until', { date: words.short(next.date) })}
      minor={payday.outMinor}
      currency={currency}
      {...(known
        ? {
            meta: (
              <Link to={`/e/${ws}/hasta-cobrar`} className="up-hero__link" preventScrollReset>
                {t(leftMinor < 0 ? 'upcoming.short' : 'upcoming.left', { amount: words.money(Math.abs(leftMinor)) })}
                <ChevronRight aria-hidden="true" />
              </Link>
            ),
          }
        : {})}
    />
  );
}

function Groups({ groups, payday, day }: { groups: readonly AgendaGroup[]; payday: PaydayView; day: IsoDate | null }) {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useWords();
  const many = usePostMany();
  const noted = useCuadraQuery(queryDefs.noted(ws)).data;
  const seen = useMemo(() => new Map((noted ?? []).map((n) => [refKey(n), n])), [noted]);
  const items = groups.flatMap((g) => g.items);
  const keys = useListKeys({ rows: items.map((i) => i.key) });

  // Elegir un día en la gráfica trae sus filas a la vista.
  const first = useRef<string | null>(null);
  first.current = day === null ? null : (items.find((i) => i.date === day)?.key ?? null);
  useEffect(() => {
    if (first.current !== null) keys.ref.current?.querySelector(`[data-row="${CSS.escape(first.current)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [day, keys.ref]);

  const label = (g: AgendaGroup): string => {
    if (g.id === 'before') return payday.next === null ? t('upcoming.group.week') : t('upcoming.group.before');
    if (g.id === 'after') return payday.next === null ? t('upcoming.group.later') : t('upcoming.group.from', { date: words.short(payday.next.date) });
    return t(`upcoming.group.${g.id}`);
  };
  return (
    <div ref={keys.ref} className="up-agenda">
      <List label={t('upcoming.agenda')} className="up-groups">
        {groups.map((g) => {
          const bulk = g.id === 'overdue' ? bulkOf(g.items, new Set(seen.keys())) : [];
          return (
            <ListGroup
              key={g.id}
              label={label(g)}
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
              {g.items.map((i) => (
                <AgendaRow key={i.key} item={i} dated={g.id !== 'today'} answers={g.id !== 'after'} selected={i.date === day} noted={i.scheduleId === null ? undefined : seen.get(refKey({ scheduleId: i.scheduleId, dueDate: i.dueDate }))} />
              ))}
            </ListGroup>
          );
        })}
      </List>
    </div>
  );
}

function Side({ view, day, onDay }: { view: ForecastView; day: IsoDate | null; onDay: (d: IsoDate | null) => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const low = useLowWords()(view);
  return (
    <aside className="up-side" aria-labelledby="up-side">
      <h2 id="up-side" className="t-title">
        <Link to={`/e/${ws}/por-venir/proyeccion`} viewTransition>
          {t('upcoming.projection')}
          <ChevronRight aria-hidden="true" />
        </Link>
      </h2>
      <p>
        <span className="t-body-sm">{low.label}</span>
        <AmountText minor={view.lowest.balanceMinor} currency={currency} size="m" neutral />
        {low.warn === null ? null : <span className="up-warn">{low.warn}</span>}
      </p>
      <Balance view={view} selected={day} onSelect={onDay} height={220} />
    </aside>
  );
}
