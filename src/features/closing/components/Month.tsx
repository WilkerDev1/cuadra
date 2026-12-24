// El mes que toca (o el que va corriendo): lo que quedaría sellado y de dónde sale, lo que falta, y cerrar.
import { useState } from 'react';
import type { IsoDate, MonthClose, PeriodClosing, TxFilter } from '../../../core';
import { obligationName, type Landing } from '../../../app/data/attention';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useDestinations } from '../../../app/registry/hooks';
import { hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { monthClosed, playMoment } from '../../../app/moments';
import { useToday } from '../../../app/state/day';
import { hasKey, useT } from '../../../i18n';
import { formatDate, formatDayMonth, formatMonthOf, getLocale } from '../../../i18n/format';
import { AmountText, Button, DateField, Dialog, HeroAmount, LeafRows, tap } from '../../../ui';
import { pendingCount, pendingLines, pendingSignals, stepNames } from '../logic';
import { dayAfter, dayBefore, monthSpan, useClosingName } from '../names';
import { Pending } from './Pending';

/** A qué pantalla lleva cada cosa pendiente. */
function useLanding(ws: string): Landing {
  const destinations = useDestinations();
  return (id) => {
    const d = destinations.find((x) => x.id === id);
    return d === undefined ? undefined : resolveTo('workspace', d.landing.to, ws);
  };
}

/** Lo que quedó sin hacer, para la nota del cierre: quien lo lea después sabe con qué se cerró. */
function useNote(steps: MonthClose['steps']): string {
  const t = useT();
  const list = new Intl.ListFormat(getLocale(), { type: 'conjunction' });
  const said = steps
    .filter((s) => !s.done)
    .map((s) => {
      if (s.key === 'taxes') return t('closing.pending.taxes', { names: list.format(s.items.map((i) => obligationName(i))) });
      const names = stepNames(s);
      if (names.length > 0) return names.length <= 3 ? t(`closing.named.${s.key}`, { n: s.count, names: list.format(names) }) : t(`closing.pending.${s.key}`, { n: s.count });
      return hasKey(`closing.noted.${s.key}`) ? t(`closing.noted.${s.key}`, { n: s.count }) : t(`closing.pending.${s.key}`, { n: s.count });
    });
  return said.length === 0 ? '' : t('closing.note', { list: said.join('; ') });
}

export interface MonthProps {
  review: MonthClose;
  /** Se puede cerrar. Si no, es el mes que va corriendo. */
  due: boolean;
  bounds: { min: IsoDate | null; max: IsoDate };
  onDate: (d: IsoDate) => void;
  onClosed: (c: PeriodClosing) => void;
}

export function Month({ review, due, bounds, onDate, onClosed }: MonthProps) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const today = useToday();
  const currency = useCurrency();
  const nameOf = useClosingName();
  const landingOf = useLanding(ws);
  const [asking, setAsking] = useState(false);
  const { throughDate, fromDate, preview } = review;
  const lines = pendingLines(review, ws, landingOf, today, currency.minorDigits);
  const signals = pendingSignals(review);
  const count = pendingCount(lines, signals.length);
  const note = useNote(review.steps);
  const close = useCuadraMutation((c, _: undefined) => c.closings.close(ws, { throughDate, note }));
  const held = new Set(useCuadraQuery(queryDefs.accounts(ws, { includeArchived: true })).data?.filter((a) => a.heldFor !== undefined).map((a) => a.id));
  const name = nameOf(throughDate);
  const month = throughDate.slice(0, 7);
  // El mes que corre se llama por su nombre aunque no haya acabado.
  const title = due ? name : formatMonthOf(month, today);

  const accounts = preview.accounts.filter((a) => !held.has(a.accountId) && a.balanceMinor !== 0);
  const period = { ...(fromDate === null ? {} : { from: fromDate }), to: throughDate };
  const open = (filter: TxFilter) => movementsHref(ws, filter);
  const flow: { id: string; minor: number; to: string | null; kind?: 'income' | 'expense' }[] = [
    ...(fromDate === null ? [] : [{ id: 'had', minor: preview.run.beforeMinor, to: open({ period: { to: dayBefore(fromDate) } }) }]),
    { id: 'in', minor: preview.totals.inMinor, to: open({ kinds: ['income'], period }), kind: 'income' as const },
    { id: 'out', minor: preview.totals.outMinor, to: open({ kinds: ['expense'], period }), kind: 'expense' as const },
    ...(preview.run.otherMinor === 0 ? [] : [{ id: 'other', minor: preview.run.otherMinor, to: open({ kinds: ['opening', 'transfer'], period }) }]),
  ];

  const next = dayAfter(monthSpan(month).to);

  return (
    <section className="cls-month" aria-labelledby="cls-month" data-ready={count === 0 || undefined}>
      <header className="cls-head">
        <h2 id="cls-month" className="cls-name">
          {title}
        </h2>
        {due ? (
          <DateField size="chip" aria-label={t('closing.date')} value={throughDate} onChange={onDate} today={today} min={bounds.min ?? undefined} max={bounds.max} />
        ) : (
          <p className="cls-from">{t('closing.month.from', { date: formatDate(next) })}</p>
        )}
        {/* Con meses atrasados, este cierre se los lleva. */}
        {due && fromDate !== null && fromDate < monthSpan(month).from ? <p className="cls-from">{t('closing.from', { date: formatDayMonth(fromDate) })}</p> : null}
      </header>

      <Pending lines={lines} signals={signals} count={count} steps={review.steps} />

      <div className="cls-figure">
        <HeroAmount tone="plain" label={due ? t('closing.balanceAt', { date: formatDayMonth(throughDate) }) : t('closing.balanceToday')} minor={preview.run.balanceMinor} currency={currency}>
          <dl className="cls-flow">
            {flow.map((f) => {
              const amount = <AmountText minor={f.minor} size="m" currency={currency} {...(f.kind === undefined ? { neutral: true } : { kind: f.kind })} />;
              return (
                <div key={f.id} className="cls-flow__part">
                  <dt>{t(`closing.flow.${f.id === 'other' && fromDate === null ? 'start' : f.id}`)}</dt>
                  <dd>
                    {f.to === null ? (
                      amount
                    ) : (
                      <a className="ui-state" href={hrefOf(f.to)} onClick={tap(() => go(f.to!))}>
                        {amount}
                      </a>
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        </HeroAmount>
      </div>

      {due ? (
        <div className="cls-actions">
          <Button className="cls-close" variant="filled" size="lg" onClick={() => setAsking(true)}>
            {count === 0 ? t('closing.close', { name }) : t('closing.closeWith', { n: count })}
          </Button>
        </div>
      ) : null}

      {accounts.length === 0 ? null : (
        <section className="cls-accounts" aria-labelledby="cls-accounts">
          <h3 id="cls-accounts" className="cls-h">
            {t(due ? 'closing.sealed' : 'closing.accounts')}
          </h3>
          <LeafRows
            rows={accounts.map((a) => {
              const to = open({ accountIds: [a.accountId], period: { to: throughDate } });
              return { id: a.accountId, title: a.name, amount: <AmountText minor={a.balanceMinor} currency={currency} size="table" neutral />, href: hrefOf(to), onOpen: () => go(to) };
            })}
          />
        </section>
      )}

      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={t('closing.confirm', { name })}
        description={t('closing.confirmBody', { date: formatDate(throughDate) })}
        confirmLabel={t('closing.confirmAction')}
        confirmLoading={close.isPending}
        onConfirm={() =>
          close.mutate(undefined, {
            onSuccess: (r) => {
              setAsking(false);
              onClosed(r.value);
              playMoment(monthClosed(r.value.id, name, r.value.run.squares));
            },
            onError: () => setAsking(false),
          })
        }
      />
    </section>
  );
}
