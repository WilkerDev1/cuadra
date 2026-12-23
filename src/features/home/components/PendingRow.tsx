// Una cosa pendiente: qué es, desde cuándo y cuánto. Un fijo se anota aquí mismo; lo demás abre donde se resuelve.
import { useState, type ReactNode } from 'react';
import { usePost, useSkip, doneKey } from '../../../app/data/answers';
import type { AttentionLine } from '../../../app/data/attention';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useSnooze } from '../../../app/data/useAttentionLines';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { addDays, MAX_SNOOZE_DAYS, type IsoDate, type OccurrenceRef } from '../../../core';
import { useT } from '../../../i18n';
import { formatLongDay } from '../../../i18n/format';
import { Button, Dialog, List, ListItem, Menu } from '../../../ui';

export interface PendingRowProps {
  line: AttentionLine;
  /** Lo que se puede anotar de esta línea. Con una sola fecha, el botón está en la fila. */
  dates: readonly OccurrenceRef[];
  /** Dentro del grupo «Hoy» no hace falta repetirlo. */
  dated?: boolean;
  /** La tarjeta de Inicio: sin menú. */
  brief?: boolean;
}

export function PendingRow({ line, dates, dated = true, brief = false }: PendingRowProps) {
  const t = useT();
  const go = useGo();
  const post = usePost();
  const detail = line.onlyToday && !dated ? null : line.detail;
  const amount = line.minor === null ? null : <FixedAmount minor={line.minor} kind={line.flow ?? 'transfer'} estimate={line.estimate} />;
  const [only] = line.items;
  const single = line.items.length === 1 && only?.kind === 'schedule_due' ? only : undefined;
  // Una estimada también lleva su palabra, pero primero pregunta cuánto fue.
  const answer = single !== undefined && (dates.length === 1 || line.estimate);
  const button = answer ? (
    <Button size="sm" variant="secondary" loading={post.isPending} aria-label={`${t(doneKey(line.flow ?? 'expense'))}: ${line.title}`} onClick={() => (dates[0] === undefined ? go(line.href) : post.mutate(dates[0]))}>
      {t(doneKey(line.flow ?? 'expense'))}
    </Button>
  ) : null;
  // Omitir vale para cualquier fecha suelta de un fijo, también la que no se pudo anotar.
  const fixedDate = line.items.length === 1 && only?.ref?.type === 'schedule' ? { scheduleId: only.ref.id, dueDate: only.ref.dueDate ?? only.date! } : null;
  const later = brief || line.kind === 'integrity_failed' ? null : <LaterMenu line={line} skip={fixedDate} />;
  const facts: ReactNode[] = [...(amount === null ? [] : [amount]), ...(detail === null ? [] : [<span key="d">{detail}</span>])];
  return (
    <ListItem
      rowId={line.id}
      className="pend-row"
      title={line.title}
      name={line.title}
      {...(facts.length === 0 ? {} : { meta: <span className="pend-meta" data-late={line.group === 'late' || undefined} data-broken={line.group === 'first' || undefined}>{facts.map((f, i) => <span key={i}>{f}</span>)}</span> })}
      {...(button === null && later === null ? {} : { control: <>{button}{later}</> })}
      href={hrefOf(line.href)}
      onOpen={() => go(line.href)}
    />
  );
}

/** «Mañana», «El lunes» u otro día de esta semana. Vuelve solo y no mueve ningún vencimiento. */
function LaterMenu({ line, skip: date }: { line: AttentionLine; skip: OccurrenceRef | null }) {
  const t = useT();
  const today = useToday();
  const snooze = useSnooze();
  const skip = useSkip();
  const [picking, setPicking] = useState(false);
  const days = Array.from({ length: MAX_SNOOZE_DAYS }, (_, i) => addDays(today, i + 1));
  const monday = days.find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 1)!;
  const until = (day: IsoDate) => {
    setPicking(false);
    const name = line.title;
    snooze.mutate({ keys: line.items.map((it) => it.key), until: day, toast: day === days[0] ? { key: 'attention.later.doneTomorrow', params: { name } } : { key: 'attention.later.done', params: { name, date: formatLongDay(day) } } });
  };
  return (
    <>
      <Menu
        label={t('attention.later.menu', { name: line.title })}
        items={[
          { id: 'tomorrow', label: t('attention.later.tomorrow'), onSelect: () => until(days[0]!) },
          ...(monday === days[0] ? [] : [{ id: 'monday', label: t('attention.later.monday'), onSelect: () => until(monday) }]),
          { id: 'pick', label: t('attention.later.pick'), onSelect: () => setPicking(true) },
          ...(date === null ? [] : [{ id: 'skip', label: t('upcoming.due.skip'), onSelect: () => skip.mutate({ ...date, name: line.title }) }]),
        ]}
      />
      <Dialog open={picking} onClose={() => setPicking(false)} variant="info" title={t('attention.later.when')} cancelLabel={t('ui.cancel')}>
        <List label={t('attention.later.when')}>
          {days.map((d) => (
            <ListItem key={d} title={formatLongDay(d)} onOpen={() => until(d)} />
          ))}
        </List>
      </Dialog>
    </>
  );
}
