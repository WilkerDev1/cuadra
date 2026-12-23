import { Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCurrency, usePushToast, useWorkspaceId } from '../../../app/data/hooks';
import { useReversible } from '../../../app/data/useReversible';
import { useMoment } from '../../../app/moments';
import { entityPath } from '../../../app/registry/entities';
import { useGo } from '../../../app/registry/navigation';
import type { ExpectedMatch, Id, ImportResult } from '../../../core';
import { useT } from '../../../i18n';
import { Button, DoneMark, InOut, List, ListItem, Stamp } from '../../../ui';

export interface Brought {
  result: ImportResult;
  inMinor: number;
  outMinor: number;
  /** Pagos de lo que ya se esperaba: un fijo o una deuda. Se enlazan si se acepta. */
  expected: ReadonlyArray<{ transactionId: Id; match: ExpectedMatch }>;
}

/** Cómo terminó. El sello solo sale si el archivo y el libro suman lo mismo. */
export function Outcome({ brought, onAgain }: { brought: Brought; onAgain: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const reversible = useReversible();
  const pushToast = usePushToast();
  const [busy, setBusy] = useState<'undo' | 'link' | null>(null);
  const [linked, setLinked] = useState(false);
  const { result, expected } = brought;
  const play = useMoment('import_done', result.batchId, { spoken: true }) === 'play';
  const matches = result.check?.matches === true;
  const title = t('import.done.title', { n: result.imported });

  const undo = async () => {
    setBusy('undo');
    const done = await reversible(async () => {
      await cuadra.batches.void(result.batchId);
      return () => cuadra.batches.restore(result.batchId);
    }, { key: 'import.undone', params: { n: result.imported } });
    setBusy(null);
    if (done) onAgain();
  };
  // No hace falta otro «Deshacer»: al deshacer lo traído, el fijo vuelve a estar pendiente y la deuda, como estaba.
  const link = async () => {
    setBusy('link');
    try {
      for (const { transactionId, match } of expected) {
        if (match.as === 'schedule') await cuadra.schedules.link(match.scheduleId, match.dueDate, transactionId);
        else await cuadra.debts.addPayment(match.debtId, { transactionId });
      }
      setLinked(true);
      pushToast({ message: 'import.expected.done', params: { n: expected.length } });
    } catch (error) {
      pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    }
    setBusy(null);
  };

  return (
    <section className="imp-done" aria-label={title}>
      <div className="imp-done__head">
        {matches ? <Stamp play={play} delay={350} size="4rem" label={t('import.done.matches')} /> : <DoneMark play={play} size="4rem" />}
        <div>
          <h2 className="t-headline" tabIndex={-1} ref={(el) => el?.focus({ preventScroll: true })}>
            {title}
          </h2>
          {matches ? <p className="t-meta">{t('import.done.matches')}</p> : result.skipped > 0 ? <p className="t-meta">{t('import.done.skipped', { n: result.skipped })}</p> : null}
        </div>
      </div>
      <InOut inMinor={brought.inMinor} outMinor={brought.outMinor} currency={currency} />
      {expected.length === 0 || linked ? null : (
        <List>
          <ListItem
            title={t('import.expected', { n: expected.length })}
            meta={[...new Set(expected.map(({ match }) => (match.as === 'schedule' ? match.description : match.name)))].join(', ')}
            control={
              <Button size="sm" loading={busy === 'link'} onClick={() => void link()}>
                {t('import.expected.link')}
              </Button>
            }
          />
        </List>
      )}
      <div className="imp-done__actions">
        <Button variant="primary" size="lg" onClick={() => go(entityPath(ws, 'batch', result.batchId) ?? `/e/${ws}/movimientos`)}>
          {t('import.done.open')}
        </Button>
        <Button size="lg" icon={Undo2} loading={busy === 'undo'} onClick={() => void undo()}>
          {t('import.done.undo')}
        </Button>
        <Button size="lg" variant="ghost" onClick={onAgain}>
          {t('import.done.another')}
        </Button>
      </div>
    </section>
  );
}
