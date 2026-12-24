// Lo que se contesta a cada cosa de la agenda, igual en su fila y en el panel: la palabra del botón y lo que hace.
import { doneKey, usePost } from '../../../app/data/answers';
import { itemPath } from '../../../app/data/agendaPath';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { payCardPath, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { ForecastItem } from '../../../core';
import { useT } from '../../../i18n';
import { answerOf, refOf } from '../logic/agenda';

export interface Reply {
  /** «Pagado», «Cobrar», «Puse». */
  word: string;
  /** Con su nombre, para quien no ve la fila: «Pagado: Alquiler». */
  name: string;
  busy: boolean;
  /** Se resuelve al tocarlo; si no, abre dónde hacerlo. */
  settles: boolean;
  run: () => void;
}

export function useReply(item: ForecastItem): Reply | null {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const post = usePost();
  const answer = answerOf(item);
  if (answer === null) return null;
  if (answer === 'collect') {
    const owed = item.kind === 'income';
    const to = item.contactId === undefined ? `personas/cobrar?deuda=${item.debtId}` : `personas/cobrar?persona=${item.contactId}&lado=${owed ? 'owed' : 'owe'}`;
    return { word: t(owed ? 'upcoming.collect' : 'upcoming.pay'), name: t(owed ? 'upcoming.collectFrom' : 'upcoming.payCard', { name: item.description }), busy: false, settles: false, run: () => go(resolveTo('workspace', to, ws)) };
  }
  if (answer === 'pay_card') return { word: t('upcoming.pay'), name: t('upcoming.payCard', { name: item.description }), busy: false, settles: false, run: () => go(payCardPath(ws, item.toAccountId ?? '', item.amountMinor, currency.minorDigits)) };
  const word = t(item.san === true ? (item.netMinor > 0 ? 'upcoming.done.got' : 'upcoming.done.put') : doneKey(item.kind));
  const path = itemPath(item, ws);
  return {
    word,
    name: `${word}: ${item.description}`,
    busy: post.isPending,
    settles: answer === 'post',
    // Lo que se paga antes de su fecha se pagó hoy.
    run: () => (answer === 'ask' && path !== null ? go(path) : post.mutate({ ...refOf(item), ...(item.date > today ? { overrides: { date: today } } : {}) })),
  };
}
