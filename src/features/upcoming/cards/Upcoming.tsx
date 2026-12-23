// Inicio: lo próximo, con su «Pagado» en la fila. Con Pendientes puesta, lo atrasado es solo suyo (también lo pospuesto,
// que no vuelve por aquí) y de lo demás no se repite lo que ya dice. Encima, el ingreso que acaba de llegar y falta repartir.
import { useAttention, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { toldIn } from '../../../app/data/useAttentionLines';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useHomeCards } from '../../../app/registry/hooks';
import { useToday } from '../../../app/state/day';
import { AgendaRow } from '../components/AgendaRow';
import { ArrivalLine } from '../components/ArrivalLine';
import { refKey } from '../logic/agenda';
import { Card } from './Card';

const SHOWN = 4;

export function Component() {
  const ws = useWorkspaceId();
  const today = useToday();
  const pending = useAttention(toldIn).data;
  const beside = useHomeCards().some((c) => c.id === 'attention');
  const items = (useCuadraQuery(queryDefs.forecast(ws, { days: 30 })).data?.items ?? []).filter((i) => !beside || (i.date >= today && pending?.(i) !== true));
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
