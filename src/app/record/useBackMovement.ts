// Se añade una foto o un PDF a algo ya anotado: si es de una factura electrónica y no tenía comprobante, se le pone. Con el
// mismo monto, al momento y con «Deshacer»; con otro, se dice y se deja a mano. Si el papel no trae factura no se dice nada.
import { useCallback } from 'react';
import { DEFAULT_CURRENCY } from '../../ui';
import { isDomainError, Money, paperFits, type EcfReading, type Id, type Minor, type Transaction } from '../../core';
import { useT } from '../../i18n';
import { getLocale } from '../../i18n/format';
import { useCuadra } from '../data/CuadraProvider';
import { errorMessage } from '../data/errorMessage';
import { usePushToast, useWorkspaceId } from '../data/hooks';
import { useReversible } from '../data/useReversible';
import { useGo } from '../registry/navigation';
import { useToday } from '../state/day';
import { backWithEcf, ecfInPaper, knownPath } from './ecfPhoto';
import { atOnce } from './withPaper';

export type Fit = 'known' | 'same' | 'other_amount' | null;

/**
 * `null`: no hay nada que ofrecer, porque ya tiene comprobante o el papel va en el otro sentido. En una compra dividida el
 * papel es del total del recibo (`splitMinor`).
 */
export function fitOf(tx: Pick<Transaction, 'kind' | 'status' | 'amountMinor'>, r: EcfReading, hasVoucher: boolean, splitMinor: Minor | null = null): Fit {
  if (tx.status !== 'active' || (tx.kind !== 'income' && tx.kind !== 'expense')) return null;
  if (r.known !== null) return 'known';
  if (hasVoucher || !paperFits(r, tx.kind)) return null;
  const amount = splitMinor ?? tx.amountMinor;
  return amount === r.amountMinor || amount === r.document.totalMinor ? 'same' : 'other_amount';
}

/** `group`: con qué se anotó, si el QR llega después de guardar. La factura se suma y el mismo «Deshacer» se la lleva. */
export function useBackMovement(): (transactionId: Id, files: readonly File[], group?: Id) => Promise<void> {
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const run = useReversible();
  const pushToast = usePushToast();
  const go = useGo();
  const t = useT();
  const today = useToday();
  return useCallback(
    async (transactionId, files, group) => {
      let reading: EcfReading | null = null;
      try {
        for (const file of files) if ((reading ??= await ecfInPaper(cuadra, ws, file, today)) !== null) break;
      } catch (error) {
        // El papel ya está puesto: si el QR no se dejó leer, no se pierde nada. Dos facturas en él sí conviene decirlas.
        if (isDomainError(error) && String(error.details?.['reason']).startsWith('several')) pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
      }
      if (reading === null) return;
      const found = reading;
      const tx = await cuadra.transactions.get(transactionId);
      const vouchers = await cuadra.vouchers.list(ws, { target: { transactionId } });
      const number = found.draft.voucher;
      const fit = fitOf(tx, found, vouchers.length > 0, (await cuadra.transactions.splitOf(transactionId))?.totalMinor ?? null);
      if (fit === null) return;
      if (fit === 'known') {
        const path = knownPath(ws, found.known!);
        // La misma foto otra vez en su mismo movimiento no es noticia.
        if (path === null || found.known?.ref?.id === transactionId) return;
        pushToast({ message: 'common.ecf.known', params: { number }, action: { label: 'common.ecf.see', run: () => go(path) } });
        return;
      }
      const fields = await cuadra.fields.list(ws);
      const contact = fields.find((f) => f.role === 'contact' && f.active);
      const who = contact === undefined ? undefined : tx.values[contact.id];
      const reference = fields.find((f) => f.role === 'reference' && f.type === 'text' && f.active);
      const written = reference === undefined ? undefined : tx.values[reference.id];
      const back = (c: Parameters<typeof backWithEcf>[0]) => backWithEcf(c, transactionId, found, { contactId: who?.type === 'list' ? who.optionId : null, vatIsGuess: tx.taxes.length > 0 });
      const put = () =>
        run(
          async () => {
            const { undo } = group === undefined ? await back(cuadra) : (await atOnce(cuadra, ws, back, group)).value.result;
            return () => undo(cuadra);
          },
          { key: 'common.ecf.put', params: { number } },
        );
      const putAnyway = { label: 'common.ecf.putAnyway', run: () => void put() };
      // Ahí hay escrito otra cosa («Cheque 4411»): no se pisa sin preguntar.
      if (written?.type === 'text' && written.value.trim() !== '' && written.value.trim().toUpperCase() !== number) pushToast({ message: 'common.ecf.taken', params: { number, value: written.value }, tone: 'warn', action: putAnyway });
      else if (fit === 'same') await put();
      else pushToast({ message: 'common.ecf.other', params: { number, amount: Money.format(found.amountMinor, { locale: getLocale(), currency: DEFAULT_CURRENCY }) }, tone: 'warn', action: putAnyway });
    },
    [cuadra, ws, run, pushToast, go, t, today],
  );
}
