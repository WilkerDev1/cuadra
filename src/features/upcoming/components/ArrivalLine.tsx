// «Llegó tu sueldo»: se queda hasta que se reparte o se dice que no. Un aviso que se va solo se perdería.
import { X } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import type { AllocationView } from '../../../core';
import { useT } from '../../../i18n';
import { Button, IconButton } from '../../../ui';
import { useWords } from './words';

type Arrived = AllocationView & { arrival: NonNullable<AllocationView['arrival']> };

/** El ingreso por repartir, si hay entre qué repartirlo. */
export function useArrival(): Arrived | null {
  const a = useCuadraQuery(queryDefs.allocation(useWorkspaceId())).data;
  return a === undefined || a.arrival === null || a.goals.length + a.savings.length === 0 ? null : (a as Arrived);
}

export function ArrivalLine() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const cuadra = useCuadra();
  const arrived = useArrival();
  if (arrived === null) return null;
  const { transactionId, amountMinor, description, date } = arrived.arrival;
  return (
    <section className="up-arrival" aria-label={t('upcoming.share')}>
      <p>
        <strong>{t('upcoming.arrived', { name: description, amount: words.money(amountMinor) })}</strong>
        <span className="t-body-sm">{words.long(date)}</span>
      </p>
      <Button variant="filled" onClick={() => go(`/e/${ws}/por-venir/repartir`)}>
        {t('upcoming.share.go')}
      </Button>
      <IconButton icon={X} label={t('upcoming.share.no')} onClick={() => void cuadra.allocation.dismiss(ws, transactionId)} />
    </section>
  );
}
