// Por venir → Proyección: hasta dónde baja el saldo y cuándo. Se puede mover un fijo y ver qué pasa antes de guardarlo.
import { useState, type FormEvent } from 'react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useToday } from '../../../app/state/day';
import type { ForecastView, IsoDate, Minor, SchedulePatch, ScheduleView, TryingChange } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, ButtonGroup, Combobox, ctrlEnterSaves, Field, FieldGroup, focusFirstInvalid, HeroAmount, List, PageHeader, Skeleton } from '../../../ui';
import { AgendaRow } from '../components/AgendaRow';
import { Balance, useLowWords } from '../components/Balance';
import { StartFixed } from '../components/Ideas';
import { RuleEditor } from '../components/RuleEditor';
import { useWords } from '../components/words';
import { undoPatch } from '../logic/form';
import { draftOf, ruleErrors, rulePatch, type RuleDraft } from '../logic/rule';
import '../upcoming.css';

type Days = 30 | 60 | 90;
const SPANS: readonly Days[] = [30, 60, 90];

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const lowWords = useLowWords();
  const [days, setDays] = useState<Days>(30);
  const [day, setDay] = useState<IsoDate | null>(null);
  const [trying, setTrying] = useState<TryingChange | null>(null);
  const now = useCuadraQuery({ ...queryDefs.forecast(ws, { days }), keepPrevious: true });
  const then = useCuadraQuery({ ...queryDefs.forecast(ws, { days, ...(trying === null ? {} : { trying }) }), enabled: trying !== null, keepPrevious: true });

  // Sin fijos ni nada por cobrar o pagar en todo el tramo, el saldo es una raya: ni días que elegir ni gráfica que mirar.
  const fixed = useCuadraQuery(queryDefs.schedules(ws));
  const maybe = now.data?.items.length === 0 && fixed.data?.every((s) => s.status === 'ended' || s.status === 'finished') === true;
  const far = useCuadraQuery({ ...queryDefs.forecast(ws, { days: 90 }), enabled: maybe });
  const nothing = maybe && far.data?.items.length === 0;

  const spans = (
    <ButtonGroup
      label={t('upcoming.span')}
      value={String(days)}
      onChange={(d) => {
        setDays(Number(d) as Days);
        setDay(null);
      }}
      options={SPANS.map((d, i) => ({ value: String(d), label: i === SPANS.length - 1 ? t('upcoming.span.days', { n: d }) : <><span aria-hidden="true">{d}</span><span className="visually-hidden">{t('upcoming.span.days', { n: d })}</span></> }))}
    />
  );
  const header = <PageHeader title={t('upcoming.projection')} {...(nothing ? {} : { tools: spans })} />;
  if (now.isError) return <div className="up">{header}<Banner tone="error" action={<Button onClick={() => void now.refetch()}>{t('upcoming.retry')}</Button>}>{t('upcoming.error')}</Banner></div>;
  if (now.data === undefined || fixed.isPending || (maybe && far.isPending)) return <div className="up">{header}<Skeleton rows={7} /></div>;

  const view = trying !== null && then.data !== undefined ? then.data : now.data;
  const low = lowWords(view);
  const hero = (
    <HeroAmount
      label={low.label}
      minor={view.lowest.balanceMinor}
      currency={currency}
      // Si acaba en lo más bajo, la cifra ya está escrita.
      {...(low.warn !== null ? { meta: low.warn } : view.endMinor === view.lowest.balanceMinor ? {} : { meta: t('upcoming.endsWith', { date: words.short(view.to), amount: words.money(view.endMinor) }) })}
    />
  );
  if (nothing) return <div className="up">{header}{hero}<StartFixed /></div>;
  return (
    <div className="up">
      {header}
      {hero}
      <Balance view={view} before={trying === null ? undefined : now.data} selected={day} onSelect={setDay} />
      <div className="up-two">
        <Day view={view} day={day ?? view.lowest.date} />
        <Try before={now.data} after={trying === null ? null : (then.data ?? null)} trying={trying} onTry={setTrying} />
      </div>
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
      <h2 id="up-day" className="t-title-lg">{words.long(day)}</h2>
      {items.length === 0 ? <p className="t-body-sm">{t('upcoming.dayNothing')}</p> : (
        <List label={words.long(day)}>{items.map((i) => <AgendaRow key={i.key} item={i} dated={false} />)}</List>
      )}
    </section>
  );
}

/** Probar un cambio: otro día u otro monto, y la gráfica dice cómo queda. Hasta «Guardar» no cambia nada. */
function Try({ before, after, trying, onTry }: { before: ForecastView; after: ForecastView | null; trying: TryingChange | null; onTry: (c: TryingChange | null) => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useWords();
  const list = (useCuadraQuery(queryDefs.schedules(ws)).data ?? []).filter((s) => s.status === 'active');
  const [id, setId] = useState<string | null>(null);
  const s = list.find((x) => x.id === id);
  if (list.length === 0) return null;
  return (
    <section className="up-part" aria-labelledby="up-try">
      <h2 id="up-try" className="t-title-lg">{t('upcoming.try')}</h2>
      <FieldGroup>
        <Field label={t('upcoming.try.which')}>
          <Combobox
            value={id}
            onChange={(next) => {
              setId(next);
              onTry(null);
            }}
            options={list.map((x) => ({ value: x.id, label: x.description, detail: words.rule(x.rule) }))}
          />
        </Field>
      </FieldGroup>
      {s === undefined ? null : (
        <Change
          key={`${s.id}:${s.updatedAt}`}
          s={s}
          trying={trying}
          onTry={onTry}
          says={after === null ? null : t(after.lowest.balanceMinor === before.lowest.balanceMinor ? 'upcoming.try.same' : 'upcoming.try.result', { from: words.money(before.lowest.balanceMinor), to: words.money(after.lowest.balanceMinor), date: words.short(after.lowest.date) })}
          onDone={() => {
            onTry(null);
            setId(null);
          }}
        />
      )}
    </section>
  );
}

function Change({ s, trying, onTry, says, onDone }: { s: ScheduleView; trying: TryingChange | null; onTry: (c: TryingChange | null) => void; says: string | null; onDone: () => void }) {
  const t = useT();
  const today = useToday();
  const initial = draftOf(s.rule, s.next?.dueDate ?? s.rule.startDate);
  const [rule, setRule] = useState<RuleDraft>(initial);
  const [minor, setMinor] = useState<Minor | null>(s.amountMinor || null);
  const [bad, setBad] = useState(false);
  const save = useCuadraMutation(
    async (c, patch: SchedulePatch) => {
      const m = await c.schedules.update(s.id, patch);
      return { ...m, value: { name: m.value.description, back: undoPatch(s, patch) } };
    },
    { successToast: (r) => ({ key: 'upcoming.toast.saved', params: { name: r.name } }), undo: (c, r) => c.schedules.update(s.id, r.back) },
  );
  const look = (nextRule: RuleDraft, nextMinor: Minor | null) => {
    setRule(nextRule);
    setMinor(nextMinor);
    if (nextMinor === null || nextMinor <= 0 || ruleErrors(nextRule, today).length > 0) return;
    setBad(false);
    const change = rulePatch(s.rule, initial, nextRule);
    const changed = Object.keys(change).length > 0;
    onTry(!changed && nextMinor === s.amountMinor ? null : { scheduleId: s.id, ...(changed ? { rule: change } : {}), ...(nextMinor === s.amountMinor ? {} : { amountMinor: nextMinor }) });
  };
  // La gráfica se queda con lo último que se entendió; guardar, solo con lo que está a la vista.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (trying === null) return;
    const missing = minor === null || minor <= 0;
    setBad(missing);
    if (missing || ruleErrors(rule, today).length > 0) return focusFirstInvalid(e.currentTarget);
    const { scheduleId: _, ...patch } = trying;
    save.mutate(patch, { onSuccess: onDone });
  };
  return (
    <form className="up-form" onSubmit={submit} onKeyDown={ctrlEnterSaves} noValidate>
      <FieldGroup>
        <Field lead label={t('upcoming.form.amount')} {...(bad ? { error: t('upcoming.form.bad.amount') } : {})}>
          <MoneyInput value={minor} onChange={(next) => look(rule, next)} />
        </Field>
      </FieldGroup>
      <RuleEditor value={rule} onChange={(r) => look(r, minor)} today={today} errors={new Set(ruleErrors(rule, today))} says={says} />
      {trying === null ? null : (
        <div className="up-due__do">
          <Button type="submit" variant="filled" loading={save.isPending}>
            {t('upcoming.try.save')}
          </Button>
          <Button variant="secondary" onClick={onDone}>{t('upcoming.try.drop')}</Button>
        </div>
      )}
    </form>
  );
}
