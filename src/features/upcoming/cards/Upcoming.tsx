// Inicio: lo próximo, con su «Pagado» en la fila. Con Pendientes puesta no se repite lo que ya dice ni vuelve por aquí lo
// que se pospuso. Encima, el ingreso que acaba de llegar y falta repartir.
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useToldInPending } from '../../../app/data/useAttentionLines';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useHomeCards } from '../../../app/registry/hooks';
import { AgendaRow } from '../components/AgendaRow';
import { ArrivalLine } from '../components/ArrivalLine';
import { refKey } from '../logic/agenda';
import { Card } from './Card';

const SHOWN = 4;

export function Component() {
  const ws = useWorkspaceId();
  const told = useToldInPending();
  const beside = useHomeCards().some((c) => c.id === 'attention');
  const items = (useCuadraQuery(queryDefs.forecast(ws, { days: 30 })).data?.items ?? []).filter((i) => !beside || told?.(i) !== true);
  const noted = useCuadraQuery(queryDefs.noted(ws)).data;
  return (
    <>
      <ArrivalLine />
      {items.length === 0 ? null : (
        <Card id="upcoming" titleKey="upcoming.card" to="por-venir">
          {items.slice(0, SHOWN).map((i) => (
            <AgendaRow key={i.key} item={i} dated noted={i.scheduleId === null ? undefined : noted?.find((n) => refKey(n) === refKey({ scheduleId: i.scheduleId!, dueDate: i.dueDate }))} />
          ))}
        </Card>
      )}
    </>
  );
}
