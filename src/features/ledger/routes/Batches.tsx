// /e/:wsId/lotes — lotes de captura, importación y datos de ejemplo: monto con signo, si cuadran contra su total
// de control, filtro «Descuadrados» (el mismo conjunto que avisa Inicio) y paginación con «Ver más».
// `?ver=descuadrados` abre la página ya filtrada.
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowLeft, Layers, PencilLine, Rows3 } from 'lucide-react';
import { Money, type AttentionItem, type Batch, type Id } from '../../../core';
import { useAttention, useTotals, useWorkspaceId, useWorkspaceSetting } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, EmptyState, IconButton, LedgerList, ListRow, PageHeader, Segmented, Skeleton } from '../../../ui';
import { formatShortDate } from '../../../i18n/format';
import { localDay } from '../components/format';
import { useBatches, useCurrency } from '../data';
import { batchRowSummary } from '../logic/batch';
import '../ledger.css';

const PAGE = 40;
type View = 'all' | 'unbalanced';
const unbalancedBatches = (items: AttentionItem[]): Set<Id> => new Set(items.flatMap((it) => (it.kind === 'batch_unbalanced' && it.ref !== null ? [it.ref.id] : [])));

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const [search, setSearch] = useSearchParams();
  const view: View = search.get('ver') === 'descuadrados' ? 'unbalanced' : 'all';
  const [shown, setShown] = useState(PAGE);
  const batches = useBatches();
  // Los mismos que avisa Inicio.
  const { data: unbalanced } = useAttention(unbalancedBatches);

  const setView = (v: View) => {
    const next = new URLSearchParams(search);
    if (v === 'unbalanced') next.set('ver', 'descuadrados');
    else next.delete('ver');
    setSearch(next, { replace: true });
    setShown(PAGE);
  };

  let body;
  if (batches.isPending) body = <Skeleton rows={5} />;
  else if (batches.isError)
    body = <Banner tone="warn" title={t('ledger.error.load')} action={<Button onClick={() => void batches.refetch()}>{t('ledger.retry')}</Button>} />;
  else {
    const list = view === 'unbalanced' ? batches.data.filter((b) => unbalanced?.has(b.id) === true) : batches.data;
    if (list.length === 0)
      body = <EmptyState message={t(view === 'unbalanced' ? 'ledger.batches.noneUnbalanced' : 'ledger.batches.empty')} />;
    else
      body = (
        <>
          <LedgerList label={t('ledger.batches.title')} className="lg-batches">
            {list.slice(0, shown).map((b) => (
              <BatchRow key={b.id} batch={b} />
            ))}
          </LedgerList>
          {list.length > shown ? (
            <div className="lg-batches__more">
              <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
                {t('ledger.batches.more', { n: Math.min(PAGE, list.length - shown), total: list.length })}
              </Button>
            </div>
          ) : null}
        </>
      );
  }

  return (
    <div className="lg">
      <PageHeader
        title={t('ledger.batches.title')}
        lead={<IconButton icon={ArrowLeft} label={t('ledger.batches.toMovements')} onClick={() => go(`/e/${ws}/movimientos`)} />}
        actions={
          <Button icon={Rows3} onClick={() => go(`/e/${ws}/captura`)}>
            {t('ledger.batches.new')}
          </Button>
        }
      />
      <Unfinished />
      {/* Con todo cuadrado no hay nada que separar. */}
      {view === 'all' && (unbalanced === undefined || unbalanced.size === 0) ? null : (
        <div>
          <Segmented<View>
            label={t('ledger.batches.view')}
            value={view}
            onChange={setView}
            options={[
              { value: 'all', label: t('ledger.batches.all') },
              { value: 'unbalanced', label: unbalanced === undefined ? t('ledger.batches.unbalanced') : t('ledger.batches.unbalancedN', { n: unbalanced.size }) },
            ]}
          />
        </div>
      )}
      {body}
    </div>
  );
}

/** El lote que quedó a medias en la captura: se ve aquí y se sigue desde aquí. */
function Unfinished() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const [drafts] = useWorkspaceSetting('capture.draft');
  // Es la misma elección que hace la captura: teclado en el móvil, tabla en lo demás.
  const compact = useBreakpoint() === 'compact';
  const draft = compact ? drafts?.keypad : drafts?.grid;
  if (draft === undefined) return null;
  const n = 'lines' in draft ? draft.lines.length : draft.rows.length;
  const sum = 'lines' in draft ? Money.sum(draft.lines.map((l) => l.minor)) : null;
  return (
    <LedgerList label={t('ledger.batches.unfinished')}>
      <div role="listitem">
        <ListRow
          icon={PencilLine}
          title={t('ledger.batches.unfinished')}
          meta={t('ledger.batches.unfinishedMeta', { n })}
          {...(sum === null ? {} : { trailing: <AmountText minor={sum} currency={currency} size="row" kind={draft.kind} /> })}
          onOpen={() => go(`/e/${ws}/captura`)}
        />
      </div>
    </LedgerList>
  );
}

function BatchRow({ batch }: { batch: Batch }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  // Misma consulta (y misma clave de caché) que el cuadre de BatchDetail.
  const totals = useTotals({ batchId: batch.id, period: { preset: 'all' } });
  const summary = totals.data === undefined ? null : batchRowSummary(batch, totals.data);
  const voided = batch.activeCount === 0 && batch.voidedCount > 0;

  // Corta para que quepa a 390px: la fuente solo si no es una captura (lo habitual), fecha sin año si es de este año.
  const meta = [
    batch.source === 'capture' ? null : t(`ledger.batch.source.${batch.source}`),
    formatShortDate(localDay(batch.createdAt), localDay(new Date().toISOString())),
    voided
      ? t('ledger.batches.countVoided', { n: batch.voidedCount })
      : batch.voidedCount > 0
        ? t('ledger.batches.countMixed', { active: batch.activeCount, voided: batch.voidedCount })
        : t('ledger.batches.count', { n: batch.activeCount }),
  ]
    .filter((x) => x !== null)
    .join(' · ');

  let status = null;
  if (summary !== null && summary.status !== 'voided' && summary.status !== 'noControl') {
    status =
      summary.status === 'balanced' ? (
        <span className="lg-batches__ok">{t('ledger.batches.balanced')}</span>
      ) : (
        <span className="lg-batches__warn">
          {t(summary.status === 'missing' ? 'ledger.batch.missingAmount' : 'ledger.batch.extraAmount')}{' '}
          <AmountText minor={summary.gapMinor ?? 0} currency={currency} size="table" neutral />
        </span>
      );
  }
  const amount =
    summary?.amount == null ? undefined : summary.amount.kind === null ? (
      <AmountText minor={summary.amount.minor} currency={currency} size="row" neutral />
    ) : (
      <AmountText minor={summary.amount.minor} currency={currency} size="row" kind={summary.amount.kind} />
    );

  return (
    <div role="listitem">
      <ListRow
        icon={Layers}
        title={batch.label === '' ? t('ledger.batch.title') : batch.label}
        name={batch.label}
        meta={meta}
        muted={batch.activeCount === 0}
        voided={voided}
        {...(amount === undefined ? {} : { trailing: amount })}
        {...(status === null ? {} : { trailingMeta: status })}
        onOpen={() => go(`/e/${ws}/lotes/${batch.id}`)}
      />
    </div>
  );
}
