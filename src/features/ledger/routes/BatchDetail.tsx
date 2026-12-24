// /e/:wsId/lotes/:batchId — movimientos del lote, total de control, descuadre y anular/restaurar el lote.
import { useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Ban, CheckCheck, RotateCcw } from 'lucide-react';
import type { Batch, TxFilter } from '../../../core';
import { useTotals, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { errorMessage } from '../../../app/data/errorMessage';
import { useGo } from '../../../app/registry/navigation';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, Button, Dialog, Field, IconButton, InOut, Input, Menu, PageHeader, Skeleton, Stamp, type MenuItem } from '../../../ui';
import { LedgerView } from '../components/LedgerView';
import { accountName } from '../components/rowParts';
import { localDay } from '../components/format';
import { useBatch, useCurrency, useLookups } from '../data';
import { batchBalance } from '../logic/batch';
import { belongsTo } from '../logic/workspace';
import '../ledger.css';

/** Qué es la cifra: con mezcla o con un papel de dos totales, se dice. */
const sumLabel = ({ paper }: Batch) =>
  paper.rule === 'in' ? 'ledger.batch.onlyIn' : paper.rule === 'out' ? 'ledger.batch.onlyOut' : paper.rule === 'net' && paper.sense === 'mixed' ? 'ledger.batch.net' : 'ledger.batch.sum';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const { batchId = '' } = useParams();
  const query = useBatch(batchId);
  // Un lote de otro espacio se trata como no encontrado: sus totales se calcularían con el espacio de la ruta y
  // «Anular lote» tocaría el otro espacio.
  const batch = query.data !== undefined && !query.isError && belongsTo(query.data, ws) ? query.data : null;
  const currency = useCurrency();
  const { accounts } = useLookups();
  const filter: TxFilter = { batchId, status: 'all', period: { preset: 'all' } };
  const totals = useTotals({ batchId, period: { preset: 'all' } });
  const [dialog, setDialog] = useState<'void' | 'restore' | null>(null);
  const [reason, setReason] = useState('');
  const voidBatch = useCuadraMutation((c, r: string) => c.batches.void(batchId, r === '' ? undefined : r), {
    successToast: (o) => ({ key: 'ledger.batch.toast.voided', params: { n: o.voidedCount } }),
    undo: (c) => c.batches.restore(batchId),
  });
  const restore = useCuadraMutation((c, _: void) => c.batches.restore(batchId), {
    successToast: (o) => ({ key: 'ledger.batch.toast.restored', params: { n: o.restoredCount } }),
  });
  const balance = batch === null ? null : batchBalance(batch);
  const flows = totals.data !== undefined && (totals.data.inMinor !== 0 || totals.data.outMinor !== 0);

  const pick = useRef<() => void>(() => undefined);
  const compact = useBreakpoint() === 'compact';
  const more: MenuItem[] = [];
  if (compact && batch !== null) more.push({ id: 'pick', label: t('ledger.pickMany'), icon: CheckCheck, onSelect: () => pick.current() });
  if (balance?.canVoid === true) {
    if (balance.canRestore) more.push({ id: 'restore', label: t('ledger.batch.restoreCount', { n: balance.restorableCount }), icon: RotateCcw, onSelect: () => setDialog('restore') });
    more.push({ id: 'void', label: t('ledger.batch.void'), icon: Ban, tone: 'danger', onSelect: () => setDialog('void') });
  }

  const confirmVoid = async (e?: FormEvent) => {
    e?.preventDefault();
    await voidBatch.mutateAsync(reason.trim()).catch(() => undefined);
    setReason('');
    setDialog(null);
  };

  return (
    <div className="lg">
      <PageHeader
        lead={<IconButton icon={ArrowLeft} label={t('ledger.batches.back')} onClick={() => go(`/e/${ws}/lotes`)} />}
        title={batch === null ? t(query.isPending ? 'ledger.batch.title' : 'ledger.batch.missing') : batch.label === '' ? t('ledger.batch.title') : batch.label}
        {...(batch === null
          ? {}
          : {
              meta: [
                batch.source === 'capture' ? null : t(`ledger.batch.source.${batch.source}`),
                formatDate(localDay(batch.createdAt)),
                batch.accountId === null ? null : accountName(accounts, batch.accountId),
                t('ledger.batch.counts', { active: batch.activeCount, voided: batch.voidedCount }),
              ]
                .filter((x) => x !== null)
                .join(' · '),
            })}
        actions={more.length === 0 ? null : <Menu label={t('ledger.batch.more')} items={more} />}
      />
      {batch !== null ? (
        <>
          {/* La suma junta lo que entra y lo que sale: solo dice algo al lado de su total de control. */}
          {balance === null ? null : balance.controlMinor === null && flows ? (
            <InOut inMinor={totals.data.inMinor} outMinor={totals.data.outMinor} currency={currency} />
          ) : (
            <section className="lg-batch" aria-label={t('ledger.batch.balance')}>
              {/* Primero, si cuadra; debajo, con qué se compara. */}
              {balance.gap === null || batch.activeCount === 0 ? null : balance.balanced ? (
                <p className="lg-batch__verdict lg-batch__verdict--ok">
                  <Stamp size="2.5rem" />
                  {t('ledger.batch.balanced')}
                </p>
              ) : (
                <p className="lg-batch__verdict">
                  {t(balance.gap.status === 'missing' ? 'ledger.batch.missingAmount' : 'ledger.batch.extraAmount')}{' '}
                  <AmountText minor={balance.gap.gapMinor} currency={currency} size="m" neutral />
                </p>
              )}
              <dl className="lg-batch__sums">
                <div>
                  <dt>{t(sumLabel(batch))}</dt>
                  <dd>
                    <AmountText minor={balance.sumMinor} currency={currency} size="m" neutral />
                  </dd>
                </div>
                {balance.controlMinor !== null ? (
                  <div>
                    <dt>{t('ledger.batch.control')}</dt>
                    <dd>
                      <AmountText minor={balance.controlMinor} currency={currency} size="m" neutral />
                    </dd>
                  </div>
                ) : null}
              </dl>
              {batch.controlMismatchAccepted && !balance.balanced && batch.activeCount > 0 ? <p className="lg-batch__note">{t('ledger.batch.accepted')}</p> : null}
              {/* Anulado entero, lo único que queda por hacer es restaurarlo; lo demás se usa poco y va en ⋯. */}
              {balance.canRestore && !balance.canVoid ? (
                <div className="lg-batch__actions">
                  <Button icon={RotateCcw} onClick={() => setDialog('restore')}>
                    {t('ledger.batch.restore')}
                  </Button>
                </div>
              ) : null}
            </section>
          )}

          <LedgerView filter={filter} filtered={false} totals={false} pick={pick} emptyMessage={t('ledger.batch.emptyRows')} />

          <Dialog
            open={dialog === 'void'}
            onClose={() => setDialog(null)}
            variant="destructive"
            title={t('ledger.batch.voidTitle', { n: batch.activeCount })}
            description={t('ledger.batch.voidText')}
            confirmLabel={t('ledger.batch.void')}
            confirmLoading={voidBatch.isPending}
            onConfirm={() => void confirmVoid()}
          >
            <form onSubmit={(e) => void confirmVoid(e)}>
              <Field label={t('ledger.void.reason')}>
                <Input value={reason} onChange={(e) => setReason(e.currentTarget.value)} placeholder={t('ledger.batch.reasonExample')} autoComplete="off" />
              </Field>
            </form>
          </Dialog>
          <Dialog
            open={dialog === 'restore'}
            onClose={() => setDialog(null)}
            title={t('ledger.batch.restoreTitle', { n: batch.restorableCount })}
            description={t('ledger.batch.restoreText')}
            confirmLabel={t('ledger.batch.restore')}
            confirmLoading={restore.isPending}
            onConfirm={() => restore.mutate(undefined, { onSettled: () => setDialog(null) })}
          />
        </>
      ) : query.isPending ? (
        <Skeleton rows={6} />
      ) : (
        <Banner tone="warn" action={<Link to={`/e/${ws}/lotes`}>{t('ledger.batches.back')}</Link>}>
          {query.isError ? errorMessage(query.error, t) : t('ledger.otherWorkspace')}
        </Banner>
      )}
    </div>
  );
}
