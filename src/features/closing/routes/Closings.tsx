// /e/:wsId/cierres — el estado del libro: el año mes a mes y, del que toca, lo que se sella y lo que falta, cada cosa con
// su botón. Sin nada pendiente, cerrar. `?vista=tabla`: los cierres para el contador.
import { FileDown, List as ListIcon, ReceiptText, Table2 } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { resolveTo } from '../../../app/registry/links';
import { Start } from '../../../app/registry/start';
import { useT } from '../../../i18n';
import { Banner, IconButton, PageHeader, Skeleton } from '../../../ui';
import { closingDefs } from '../data';
import { ClosingExport, ClosingTable } from '../components/Table';
import { Month } from '../components/Month';
import { Sealed } from '../components/Sealed';
import { Year } from '../components/Year';
import '../closing.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const [params, setParams] = useSearchParams();
  const [year, setYear] = useState<number | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [closedId, setClosedId] = useState<string | null>(null);
  const table = params.get('vista') === 'tabla';
  const suggestion = useCuadraQuery(queryDefs.closingSuggestion(ws));
  const past = useCuadraQuery(closingDefs.list(ws));
  const months = useCuadraQuery({ ...closingDefs.year(ws, year), keepPrevious: true });
  // Sin un mes terminado que cerrar, se mira el que va corriendo; cerrado hasta hoy, nada.
  const due = suggestion.data === undefined ? null : (chosen ?? suggestion.data.throughDate);
  const open = suggestion.data !== undefined && (suggestion.data.minDate === null || suggestion.data.minDate <= suggestion.data.maxDate);
  const through = due ?? (open ? (suggestion.data?.maxDate ?? null) : null);
  // Lo recién cerrado, mientras siga cerrado: reabierto desde su ficha, vuelve a salir como el que toca.
  const closed = past.data?.find((c) => c.id === closedId && c.reopenedAt === null) ?? null;
  const review = useCuadraQuery({ ...closingDefs.review(ws, through), enabled: through !== null && closed === null && !table, keepPrevious: true });
  const error = suggestion.error ?? past.error ?? months.error ?? review.error;
  const waiting = suggestion.data === undefined || past.data === undefined || months.data === undefined || (!table && closed === null && through !== null && review.data === undefined);

  const latest = past.data?.find((c) => c.reopenedAt === null);
  // Sin un solo movimiento no hay nada que cerrar: se ofrece cómo entra el primero.
  const empty = latest === undefined && review.data?.steps.some((s) => s.key === 'papers' && !s.done) === true;
  const toggle = (on: boolean) =>
    setParams(
      (now) => {
        const next = new URLSearchParams(now);
        if (on) next.set('vista', 'tabla');
        else next.delete('vista');
        return next;
      },
      { replace: true },
    );
  return (
    <div className="cls">
      <PageHeader
        title={t('closing.title')}
        {...((past.data?.length ?? 0) === 0
          ? {}
          : {
              actions: (
                <>
                  {table ? <ClosingExport closings={past.data!} /> : null}
                  <IconButton icon={table ? ListIcon : Table2} label={t(table ? 'closing.tableOff' : 'closing.table')} onClick={() => toggle(!table)} />
                </>
              ),
            })}
      />
      {error !== null ? (
        <Banner tone="error" title={errorMessage(error, t)} />
      ) : waiting ? (
        <Skeleton rows={6} />
      ) : table ? (
        <ClosingTable closings={past.data!} />
      ) : (
        <>
          <Year data={months.data!} closings={past.data!} onYear={setYear} played={closedId} />
          {empty ? (
            <Start
              ask={t('closing.start')}
              said={t('closing.start.said')}
              items={[
                { id: 'write', label: t('closing.start.write'), icon: ReceiptText, tint: 1, to: resolveTo('workspace', 'movimientos', ws) },
                { id: 'import', label: t('closing.start.import'), icon: FileDown, tint: 7, to: resolveTo('workspace', 'importar', ws) },
              ]}
            />
          ) : closed !== null ? (
            <Sealed closing={closed} {...(open ? { onNext: () => setClosedId(null) } : {})} />
          ) : review.data !== undefined && through !== null ? (
            <Month
              review={review.data}
              due={due !== null}
              bounds={{ min: suggestion.data!.minDate, max: suggestion.data!.maxDate }}
              onDate={setChosen}
              onClosed={(c) => {
                setChosen(null);
                setClosedId(c.id);
              }}
            />
          ) : latest === undefined ? null : (
            <Sealed closing={latest} />
          )}
        </>
      )}
    </div>
  );
}
