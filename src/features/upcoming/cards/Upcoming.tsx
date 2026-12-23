// Inicio: lo de hoy y lo próximo, con su «Pagado» en la fila. Lo atrasado ya está en «Pide atención». Encima, el ingreso
// que acaba de llegar y falta repartir.
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useToday } from '../../../app/state/day';
import { AgendaRow } from '../components/AgendaRow';
import { ArrivalLine } from '../components/ArrivalLine';
import { refKey } from '../logic/agenda';
import { Card } from './Card';

const SHOWN = 4;

export function Component() {
  const ws = useWorkspaceId();
  const today = useToday();
  const items = (useCuadraQuery(queryDefs.forecast(ws, { days: 30 })).data?.items ?? []).filter((i) => i.date >= today);
  const noted = useCuadraQuery(queryDefs.noted(ws)).data;
  return (
    <>
      <ArrivalLine />
      {items.length === 0 ? null : (
        <Card id="upcoming" titleKey="upcoming.card" to="por-venir">
          {items.slice(0, SHOWN).map((i) => (
            <AgendaRow key={i.key} item={i} brief noted={i.scheduleId === null ? undefined : noted?.find((n) => refKey(n) === refKey({ scheduleId: i.scheduleId!, dueDate: i.dueDate }))} />
          ))}
        </Card>
      )}
    </>
  );
}
