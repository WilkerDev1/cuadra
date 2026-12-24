// Lo marcado, dibujado con sus propios datos: un dibujo por clase, sin texto que lo explique. Llega después que la lista y
// en un hueco que ya tenía sitio; si no hay nada que dibujar, la ficha se queda más baja.
import type { CSSProperties, ReactNode } from 'react';
import { addDays, type Currency, type Id, type IsoDate, type TxKind } from '../../core';
import { useT } from '../../i18n';
import { formatShortDate, getLocale } from '../../i18n/format';
import { AmountText, Columns, cx, Meter, Trend, useAmountString } from '../../ui';
import { queryDefs } from '../data/queryDefs';
import type { FoundHit, FoundKind } from '../data/search';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { useToday } from '../state/day';
import { around, columnLabels, daysOf, monthsOf, pathOf, shortMonth, timesLike, type Path, type Time } from './searchSeries';

interface DrawingProps {
  hit: FoundHit;
  wsId: Id;
  currency: Currency;
  /** Lo que va si no hay nada que dibujar. */
  none: ReactNode;
}

const DRAWN: Partial<Record<FoundKind, (props: DrawingProps) => ReactNode>> = {
  transaction: Movement,
  schedule: Fixed,
  contact: Person,
  account: Account,
  category: Category,
  goal: Goal,
  san: San,
  debt: Debt,
};

/** `rested`: ya se sabe qué se está mirando. Hasta entonces solo se guarda el sitio. */
export function Drawing({ rested, ...props }: DrawingProps & { rested: boolean }) {
  const Draw = DRAWN[props.hit.kind];
  if (Draw === undefined) return rested ? props.none : null;
  return rested ? <Draw {...props} /> : <Slot low={Draw === Goal || Draw === San} />;
}

/** `undefined`, todavía no se sabe: el hueco. `null`, no hay nada: lo que se dijo que fuera en su lugar. */
function Slot({ children, none = null, low = false }: { children?: ReactNode; none?: ReactNode; low?: boolean }) {
  return children === null ? none : <div className={cx('search__draw', low && 'search__draw--low')}>{children}</div>;
}

// ── Cuánto fue cada vez ───────────────────────────────────────────────────────

const BEFORE = { limit: 24, sort: { by: 'date', dir: 'desc' } } as const;
const AFTER = { limit: 12, sort: { by: 'date', dir: 'asc' } } as const;

const kindOf = (hit: FoundHit): TxKind => (hit.amount?.tone === 'in' ? 'income' : hit.amount?.tone === 'out' ? 'expense' : 'transfer');

function Movement({ hit, wsId, none, currency }: DrawingProps) {
  const like = { kinds: [kindOf(hit)], text: hit.title };
  const day = hit.when ?? undefined;
  const before = useCuadraQuery({ ...queryDefs.transactions(wsId, { ...like, period: day === undefined ? { preset: 'all' } : { to: day } }, BEFORE), enabled: day !== undefined }).data;
  const after = useCuadraQuery({ ...queryDefs.transactions(wsId, { ...like, period: day === undefined ? { preset: 'all' } : { from: day } }, AFTER), enabled: day !== undefined }).data;
  if (day !== undefined && (before === undefined || after === undefined)) return <Slot />;
  const times = timesLike([...(before?.items ?? []), ...(after?.items ?? [])], hit.title, hit.id);
  return <Times {...{ hit, times, currency, none }} marked={hit.id} />;
}

/** Lo que registró; si aún no registró nada, lo que se anotó a mano con su nombre. */
function Fixed({ hit, wsId, none, currency }: DrawingProps) {
  const posted = useCuadraQuery(queryDefs.transactions(wsId, { scheduleId: hit.id, period: { preset: 'all' } }, BEFORE)).data;
  const own = posted === undefined ? undefined : around(posted.items, null);
  const named = useCuadraQuery({ ...queryDefs.transactions(wsId, { kinds: [kindOf(hit)], text: hit.title, period: { preset: 'all' } }, BEFORE), enabled: own === null }).data;
  if (own === undefined || (own === null && named === undefined)) return <Slot />;
  return <Times {...{ hit, currency, none }} times={own ?? timesLike(named!.items, hit.title, null)} />;
}

function Times({ hit, times, marked, tone, currency, none }: { hit: FoundHit; times: readonly Time[] | null; marked?: Id; tone?: 'in' | 'out'; currency: Currency; none: ReactNode }) {
  const t = useT();
  const today = useToday();
  if (times === null) return <Slot none={none}>{null}</Slot>;
  const labels = columnLabels(times.map((x) => x.date));
  return (
    <Slot>
      <Columns
        title={t('common.search.draw.times', { name: hit.title })}
        data={times.map((x, i) => ({ id: x.id, label: labels[i]!, name: formatShortDate(x.date, today), minor: x.amountMinor }))}
        currency={currency}
        marked={marked ?? times.at(-1)!.id}
        said={marked !== undefined}
        tone={tone ?? hit.amount?.tone ?? 'neutral'}
      />
    </Slot>
  );
}

function Category({ hit, wsId, currency, none }: DrawingProps) {
  const t = useT();
  const data = useCuadraQuery({
    ...queryDefs.summary(wsId, { filter: { period: { preset: 'last_12_months' }, fields: [{ fieldId: hit.field ?? '', op: 'any_of', optionIds: [hit.id] }] }, groupBy: { by: 'period', unit: 'month' } }),
    enabled: hit.field !== null,
  }).data;
  if (hit.field !== null && data === undefined) return <Slot />;
  const by = data === undefined ? null : monthsOf(data.groups, data.totals);
  if (by === null) return <Slot none={none}>{null}</Slot>;
  return (
    <Slot>
      <Columns
        title={t('common.search.draw.months', { name: hit.title })}
        data={by.months.map((m) => ({ id: m.key, label: shortMonth(m.key), name: shortMonth(m.key), minor: m.minor }))}
        currency={currency}
        marked={by.months.at(-1)!.key}
        tone={by.tone}
      />
    </Slot>
  );
}

// ── Cómo ha ido un saldo ──────────────────────────────────────────────────────

const DAYS = 90;

function Account({ hit, wsId, currency, none }: DrawingProps) {
  const today = useToday();
  const data = useCuadraQuery(queryDefs.balanceSeries(wsId, { accountIds: [hit.id], period: { from: addDays(today, 1 - DAYS), to: today }, unit: 'day' })).data;
  return data === undefined ? <Slot /> : <Balance {...{ hit, currency, none }} path={daysOf(data)} />;
}

function Debt({ hit, wsId, currency, none }: DrawingProps) {
  const today = useToday();
  const debt = useCuadraQuery(queryDefs.debt(wsId, hit.id)).data;
  if (debt === undefined) return <Slot />;
  return <Balance {...{ hit, currency, none }} step path={pathOf(debt.entries.filter((e) => !e.voided).map((e) => ({ date: e.date, minor: e.balanceAfterMinor })), today)} />;
}

/** Lo que queda entre los dos, si hay cuenta abierta; si no, las últimas veces que se movió algo. */
function Person(props: DrawingProps) {
  const { hit, wsId, currency, none } = props;
  const today = useToday();
  const statement = useCuadraQuery({ ...queryDefs.contactStatement(wsId, hit.id, { from: null, ...(hit.side === null ? {} : { side: hit.side }) }), enabled: hit.side !== null }).data;
  if (hit.side === null) return <Visits {...props} />;
  if (statement === undefined) return <Slot />;
  const path = pathOf(statement.lines.map((l) => ({ date: l.date, minor: l.balanceMinor })), today);
  return path === null ? <Visits {...props} /> : <Balance {...{ hit, currency, none, path }} step />;
}

function Visits({ hit, wsId, currency, none }: DrawingProps) {
  const latest = useCuadraQuery(queryDefs.contact(wsId, hit.id)).data?.movements.latest;
  if (latest === undefined) return <Slot />;
  return <Times {...{ hit, currency, none }} times={around(latest, null)} tone={latest.some((m) => m.direction === 'out') ? 'out' : 'in'} />;
}

function Balance({ hit, path, step = false, currency, none }: { hit: FoundHit; path: Path | null; step?: boolean; currency: Currency; none: ReactNode }) {
  const t = useT();
  const today = useToday();
  const amount = useAmountString();
  if (path === null) return <Slot none={none}>{null}</Slot>;
  const day = (date: IsoDate) => (date === today ? t('common.search.draw.today') : formatShortDate(date, today));
  const money = (minor: number) => amount(minor, { locale: getLocale(), currency });
  const said = (date: IsoDate) => (date === today ? day(date) : t('common.search.draw.on', { date: day(date) }));
  return (
    <Slot>
      <Trend
        title={t('common.search.draw.balance', { name: hit.title, first: money(path.points[0]!.minor), last: money(path.points.at(-1)!.minor), start: said(path.from), end: said(path.to) })}
        points={path.points.map((p) => ({ at: p.at, minor: p.minor, label: day(p.date) }))}
        currency={currency}
        step={step}
        start={day(path.from)}
        end={day(path.to)}
      />
    </Slot>
  );
}

// ── Cuánto va ─────────────────────────────────────────────────────────────────

function Goal({ hit, wsId, currency, none }: DrawingProps) {
  const goal = useCuadraQuery(queryDefs.goal(wsId, hit.id)).data;
  if (goal === undefined) return <Slot low />;
  if (goal.percent === null || goal.targetMinor === null) return <Slot none={none}>{null}</Slot>;
  const share = goal.percent / 100;
  const said = new Intl.NumberFormat(getLocale(), { style: 'percent' }).format(share);
  return (
    <Slot low>
      <Meter value={share} label={said} />
      <span className="search__ends">
        <span aria-hidden="true">{said}</span>
        <AmountText minor={goal.targetMinor} currency={currency} size="row" neutral />
      </span>
    </Slot>
  );
}

/** Una por ronda: las que pasaron, llenas; la mía, más alta y con su fecha. */
function San({ hit, wsId, none }: DrawingProps) {
  const t = useT();
  const today = useToday();
  const san = useCuadraQuery(queryDefs.san(wsId, hit.id)).data;
  if (san === undefined) return <Slot low />;
  if (san.turns.length < 2) return <Slot none={none}>{null}</Slot>;
  const next = san.state?.nextMine ?? null;
  return (
    <Slot low>
      <span className="search__rounds" role="img" aria-label={t('sans.roundOf', { n: san.state?.round ?? san.turns.filter((r) => r.date <= today).length, total: san.terms.numbers })}>
        {san.turns.map((r) => (
          <span key={r.number} className={cx(r.date < today && 'is-past', r.mine && 'is-mine')} />
        ))}
      </span>
      {next === null ? null : (
        <span className="search__ends" aria-hidden="true" style={{ '--p': (next.number - 0.5) / san.terms.numbers } as CSSProperties}>
          <span className="search__turn">{formatShortDate(next.date, today)}</span>
        </span>
      )}
    </Slot>
  );
}
