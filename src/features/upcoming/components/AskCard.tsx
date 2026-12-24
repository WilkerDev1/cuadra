// Lo que Fijos descubre, de una en una: una pregunta corta con sus dos respuestas. Contestada, entra la siguiente; la que no se
// quiere contestar ahora se pasa.
import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { useReversible } from '../../../app/data/useReversible';
import { hrefFor } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { ScheduleRule, SubscriptionView } from '../../../core';
import { useT } from '../../../i18n';
import { Button, categoryLook, tintVars, TintMark } from '../../../ui';
import type { Ask } from '../logic/asks';
import { newFixedPath } from '../logic/form';
import { tintOf } from '../logic/subscription';
import { useAcceptIdea } from './answers';
import { useRefuse } from './Ideas';
import { tileLook } from './looks';
import { useWords } from './words';

export function AskCard({ asks, paying = false, onCut }: { asks: readonly Ask[]; /** En Suscripciones: «¿sigues pagando…?». */ paying?: boolean; /** Dos que hacen lo mismo: probar a quitar una. */ onCut: (ids: readonly string[]) => void }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const money = useMoneyFormat();
  const act = useReversible();
  const { subscriptions } = useCuadra();
  const refuse = useRefuse();
  const accept = useAcceptIdea();
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  // Las que se pasan van al final: dan la vuelta, no se pierden.
  const line = [...asks.filter((a) => !skipped.includes(a.key)), ...skipped.flatMap((k) => asks.filter((a) => a.key === k))];
  const ask = line[0];
  if (ask === undefined) return null;

  const keep = (subs: readonly SubscriptionView[]) => () =>
    void act(
      async () => {
        for (const s of subs) await subscriptions.keep(s.scheduleId);
        return async () => {
          for (const s of subs) await subscriptions.keep(s.scheduleId, s.keptOn);
        };
      },
      { key: 'upcoming.toast.kept', params: { name: subs.map((s) => s.description).join(', ') } },
    );
  const cancel = (s: SubscriptionView) => () =>
    void act(
      async () => {
        await subscriptions.cancel(s.scheduleId);
        return () => subscriptions.resume(s.scheduleId);
      },
      { key: 'upcoming.toast.cancelled', params: { name: s.description, amount: money(s.yearlyMinor) } },
    );
  const button = (label: string, onClick: () => void, more: { name?: string; loading?: boolean; main?: boolean } = {}) => (
    <Button key={label} size="sm" variant={more.main === true ? 'filled' : 'secondary'} onClick={onClick} {...(more.loading === undefined ? {} : { loading: more.loading })} {...(more.name === undefined ? {} : { 'aria-label': more.name })}>{label}</Button>
  );
  const yes = (s: SubscriptionView) => button(t('upcoming.ideas.yes'), keep([s]), { main: true, name: `${t('upcoming.ideas.yes')}: ${s.description}` });
  const gone = (s: SubscriptionView) => button(t('upcoming.sub.cancel'), cancel(s), { name: `${t('upcoming.sub.cancel')}: ${s.description}` });
  const names = new Intl.ListFormat('es');

  const [name, title, meta, answers]: [string, string, string, ReactNode] = (() => {
    switch (ask.kind) {
      case 'after':
        return [ask.sub.description, t('upcoming.ask.after', { name: ask.sub.description }), t('upcoming.ask.on', { amount: money(ask.amountMinor), date: words.short(ask.date) }), [
          button(t('upcoming.ask.after.see'), () => go(hrefFor({ type: 'movement', id: ask.sub.chargedAfter.at(-1)!.transactionId }, ws)), { main: true }), button(t('upcoming.ask.after.done'), keep([ask.sub])),
        ]];
      case 'trial':
        return [ask.sub.description, t('upcoming.ask.trial', { name: ask.sub.description, date: words.short(ask.date) }), t('upcoming.perMonth', { amount: money(ask.sub.monthlyMinor) }), [button(t('upcoming.ask.trial.keep'), keep([ask.sub]), { main: true }), gone(ask.sub)]];
      case 'silent':
        return [ask.sub.description, t('upcoming.ask.paying', { name: ask.sub.description }), t('upcoming.ask.silent', { date: words.short(ask.date) }), [yes(ask.sub), gone(ask.sub)]];
      case 'price':
        return [ask.sub.description, t('upcoming.ask.price', { name: ask.sub.description, amount: money(ask.amountMinor) }), t('upcoming.ask.price.year', { amount: money(ask.yearlyMinor) }), [button(t('upcoming.ask.keep'), keep([ask.sub]), { main: true }), gone(ask.sub)]];
      case 'same':
        return [ask.subs[0]!.description, t('upcoming.ask.same', { names: names.format(ask.subs.map((s) => s.description)) }), t('upcoming.ask.same.year', { amount: money(ask.yearlyMinor) }), [button(t('upcoming.ask.same.keep', { n: ask.subs.length }), keep(ask.subs), { main: true }), button(t('upcoming.ask.same.cut'), () => onCut([ask.subs.at(-1)!.scheduleId]))]];
      case 'use':
        return [ask.sub.description, t('upcoming.ask.use', { name: ask.sub.description }), t('upcoming.ask.use.paid', { amount: money(ask.sub.paidMinor) }), [yes(ask.sub), gone(ask.sub)]];
      case 'idea': {
        const { description, amountMinor, amountIsEstimate = false, rule } = ask.idea.draft;
        const no = () =>
          void act(
            async () => {
              await refuse(ask.idea, true);
              return () => refuse(ask.idea, false);
            },
            { key: 'upcoming.toast.dismissed', params: { name: description } },
          );
        return [description, t(paying ? 'upcoming.ask.paying' : 'upcoming.ask.repeats', { name: description }), `${words.money(amountMinor, amountIsEstimate)} · ${words.rule(rule as ScheduleRule)}`, [
          button(t('upcoming.ideas.yes'), () => accept.mutate(ask.idea), { main: true, loading: accept.isPending, name: paying ? `${t('subscriptions.found.yes')}: ${description}` : t('upcoming.ideas.yesTo', { name: description }) }),
          button(t('upcoming.ask.change'), () => go(newFixedPath(ws, { idea: ask.idea.key }))),
          button(t('upcoming.ask.no'), no, { name: t('upcoming.ideas.no', { name: description }) }),
        ]];
      }
    }
  })();
  // Una suscripción va por su inicial; lo demás, por lo que es si se reconoce.
  const { icon, initial } = categoryLook({ label: name });
  const sub = ask.kind !== 'idea' || ask.idea.subscription;
  const tint = sub ? tintOf(name) : tileLook({ label: name }).tint;
  return (
    <section key={ask.key} className="up-ask" style={tintVars(tint)} aria-labelledby="up-ask">
      <TintMark tint={tint} size="3.5rem" {...(sub || icon === null ? {} : { icon })}>{initial}</TintMark>
      <div className="up-ask__say">
        <h2 id="up-ask">{title}</h2>
        <p>{meta}</p>
      </div>
      <div className="up-ask__do">{answers}</div>
      {line.length === 1 ? null : (
        <button type="button" className="up-ask__next" onClick={() => setSkipped((k) => [...k.filter((x) => x !== ask.key), ask.key])}>
          {t('upcoming.ask.more', { n: line.length - 1 })}
          <ChevronRight aria-hidden="true" />
        </button>
      )}
    </section>
  );
}
