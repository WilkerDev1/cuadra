// Lo que Fijos descubre y conviene contestar, de lo más urgente a lo que puede esperar. Sale de una en una: es una pregunta, no
// otra lista.
import { addDays, addMonths, type IsoDate, type Minor, type ScheduleSuggestion, type SubscriptionView } from '../../../core';

export type Ask =
  /** La cobraron ya cancelada. */
  | { kind: 'after'; key: string; sub: SubscriptionView; date: IsoDate; amountMinor: Minor }
  /** Se acaba la prueba. */
  | { kind: 'trial'; key: string; sub: SubscriptionView; date: IsoDate }
  /** Van dos cobros sin verse. */
  | { kind: 'silent'; key: string; sub: SubscriptionView; date: IsoDate }
  /** Subió. `yearlyMinor`: lo que cuesta de más al año. */
  | { kind: 'price'; key: string; sub: SubscriptionView; date: IsoDate; amountMinor: Minor; yearlyMinor: Minor }
  /** Dos o más para lo mismo. */
  | { kind: 'same'; key: string; subs: SubscriptionView[]; yearlyMinor: Minor }
  /** Se repite en lo anotado y no es un fijo. */
  | { kind: 'idea'; key: string; idea: ScheduleSuggestion }
  | { kind: 'use'; key: string; sub: SubscriptionView };

/** Con cuántos días se avisa de que se acaba una prueba. */
const TRIAL_DAYS = 7;
/** Meses que una subida sigue siendo noticia. */
const PRICE_MONTHS = 6;
/** Contestada una de estas, no se insiste en medio año. */
const AGAIN_MONTHS = 6;

export function asksOf(subs: readonly SubscriptionView[], ideas: readonly ScheduleSuggestion[], today: IsoDate): Ask[] {
  const kept = (s: SubscriptionView, since: IsoDate) => s.keptOn !== null && s.keptOn >= since;
  const lately = addMonths(today, -AGAIN_MONTHS);
  const live = subs.filter((s) => s.status === 'active' || s.status === 'trial');
  const after = subs.flatMap((s): Ask[] => {
    const last = s.chargedAfter.at(-1);
    return last === undefined || kept(s, last.date) ? [] : [{ kind: 'after', key: `after:${s.scheduleId}`, sub: s, date: last.date, amountMinor: last.amountMinor }];
  });
  const trial = live.flatMap((s): Ask[] =>
    s.status !== 'trial' || s.trial === null || s.trial.daysLeft > TRIAL_DAYS || kept(s, addDays(s.trial.endsOn, -TRIAL_DAYS)) ? [] : [{ kind: 'trial', key: `trial:${s.scheduleId}`, sub: s, date: s.trial.endsOn }],
  );
  const silent = live.flatMap((s): Ask[] => (s.silentSince === null || kept(s, lately) ? [] : [{ kind: 'silent', key: `silent:${s.scheduleId}`, sub: s, date: s.silentSince }]));
  const price = live.flatMap((s): Ask[] => {
    const p = s.priceChange;
    if (p === null || p.toMinor <= p.fromMinor || p.since < addMonths(today, -PRICE_MONTHS) || kept(s, p.since)) return [];
    const amountMinor = p.toMinor - p.fromMinor;
    return [{ kind: 'price', key: `price:${s.scheduleId}`, sub: s, date: p.since, amountMinor, yearlyMinor: s.amountMinor === 0 ? 0 : Math.round((s.yearlyMinor * amountMinor) / s.amountMinor) }];
  });
  // Cada grupo, una vez: con la que más pesa delante.
  const same = live.flatMap((s): Ask[] => {
    const group = [s, ...live.filter((o) => s.sameKindIds.includes(o.scheduleId))];
    const first = [...group].sort((a, b) => b.yearlyMinor - a.yearlyMinor || (a.scheduleId < b.scheduleId ? -1 : 1));
    if (group.length < 2 || first[0] !== s || group.every((o) => kept(o, lately))) return [];
    return [{ kind: 'same', key: `same:${s.scheduleId}`, subs: first, yearlyMinor: group.reduce((n, o) => n + o.yearlyMinor, 0) }];
  });
  const found = ideas.map((idea): Ask => ({ kind: 'idea', key: `idea:${idea.key}`, idea }));
  // «¿La sigues usando?», de una sola, la que más pesa, y nunca de una por la que ya se pregunta otra cosa.
  const busy = new Set([...silent, ...price, ...same].flatMap((a) => ('sub' in a ? [a.sub.scheduleId] : a.kind === 'same' ? a.subs.map((s) => s.scheduleId) : [])));
  const use = live.filter((s) => s.askUse && !busy.has(s.scheduleId)).sort((a, b) => b.yearlyMinor - a.yearlyMinor).slice(0, 1).map((s): Ask => ({ kind: 'use', key: `use:${s.scheduleId}`, sub: s }));
  return [...after, ...trial, ...silent, ...price, ...same, ...found, ...use];
}
