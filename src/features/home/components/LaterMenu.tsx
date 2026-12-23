// Lo que se puede hacer con un asunto que no es resolverlo: dejarlo para otro día de esta semana o, si es una fecha de un
// fijo, «Esta vez no». Vuelve solo y no mueve ningún vencimiento.
import { useState } from 'react';
import { useSkip } from '../../../app/data/answers';
import type { AttentionLine } from '../../../app/data/attention';
import { useSnooze } from '../../../app/data/useAttentionLines';
import { useToday } from '../../../app/state/day';
import { addDays, MAX_SNOOZE_DAYS, type IsoDate } from '../../../core';
import { useT } from '../../../i18n';
import { formatLongDay } from '../../../i18n/format';
import { Dialog, List, ListItem, Menu } from '../../../ui';

export function LaterMenu({ line, onSkip }: { line: AttentionLine; onSkip: (id: string) => void }) {
  const t = useT();
  const today = useToday();
  const snooze = useSnooze();
  const skip = useSkip();
  const [picking, setPicking] = useState(false);
  const [only] = line.items;
  // Omitir vale para cualquier fecha suelta de un fijo, también la que no se pudo anotar.
  const date = line.items.length === 1 && only?.ref?.type === 'schedule' ? { scheduleId: only.ref.id, dueDate: only.ref.dueDate ?? only.date! } : null;
  const days = Array.from({ length: MAX_SNOOZE_DAYS }, (_, i) => addDays(today, i + 1));
  const monday = days.find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 1)!;
  const until = (day: IsoDate) => {
    setPicking(false);
    const name = line.title;
    snooze.mutate({ keys: line.items.map((it) => it.key), until: day, toast: day === days[0] ? { key: 'attention.later.doneTomorrow', params: { name } } : { key: 'attention.later.done', params: { name, date: formatLongDay(day) } } });
  };
  const drop = () => {
    if (date === null) return;
    onSkip(line.id);
    skip.mutate({ ...date, name: line.title });
  };
  return (
    <>
      <Menu
        label={t('attention.later.menu', { name: line.title })}
        items={[
          { id: 'tomorrow', label: t('attention.later.tomorrow'), onSelect: () => until(days[0]!) },
          ...(monday === days[0] ? [] : [{ id: 'monday', label: t('attention.later.monday'), onSelect: () => until(monday) }]),
          { id: 'pick', label: t('attention.later.pick'), onSelect: () => setPicking(true) },
          ...(date === null ? [] : [{ id: 'skip', label: t('upcoming.due.skip'), onSelect: drop }]),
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
