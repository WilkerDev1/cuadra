// Por venir → Proyección: el camino del saldo, con su punto más bajo dentro de la propia cabecera, y qué pasaría si se mueve
// un fijo. Se prueba sin guardar.
import { useContext, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ChartLine } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { InspectorContext, RestPanel } from '../../../app/registry/inspector';
import { useToday } from '../../../app/state/day';
import type { ForecastView, IsoDate, TryingChange } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, ButtonGroup, HeroAmount, List, PageHeader, Skeleton } from '../../../ui';
import { AgendaRow } from '../components/AgendaRow';
import { Balance, useLowWords } from '../components/Balance';
import { StartFixed } from '../components/Ideas';
import { useItemMark } from '../components/ItemMark';
import { PathExport, PathTable } from '../components/PathTable';
import { TableToggle, useTableView } from '../components/TableView';
import { WhatIf } from '../components/WhatIf';
import { useWords } from '../components/words';
import { pathMarks, tryResult } from '../logic/path';
import '../upcoming.css';

type Days = 30 | 60 | 90;
const SPANS: readonly Days[] = [30, 60, 90];
/** El fijo que se prueba, en la dirección: así llega la Agenda con el suyo ya elegido. */
const TRY = 'probar';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const words = useWords();
  const currency = useCurrency();
  const mark = useItemMark();
  const lowWords = useLowWords();
  const beside = useContext(InspectorContext).mode === 'inspector';
  const [params, setParams] = useSearchParams();
  const id = params.get(TRY);
  const table = useTableView();
  const [days, setDays] = useState<Days>(30);
  const [day, setDay] = useState<IsoDate | null>(null);
  const [trying, setTrying] = useState<TryingChange | null>(null);
  const now = useCuadraQuery({ ...queryDefs.forecast(ws, { days }), keepPrevious: true });
  const then = useCuadraQuery({ ...queryDefs.forecast(ws, { days, ...(trying === null ? {} : { trying }) }), enabled: trying !== null, keepPrevious: true });

  // Sin fijos ni nada por cobrar o pagar en todo el tramo, el saldo es una raya: ni días que elegir ni camino que mirar.
  const fixed = useCuadraQuery(queryDefs.schedules(ws));
  const maybe = now.data?.items.length === 0 && fixed.data?.every((s) => s.status === 'ended' || s.status === 'finished') === true;
  const far = useCuadraQuery({ ...queryDefs.forecast(ws, { days: 90 }), enabled: maybe });
  const nothing = maybe && far.data?.items.length === 0;

  const view = trying !== null && then.data !== undefined ? then.data : now.data;
  const marks = useMemo(() => (view === undefined ? [] : pathMarks(view.items, today).map((m) => ({ date: m.date, weight: m.weight, mark: mark(m.item) }))), [view, today, mark]);

  const header = <PageHeader title={t('upcoming.projection')} />;
  if (now.isError) return <div className="up">{header}<Banner tone="error" action={<Button onClick={() => void now.refetch()}>{t('upcoming.retry')}</Button>}>{t('upcoming.error')}</Banner></div>;
  if (view === undefined || now.data === undefined || fixed.data === undefined || (maybe && far.isPending)) return <div className="up">{header}<Skeleton rows={7} /></div>;

  const low = lowWords(view);
  const before = trying === null ? undefined : now.data;
  // Lo que pasa al probar se dice una vez, donde se está mirando: en la losa si está al lado de los campos; si no, junto a ellos.
  const result = before === undefined || then.data === undefined ? undefined : tryResult(before, then.data);
  const says =
    result === undefined ? null
    : result === null ? t('upcoming.try.same', { date: words.short(view.to) })
    : beside && result.what === 'low' ? t('upcoming.try.was', { amount: words.money(result.from) })
    : t(`upcoming.try.${result.what}`, { from: words.money(result.from), to: words.money(result.to), date: words.short(result.date) });
  // Si acaba en lo más bajo, la cifra ya está escrita.
  const meta = (beside ? says : null) ?? low.warn ?? (view.endMinor === view.lowest.balanceMinor ? undefined : t('upcoming.endsWith', { date: words.short(view.to), amount: words.money(view.endMinor) }));
  if (nothing) return <div className="up">{header}<HeroAmount label={low.label} minor={view.lowest.balanceMinor} currency={currency} {...(meta === undefined ? {} : { meta })} /><StartFixed /></div>;

  const pick = (next: string | null) => {
    setTrying(null);
    setParams((p) => {
      const out = new URLSearchParams(p);
      if (next === null) out.delete(TRY);
      else out.set(TRY, next);
      return out;
    }, { replace: true });
  };
  const whatIf = fixed.data.some((s) => s.status === 'active') ? <WhatIf schedules={fixed.data} items={now.data.items} says={beside ? null : says} id={id} onPick={pick} trying={trying} onTry={setTrying} /> : null;
  const one = <Day view={view} day={day ?? view.lowest.date} />;
  const top = <PageHeader title={t('upcoming.projection')} actions={<>{table ? <PathExport view={view} before={before} /> : null}<TableToggle icon={ChartLine} label={t('upcoming.table.path')} /></>} />;
  if (table) return <div className="up">{top}<PathTable view={view} before={before} /></div>;
  return (
    <div className="up">
      {top}
      <HeroAmount className="up-path" label={low.label} minor={view.lowest.balanceMinor} currency={currency} {...(meta === undefined ? {} : { meta: <span role="status">{meta}</span> })}>
        <ButtonGroup
          label={t('upcoming.span')}
          value={String(days)}
          onChange={(d) => {
            setDays(Number(d) as Days);
            setDay(null);
          }}
          options={SPANS.map((d, i) => ({ value: String(d), label: i === SPANS.length - 1 ? t('upcoming.span.days', { n: d }) : <><span aria-hidden="true">{d}</span><span className="visually-hidden">{t('upcoming.span.days', { n: d })}</span></> }))}
        />
        <Balance view={view} before={before} selected={day} onSelect={setDay} marks={marks} height={beside ? 280 : 208} />
      </HeroAmount>
      {/* Al tocar un día, lo suyo va justo debajo del dedo; si no, primero lo que se puede cambiar. */}
      {day === null ? null : one}
      {whatIf === null ? null : beside ? <RestPanel title={t('upcoming.try')}>{whatIf}</RestPanel> : (
        <section className="up-part" aria-labelledby="up-try">
          <h2 id="up-try" className="t-title-lg">{t('upcoming.try')}</h2>
          {whatIf}
        </section>
      )}
      {day === null ? one : null}
    </div>
  );
}

/** Lo que pasa el día elegido; sin elegir, el más bajo: es el que se quiere entender. */
function Day({ view, day }: { view: ForecastView; day: IsoDate }) {
  const t = useT();
  const words = useWords();
  const today = useToday();
  // Lo atrasado se cuenta hoy, y ahí se enseña.
  const items = view.items.filter((i) => (i.date < today ? today : i.date) === day);
  return (
    <section className="up-part" aria-labelledby="up-day" aria-live="polite">
      <h2 id="up-day" className="t-title-lg up-cap1">{words.long(day)}</h2>
      {items.length === 0 ? <p className="t-body-sm">{t('upcoming.dayNothing')}</p> : (
        <List label={words.long(day)}>{items.map((i) => <AgendaRow key={i.key} item={i} answers={false} />)}</List>
      )}
    </section>
  );
}
