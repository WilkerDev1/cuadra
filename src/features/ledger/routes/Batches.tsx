// /e/:wsId/lotes — lotes de captura, importación y datos de ejemplo: monto con signo, si cuadran contra su total
// de control, filtro «Descuadrados» (el mismo conjunto que avisa Inicio) y paginación con «Ver más».
// `?ver=descuadrados` abre la página ya filtrada.
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowLeft, Rows3 } from 'lucide-react';
import type { AttentionItem, Id } from '../../../core';
import { useAttention, useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { Banner, Button, ButtonGroup, EmptyState, FEW, IconButton, List, PageHeader, Pieces, Skeleton } from '../../../ui';
import { BatchPiece, BatchRow, StartBatch, Unfinished } from '../components/Batch';
import { useBatches } from '../data';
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

  // En blanco se empieza desde las piezas; hasta saberlo, el botón de crear no sale.
  const blank = batches.data?.length === 0;
  const few = view === 'all' && batches.data !== undefined && !blank && batches.data.length <= FEW;
  let body;
  if (batches.isPending) body = <Skeleton rows={5} />;
  else if (batches.isError)
    body = <Banner tone="warn" title={t('ledger.error.load')} action={<Button onClick={() => void batches.refetch()}>{t('ledger.retry')}</Button>} />;
  else {
    const list = view === 'unbalanced' ? batches.data.filter((b) => unbalanced?.has(b.id) === true) : batches.data;
    if (blank) body = <StartBatch />;
    else if (list.length === 0) body = <EmptyState message={t('ledger.batches.noneUnbalanced')} action={<Button onClick={() => setView('all')}>{t('ledger.batches.seeAll')}</Button>} />;
    else if (few)
      body = (
        <>
          <Pieces label={t('ledger.batches.title')}>{list.map((b) => <BatchPiece key={b.id} batch={b} alone={list.length === 1} />)}</Pieces>
          <StartBatch more />
        </>
      );
    else
      body = (
        <>
          <List label={t('ledger.batches.title')} className="lg-batches">
            {list.slice(0, shown).map((b) => (
              <BatchRow key={b.id} batch={b} />
            ))}
          </List>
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
        {...(batches.data === undefined || blank ? {} : { create: { label: t('ledger.batches.new'), icon: Rows3, onSelect: () => go(`/e/${ws}/captura`) } })}
      />
      <Unfinished />
      {/* Con todo cuadrado, o con tan pocos que se ven enteros, no hay nada que separar. */}
      {blank || few || (view === 'all' && (unbalanced === undefined || unbalanced.size === 0)) ? null : (
        <div>
          <ButtonGroup<View>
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
