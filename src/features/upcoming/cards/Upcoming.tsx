// Inicio: lo atrasado y lo próximo, con su «Pagado» en la fila.
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { AgendaRow } from '../components/AgendaRow';
import { refKey } from '../logic/agenda';
import { Card } from './Card';

const SHOWN = 4;

export function Component() {
  const ws = useWorkspaceId();
  const items = useCuadraQuery(queryDefs.forecast(ws, { days: 30 })).data?.items ?? [];
  const noted = useCuadraQuery(queryDefs.noted(ws)).data;
  if (items.length === 0) return null;
  return (
    <Card id="upcoming" titleKey="upcoming.card" to="por-venir">
      {items.slice(0, SHOWN).map((i) => (
        <AgendaRow key={i.key} item={i} brief noted={i.scheduleId === null ? undefined : noted?.find((n) => refKey(n) === refKey({ scheduleId: i.scheduleId!, dueDate: i.dueDate }))} />
      ))}
    </Card>
  );
}
