// Se añade una foto a algo ya anotado: si es de una factura electrónica y no tenía comprobante, se le pone. Con el mismo
// monto, al momento y con «Deshacer»; con otro, se dice y se deja a mano. Si la foto no trae factura no se dice nada.
import { useCallback } from 'react';
import { DEFAULT_CURRENCY } from '../../ui';
import { Money, type EcfReading, type Id, type Transaction } from '../../core';
import { getLocale } from '../../i18n/format';
import { useCuadra } from '../data/CuadraProvider';
import { usePushToast, useWorkspaceId } from '../data/hooks';
import { useReversible } from '../data/useReversible';
import { useGo } from '../registry/navigation';
import { backWithEcf, ecfInPhoto, knownPath } from './ecfPhoto';

export type Fit = 'known' | 'same' | 'other_amount' | null;

/** `null`: no hay nada que ofrecer, porque ya tiene comprobante o el papel va en el otro sentido. */
export function fitOf(tx: Pick<Transaction, 'kind' | 'status' | 'amountMinor'>, r: EcfReading, hasVoucher: boolean): Fit {
  if (tx.status !== 'active' || (tx.kind !== 'income' && tx.kind !== 'expense')) return null;
  if (r.known !== null) return 'known';
  if (hasVoucher || (r.kind !== tx.kind && !r.draft.warnings.includes('own_unknown'))) return null;
  return tx.amountMinor === r.amountMinor || tx.amountMinor === r.document.totalMinor ? 'same' : 'other_amount';
}

export function useBackMovement(): (transactionId: Id, files: readonly File[]) => Promise<void> {
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const run = useReversible();
  const pushToast = usePushToast();
  const go = useGo();
  return useCallback(
    async (transactionId, files) => {
      let reading: EcfReading | null = null;
      try {
        for (const file of files) if ((reading ??= await ecfInPhoto(cuadra, ws, file)) !== null) break;
      } catch {
        // La foto ya está puesta: si el QR no se dejó leer, no se pierde nada.
      }
      if (reading === null) return;
      const found = reading;
      const tx = await cuadra.transactions.get(transactionId);
      const vouchers = await cuadra.vouchers.list(ws, { target: { transactionId } });
      const number = found.draft.voucher;
      const fit = fitOf(tx, found, vouchers.length > 0);
      if (fit === null) return;
      if (fit === 'known') {
        const path = knownPath(ws, found.known!);
        // La misma foto otra vez en su mismo movimiento no es noticia.
        if (path === null || found.known?.ref?.id === transactionId) return;
        pushToast({ message: 'common.ecf.known', params: { number }, action: { label: 'common.ecf.see', run: () => go(path) } });
        return;
      }
      const contact = (await cuadra.fields.list(ws)).find((f) => f.role === 'contact' && f.active);
      const who = contact === undefined ? undefined : tx.values[contact.id];
      const put = () =>
        run(async () => (await backWithEcf(cuadra, transactionId, found, { contactId: who?.type === 'list' ? who.optionId : null, vatIsGuess: tx.taxes.length > 0 })).undo, {
          key: 'common.ecf.put', params: { number },
        });
      if (fit === 'same') await put();
      else pushToast({ message: 'common.ecf.other', params: { number, amount: Money.format(found.amountMinor, { locale: getLocale(), currency: DEFAULT_CURRENCY }) }, tone: 'warn', action: { label: 'common.ecf.putAnyway', run: () => void put() } });
    },
    [cuadra, ws, run, pushToast, go],
  );
}
