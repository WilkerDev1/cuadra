// Anular, igual desde la lista y desde la ficha: al momento y con «Deshacer». Si eso cambia algo ya contado o cobrado, se
// pregunta antes; si no se puede, se dice por qué y a dónde ir.
import { useState, type ReactNode } from 'react';
import type { EntityRef, Id } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { usePushToast, useWorkspaceId } from '../../../app/data/hooks';
import { useReversible } from '../../../app/data/useReversible';
import { entityPath } from '../../../app/registry/entities';
import { useGo } from '../../../app/registry/navigation';
import { entityKindOf } from '../../../app/record/relations';
import { useT } from '../../../i18n';
import { formatPeriod } from '../../../i18n/format';
import { Dialog } from '../../../ui';
import { noticesOf, voidConsequence, type Notice } from '../logic/detail';

type Asking = { id: Id; label: string } & ({ notice: Notice } | { why: 'count' | 'invoice'; name: string });

/** Lo que impide algo y su ficha, si ya tiene una donde abrirse. */
export function useNoticeText() {
  const t = useT();
  const ws = useWorkspaceId();
  return (n: Notice): { text: string; go: { label: string; to: string } | null } => {
    const kind = n.ref === null ? null : entityKindOf(n.ref as EntityRef);
    const to = kind === null || n.ref === null ? null : entityPath(ws, kind, n.ref.id);
    const text = n.paperMonth === undefined ? t(`ledger.lock.${n.code}`) : t('ledger.lock.paper', { month: formatPeriod(`${n.paperMonth}-01`, 'month') });
    return { text, go: to === null || kind === null ? null : { label: t(`ledger.lock.open.${kind}`), to } };
  };
}

export function useVoid(): { askVoid: (target: { id: Id; label: string }) => Promise<void>; voidDialog: ReactNode } {
  const t = useT();
  const cuadra = useCuadra();
  const run = useReversible();
  const go = useGo();
  const pushToast = usePushToast();
  const noticeText = useNoticeText();
  const [asking, setAsking] = useState<Asking | null>(null);
  const voidNow = (id: Id) =>
    run(
      async () => {
        await cuadra.transactions.void(id);
        return () => cuadra.transactions.restore(id);
      },
      { key: 'ledger.toast.voided' },
    );
  const askVoid = async (target: { id: Id; label: string }) => {
    try {
      const { locks, related } = await cuadra.relations.of({ type: 'movement', id: target.id });
      const notice = noticesOf(locks.filter((l) => l.op === 'void'))[0];
      if (notice !== undefined) return setAsking({ ...target, notice });
      const why = voidConsequence(related);
      if (why !== null) return setAsking({ ...target, why: why.key, name: why.related.number === null ? why.related.label : t('common.related.number', { n: why.related.number }) });
      await voidNow(target.id);
    } catch (error) {
      pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    }
  };
  const close = () => setAsking(null);
  const said = asking !== null && 'notice' in asking ? noticeText(asking.notice) : null;
  const voidDialog = (
    <Dialog
      open={asking !== null}
      onClose={close}
      title={t(said === null ? 'ledger.void.title' : 'ledger.void.blocked')}
      description={said !== null ? said.text : asking !== null && 'why' in asking ? t(`ledger.void.why.${asking.why}`, { name: asking.name }) : ''}
      {...(said !== null && said.go === null
        ? { variant: 'info' as const }
        : {
            variant: said === null ? ('destructive' as const) : ('confirm' as const),
            confirmLabel: said?.go?.label ?? t('ledger.void.confirm'),
            onConfirm: () => {
              const now = asking;
              close();
              if (said?.go != null) go(said.go.to);
              else if (now !== null) void voidNow(now.id);
            },
          })}
    />
  );
  return { askVoid, voidDialog };
}
