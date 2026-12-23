// Una fecha de la agenda: qué es, cuándo y cuánto, con su respuesta en la propia fila.
import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { useAccounts, useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { errorMessage } from '../../../app/data/errorMessage';
import { entityPath } from '../../../app/registry/entities';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { DomainError, type ErrorCode, type Id, type NotedDate, type ScheduleAgendaItem } from '../../../core';
import { useT, type TFunction } from '../../../i18n';
import { minorToDecimalString } from '../../../i18n/format';
import { Button, IconButton, ListItem } from '../../../ui';
import { answerOf, blockOf, refOf } from '../logic/agenda';
import { doneKey, useLinkNoted, usePost } from './answers';
import { FixedAmount, useWords } from './words';

/** A dónde lleva: la ficha del fijo en esa fecha, la deuda, la factura, la tarjeta o el movimiento ya anotado. */
export function itemPath(item: ScheduleAgendaItem, ws: Id): string | null {
  if (item.source === 'transaction' && item.transactionId !== null) return hrefFor({ type: 'movement', id: item.transactionId }, ws);
  if (item.source === 'card' && item.toAccountId !== null) return hrefFor({ type: 'account', id: item.toAccountId }, ws);
  if (item.source === 'invoice' && item.invoice !== undefined) return entityPath(ws, 'invoice', item.invoice.id);
  if (item.scheduleId !== null) return hrefFor({ type: 'schedule', id: item.scheduleId, dueDate: item.dueDate }, ws);
  return item.debtId === null ? null : entityPath(ws, 'debt', item.debtId);
}

/** Pagar el corte es una transferencia con el monto ya puesto, la misma que desde la ficha de la tarjeta. */
export const payCardPath = (item: Pick<ScheduleAgendaItem, 'toAccountId' | 'amountMinor'>, ws: Id, minorDigits: number): string =>
  `/e/${ws}/transferencia?hacia=${item.toAccountId ?? ''}&monto=${minorToDecimalString(item.amountMinor, minorDigits)}`;

export const blockText = (t: TFunction, code: NonNullable<ReturnType<typeof blockOf>>): string =>
  code === 'paused' || code === 'debt_overpaid' ? t(`upcoming.block.${code}`) : errorMessage(new DomainError(code as ErrorCode), t);

const EXTRA: Partial<Record<ScheduleAgendaItem['source'], string>> = { card: 'upcoming.source.card', bonus: 'upcoming.source.bonus', transaction: 'upcoming.source.transaction', invoice: 'upcoming.source.invoice' };

export interface AgendaRowProps {
  item: ScheduleAgendaItem;
  /** Un movimiento ya anotado que parece ser este. */
  noted?: NotedDate | undefined;
  /** Elegido en la gráfica. */
  selected?: boolean;
  /** Sin la fecha: ya la dice el grupo. */
  dated?: boolean;
  /** Inicio: solo lo justo. */
  brief?: boolean;
  /** Con su respuesta en la fila. Lo de dentro de semanas la tiene en su ficha: ahí un botón por fila estorba. */
  answers?: boolean;
}

export function AgendaRow({ item, noted, selected = false, dated = true, brief = false, answers = true }: AgendaRowProps) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const accounts = useAccounts({ includeArchived: true }).data;
  const today = useToday();
  const post = usePost();
  const link = useLinkNoted();
  const [other, setOther] = useState(false);
  const path = itemPath(item, ws);
  const block = blockOf(item);
  const answer = answerOf(item);
  const same = other ? undefined : noted;
  const account = accounts?.find((a) => a.id === item.accountId)?.name;
  const extra = EXTRA[item.source];
  const wide = atLeast(useBreakpoint(), 'medium');
  const facts = [dated ? (brief ? words.short(item.date) : words.long(item.date)) : undefined, extra === undefined ? (brief || (dated && !wide) ? undefined : account) : t(extra)].filter((x) => x !== undefined);
  const meta =
    block !== null ? <span className="up-warn">{blockText(t, block)}</span>
    : same !== undefined ? t('upcoming.noted', { amount: words.money(same.transaction.amountMinor), date: words.short(same.transaction.date) })
    : facts.join(' · ');
  const done = t(doneKey(item.kind));

  const control =
    !answers ? undefined
    : same !== undefined ? (
      <span className="up-answer">
        <Button size="sm" variant="secondary" loading={link.isPending} onClick={() => link.mutate({ ...refOf(item), transactionId: same.transaction.id })} aria-label={t('upcoming.noted.yes', { name: item.description })}>
          {t('upcoming.ideas.yes')}
        </Button>
        <IconButton size="sm" icon={X} label={t('upcoming.noted.no', { name: item.description })} onClick={() => setOther(true)} />
      </span>
    ) : (answer === 'post' || answer === 'ask') && path !== null ? (
      <Done
        name={`${done}: ${item.description}`}
        word={item.date <= today ? done : null}
        loading={post.isPending}
        // Lo que se paga antes de su fecha se pagó hoy.
        onClick={() => (answer === 'ask' ? go(path) : post.mutate({ ...refOf(item), ...(item.date > today ? { overrides: { date: today } } : {}) }))}
      />
    ) : answer === 'pay_card' ? (
      <Button size="sm" variant="secondary" onClick={() => go(payCardPath(item, ws, currency.minorDigits))} aria-label={t('upcoming.payCard', { name: item.description })}>
        {t('upcoming.pay')}
      </Button>
    ) : undefined;

  // Con un botón de palabra en la fila, en estrecho el monto baja a la segunda línea: el nombre es lo que se reconoce.
  const worded = !wide && control !== undefined && (same !== undefined || answer === 'pay_card' || item.date <= today);
  const amount = <FixedAmount minor={item.amountMinor} kind={item.kind} estimate={item.amountIsEstimate} size={worded ? 'table' : 'row'} />;
  return (
    <ListItem
      rowId={item.key}
      className="up-row"
      title={item.description}
      meta={worded ? <>{amount} {meta}</> : meta}
      {...(worded ? {} : { trailing: amount })}
      selected={selected}
      {...(control === undefined ? {} : { control })}
      {...(path === null ? {} : { href: hrefOf(path), onOpen: () => go(path) })}
    />
  );
}

/** Lo que ya toca lleva la palabra; lo que aún falta, solo la marca, para que la vista vaya a lo primero. */
function Done({ name, word, loading, onClick }: { name: string; word: string | null; loading: boolean; onClick: () => void }) {
  return word === null ? (
    <IconButton icon={Check} label={name} disabled={loading} onClick={onClick} />
  ) : (
    <Button size="sm" variant="secondary" loading={loading} onClick={onClick} aria-label={name}>
      {word}
    </Button>
  );
}
