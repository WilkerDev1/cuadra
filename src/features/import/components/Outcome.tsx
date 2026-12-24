import { Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCurrency, usePushToast, useWorkspaceId } from '../../../app/data/hooks';
import { useReversible } from '../../../app/data/useReversible';
import { useMoment } from '../../../app/moments';
import { entityPath } from '../../../app/registry/entities';
import { useGo } from '../../../app/registry/navigation';
import type { ImportResult } from '../../../core';
import { useT } from '../../../i18n';
import { Button, DoneMark, InOut, List, ListItem, Stamp } from '../../../ui';
import { linkExpected, type ExpectedPayment, type Linked } from '../logic';

export interface Brought {
  result: ImportResult;
  inMinor: number;
  outMinor: number;
  /** Lo que la revisión dijo que no entraba, también totales y líneas ilegibles. */
  leftOut: number;
  /** Pagos de lo que ya se esperaba: un fijo o una deuda. Se enlazan si se acepta. */
  expected: readonly ExpectedPayment[];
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
  const [linked, setLinked] = useState<Linked>(new Map());
  const { result, expected } = brought;
  const waiting = expected.filter((e) => !linked.has(e.transactionId));
  const play = useMoment('import_done', result.batchId, { spoken: true }) === 'play';
  const matches = result.check?.matches === true;
  const title = t('import.done.title', { n: result.imported });

  const undo = async () => {
    setBusy('undo');
    const done = await reversible(async () => {
      const paid = expected.filter((e) => e.match.as === 'schedule' && linked.has(e.transactionId));
      for (const { transactionId } of paid) {
        const action = linked.get(transactionId);
        if (action != null) await cuadra.schedules.undo(action);
      }
      await cuadra.batches.void(result.batchId);
      return async () => {
        await cuadra.batches.restore(result.batchId);
        // Anular el lote ya devolvió la deuda a su saldo, y restaurarlo la vuelve a abonar: solo faltan los fijos.
        const [error] = await linkExpected(cuadra, paid, new Map());
        if (error !== undefined) throw error;
      };
    }, { key: 'import.undone', params: { n: result.imported } });
    setBusy(null);
    if (done) onAgain();
  };
  // No hace falta otro «Deshacer»: el de lo traído deja el fijo pendiente y la deuda como estaba.
  const link = async () => {
    setBusy('link');
    const now: Linked = new Map(linked);
    const [error] = await linkExpected(cuadra, expected, now);
    setLinked(now);
    if (error === undefined) pushToast({ message: 'import.expected.done', params: { n: expected.length } });
    else pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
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
          {matches ? <p className="t-meta">{t('import.done.matches')}</p> : brought.leftOut > 0 ? <p className="t-meta">{t('import.done.skipped', { n: brought.leftOut })}</p> : null}
        </div>
      </div>
      <InOut inMinor={brought.inMinor} outMinor={brought.outMinor} currency={currency} />
      {waiting.length === 0 ? null : (
        <List>
          <ListItem
            title={t('import.expected', { n: waiting.length })}
            meta={[...new Set(waiting.map(({ match }) => (match.as === 'schedule' ? match.description : match.name)))].join(', ')}
            control={
              <Button size="sm" loading={busy === 'link'} disabled={busy === 'undo'} onClick={() => void link()}>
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
        {/* Deshacer a mitad de enlazar dejaría pagado un fijo sin su movimiento. */}
        <Button size="lg" icon={Undo2} loading={busy === 'undo'} disabled={busy === 'link'} onClick={() => void undo()}>
          {t('import.done.undo')}
        </Button>
        <Button size="lg" variant="ghost" disabled={busy !== null} onClick={onAgain}>
          {t('import.done.another')}
        </Button>
      </div>
    </section>
  );
}
