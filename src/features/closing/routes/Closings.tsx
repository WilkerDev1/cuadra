// /e/:wsId/cierres — lo que falta antes de cerrar, cada cosa con su enlace, y los cierres anteriores.
import { CalendarDays, CircleCheck, CircleDashed } from 'lucide-react';
import { useRef, useState } from 'react';
import { formatCode, type CloseStep, type IsoDate, type MonthClose, type PeriodClosing } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { obligationName, type Landing } from '../../../app/data/attention';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAuth, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { formatPeriodParam, PARAM } from '../../../app/data/txFilterUrl';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useDestinations } from '../../../app/registry/hooks';
import { hasScreen } from '../../../app/registry/entities';
import { hrefOf, resolveTo } from '../../../app/registry/links';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { hasKey, useT } from '../../../i18n';
import { formatDate, formatPeriod, getLocale } from '../../../i18n/format';
import { AmountText, Banner, Button, Card, DateField, DEFAULT_CURRENCY, Dialog, DoneMark, Field, IconButton, Input, LeafRows, List, ListItem, PageHeader, Piece, Pieces, Skeleton, TintMark } from '../../../ui';
import { isMonthEnd, stepHref, stepNames } from '../logic';
import '../closing.css';

/** Lo que cambia algún paso: casi cualquier escritura del libro deja historial. */
const TABLES = ['audit_log', 'transactions', 'questions', 'period_closings', 'signal_reviews', 'statements', 'cash_counts', 'schedules', 'filings', 'vouchers', 'voucher_links'] as const;

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const [chosen, setChosen] = useState<IsoDate | null>(null);
  const [closed, setClosed] = useState<PeriodClosing | null>(null);
  const suggestion = useCuadraQuery(queryDefs.closingSuggestion(ws));
  const past = useCuadraQuery({ key: ['closings.list', ws], tables: ['period_closings'], fn: (c) => c.closings.list(ws) });
  const through = chosen ?? suggestion.data?.throughDate ?? null;
  const review = useCuadraQuery({
    key: ['monthClose.review', ws, through],
    tables: [...TABLES],
    fn: (c) => c.monthClose.review(ws, through!),
    enabled: through !== null && closed === null,
    keepPrevious: true,
  });
  const error = suggestion.error ?? past.error ?? review.error;
  if (error !== null) return <Banner tone="error" title={errorMessage(error, t)} />;
  if (suggestion.data === undefined || past.data === undefined || (through !== null && closed === null && review.data === undefined)) return <Skeleton rows={6} />;

  const active = past.data.filter((c) => c.reopenedAt === null);
  return (
    <div className="cls">
      <PageHeader title={t('closing.title')} />
      <div className="cls-body">
        {closed !== null ? (
          <JustClosed closing={closed} />
        ) : through !== null && review.data !== undefined ? (
          <Now
            review={review.data}
            bounds={{ min: suggestion.data.minDate, max: suggestion.data.maxDate }}
            onDate={setChosen}
            onClosed={(c) => {
              setChosen(null);
              setClosed(c);
            }}
          />
        ) : through === null ? (
          <CurrentMonth min={suggestion.data.minDate} max={suggestion.data.maxDate} />
        ) : null}
        {past.data.length === 0 ? null : <Past closings={past.data} latest={active[0]?.id ?? null} onReopened={() => setClosed(null)} />}
      </div>
    </div>
  );
}

/** A qué pantalla lleva cada cosa pendiente. */
function useLanding(ws: string): Landing {
  const destinations = useDestinations();
  return (id) => {
    const d = destinations.find((x) => x.id === id);
    return d === undefined ? undefined : resolveTo('workspace', d.landing.to, ws);
  };
}

/** Sin un mes terminado que cerrar: el que va corriendo y lo que ya le falta. */
function CurrentMonth({ min, max }: { min: IsoDate | null; max: IsoDate }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useWorkspace().data?.currency ?? DEFAULT_CURRENCY;
  const textOf = useStepText();
  const landingOf = useLanding(ws);
  // Cerrado hasta hoy mismo: no queda nada que mirar.
  const open = min === null || min <= max;
  const review = useCuadraQuery({ key: ['monthClose.review', ws, max], tables: [...TABLES], fn: (c) => c.monthClose.review(ws, max), enabled: open });
  if (!open) return null;
  if (review.error !== null) return <Banner tone="error" title={errorMessage(review.error, t)} />;
  if (review.data === undefined) return <Skeleton rows={4} />;

  const pending = review.data.steps.filter((s) => !s.done);
  const banks = pending.find((s) => s.key === 'banks');
  const reconcile = banks === undefined ? null : stepHref(banks, ws, landingOf, hasScreen);
  const [year = 0, month = 1] = max.split('-').map(Number);
  const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const movements = `${resolveTo('workspace', 'movimientos', ws)}?${PARAM.period}=${formatPeriodParam({ from: `${max.slice(0, 7)}-01`, to: max })}`;
  const name = formatPeriod(max, 'month');
  const { icon, tint } = thingMark('closing');
  return (
    <Pieces label={t('closing.steps')}>
      <Piece
        className="cls-running"
        tint={tint}
        mark={<TintMark tint={tint} icon={icon} size="3.5rem" />}
        name={name}
        href={hrefOf(movements)}
        onOpen={() => go(movements)}
        meta={[t('closing.month.from', { date: formatDate(next) }), ...(pending.length === 0 ? [t('closing.month.clean')] : [])]}
        {...(reconcile === null
          ? {}
          : {
              actions: (
                <Button variant="filled" onClick={() => go(reconcile)}>
                  {t('closing.reconcile')}
                </Button>
              ),
            })}
      >
        <LeafRows
          className="cls-pending"
          label={t('closing.steps')}
          rows={pending.map((s) => {
            // Conciliar ya tiene su botón.
            const to = s === banks ? null : stepHref(s, ws, landingOf, hasScreen);
            return {
              id: s.key,
              title: t(`closing.step.${s.key}`),
              meta: textOf(s),
              ...(s.amountMinor === null ? {} : { amount: <AmountText minor={s.amountMinor} currency={currency} neutral /> }),
              ...(to === null ? {} : { href: hrefOf(to), onOpen: () => go(to) }),
            };
          })}
        />
      </Piece>
    </Pieces>
  );
}

function useClosingName() {
  const t = useT();
  return (throughDate: IsoDate) => (isMonthEnd(throughDate) ? formatPeriod(throughDate, 'month') : t('closing.until', { date: formatDate(throughDate) }));
}

/** Qué falta en un paso, en una frase. */
function useStepText() {
  const t = useT();
  return (s: CloseStep): string => {
    const names = stepNames(s);
    const list = new Intl.ListFormat(getLocale(), { type: 'conjunction' });
    if (s.key === 'taxes') return t('closing.pending.taxes', { names: list.format(s.items.map((i) => obligationName(i))) });
    if (names.length > 0 && names.length <= 3) return t(`closing.named.${s.key}`, { n: s.count, names: list.format(names) });
    return t(`closing.pending.${s.key}`, { n: s.count });
  };
}

/** Lo mismo para la nota del cierre, donde no hay un título delante que diga de qué se habla. */
function useNotedText() {
  const t = useT();
  const textOf = useStepText();
  return (s: CloseStep): string => (hasKey(`closing.noted.${s.key}`) && stepNames(s).length === 0 ? t(`closing.noted.${s.key}`, { n: s.count }) : textOf(s));
}

function Now({ review, bounds, onDate, onClosed }: { review: MonthClose; bounds: { min: IsoDate | null; max: IsoDate }; onDate: (d: IsoDate) => void; onClosed: (c: PeriodClosing) => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const today = useToday();
  const currency = useWorkspace().data?.currency ?? DEFAULT_CURRENCY;
  const nameOf = useClosingName();
  const textOf = useStepText();
  const notedOf = useNotedText();
  const landingOf = useLanding(ws);
  const [asking, setAsking] = useState(false);
  const [dates, setDates] = useState(false);
  const name = nameOf(review.throughDate);
  const pending = review.steps.filter((s) => !s.done);
  // Lo que quedaba por hacer se escribe en el cierre: quien lo lea después sabe con qué se cerró.
  const note = pending.length === 0 ? '' : t('closing.note', { list: pending.map(notedOf).join('; ') });
  const close = useCuadraMutation((c, _: undefined) => c.closings.close(ws, { throughDate: review.throughDate, note }));
  return (
    <section className="cls-now" aria-labelledby="cls-month">
      <div className="cls-head">
        <h2 id="cls-month" className="cls-month">
          {name}
        </h2>
        {dates ? null : <IconButton icon={CalendarDays} label={t('closing.otherDate')} onClick={() => setDates(true)} />}
      </div>
      <List label={t('closing.steps')}>
        {review.steps.map((s) => {
          const to = stepHref(s, ws, landingOf, hasScreen);
          return (
            <ListItem
              key={s.key}
              lead={
                <span className={s.done ? 'cls-mark cls-mark--done' : 'cls-mark cls-mark--todo'}>
                  {s.done ? <CircleCheck aria-hidden="true" /> : <CircleDashed aria-hidden="true" />}
                  {s.done ? <span className="visually-hidden">{t('closing.ok')}</span> : null}
                </span>
              }
              title={t(`closing.step.${s.key}`)}
              {...(s.done ? {} : { meta: textOf(s) })}
              muted={s.done}
              {...(s.done || s.amountMinor === null ? {} : { trailing: <AmountText minor={s.amountMinor} currency={currency} neutral /> })}
              {...(to === null ? {} : { chevron: true, href: hrefOf(to), onOpen: () => go(to) })}
            />
          );
        })}
      </List>
      {dates ? (
        <Field label={t('closing.date')}>
          <DateField value={review.throughDate} onChange={onDate} today={today} quick={false} min={bounds.min ?? undefined} max={bounds.max} />
        </Field>
      ) : null}
      <div className="cls-actions">
        <Button variant="filled" size="lg" onClick={() => setAsking(true)}>
          {pending.length === 0 ? t('closing.close', { name }) : t('closing.closeWith', { n: pending.length })}
        </Button>
      </div>
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={t('closing.confirm', { name })}
        description={t('closing.confirmBody', { date: formatDate(review.throughDate) })}
        confirmLabel={t('closing.confirmAction')}
        confirmLoading={close.isPending}
        onConfirm={() =>
          close.mutate(undefined, {
            onSuccess: (r) => {
              setAsking(false);
              onClosed(r.value);
            },
            onError: () => setAsking(false),
          })
        }
      />
    </section>
  );
}

function JustClosed({ closing }: { closing: PeriodClosing }) {
  const t = useT();
  const nameOf = useClosingName();
  return (
    <Card as="section" variant="forest" className="cls-done" role="status">
      <DoneMark size="3.5rem" />
      <h2 className="cls-month">{t('closing.done', { name: nameOf(closing.throughDate) })}</h2>
      {closing.code === null ? null : <p className="cls-done__code">{formatCode(closing.code)}</p>}
    </Card>
  );
}

function Past({ closings, latest, onReopened }: { closings: readonly PeriodClosing[]; latest: string | null; onReopened: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const auth = useAuth();
  const nameOf = useClosingName();
  const [target, setTarget] = useState<PeriodClosing | null>(null);
  const [errors, setErrors] = useState<{ reason?: string; password?: string }>({});
  const reason = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const reopen = useCuadraMutation((c, x: { id: string; reason: string }) => c.closings.reopen(x.id, x.reason), { successToast: 'closing.reopened' });

  const submit = async () => {
    if (target === null) return;
    const why = reason.current?.value.trim() ?? '';
    if (why === '') {
      setErrors({ reason: t('errors.reason_required') });
      return reason.current?.focus();
    }
    if (auth.enabled) {
      try {
        await cuadra.auth.confirmPassword(password.current?.value ?? '');
      } catch (error) {
        setErrors({ password: errorMessage(error, t) });
        return password.current?.focus();
      }
    }
    reopen.mutate({ id: target.id, reason: why }, {
      onSuccess: () => {
        setTarget(null);
        onReopened();
      },
    });
  };
  return (
    <section className="cls-past" aria-labelledby="cls-past">
      <h2 id="cls-past" className="cls-h2">
        {t('closing.past')}
      </h2>
      <List>
        {closings.map((c) => (
          <ListItem
            key={c.id}
            title={<span className="cls-name">{nameOf(c.throughDate)}</span>}
            name={nameOf(c.throughDate)}
            meta={
              c.reopenedAt !== null ? (
                t('closing.reopenedMeta', { reason: c.reopenReason ?? '' })
              ) : (
                <span className="cls-meta">
                  <span>{t('closing.closedAt', { date: formatDate(c.closedAt.slice(0, 10)) })}</span>
                  {c.code === null ? null : <span className="cls-meta__code">{formatCode(c.code)}</span>}
                  {c.note === '' ? null : <span>{c.note}</span>}
                </span>
              )
            }
            muted={c.reopenedAt !== null}
            {...(c.id === latest
              ? {
                  control: (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('closing.reopenName', { name: nameOf(c.throughDate) })}
                      onClick={() => {
                        setErrors({});
                        setTarget(c);
                      }}
                    >
                      {t('closing.reopen')}
                    </Button>
                  ),
                }
              : {})}
          />
        ))}
      </List>
      {target === null ? null : (
        <Dialog
          open
          onClose={() => setTarget(null)}
          title={t('closing.reopenName', { name: nameOf(target.throughDate) })}
          confirmLabel={t('closing.reopen')}
          confirmLoading={reopen.isPending}
          onConfirm={() => void submit()}
        >
          <div className="cls-form">
            <Field label={t('closing.reason')} error={errors.reason}>
              <Input ref={reason} name="reason" maxLength={200} autoComplete="off" autoFocus />
            </Field>
            {auth.enabled ? (
              <Field label={t('closing.password')} error={errors.password}>
                <Input ref={password} type="password" name="password" autoComplete="current-password" />
              </Field>
            ) : null}
          </div>
        </Dialog>
      )}
    </section>
  );
}
