// Lo que se hace desde Impuestos. Todo se puede deshacer desde el aviso, menos anular números perdidos.
import { useMemo } from 'react';
import { useCuadra } from '../../app/data/CuadraProvider';
import { useFields, useWorkspaceId } from '../../app/data/hooks';
import { useReversible } from '../../app/data/useReversible';
import type { Id, TaxIdValue, VoucherTarget } from '../../core';
import { useT } from '../../i18n';

export function useFixes() {
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const act = useReversible();
  const t = useT();
  const field = (useFields().data ?? []).find((f) => f.role === 'reference' && f.type === 'text' && f.active)?.id;
  return useMemo(() => {
    const reason = t('taxes.undo.reason');
    const back = async (target: VoucherTarget): Promise<(voucherId: Id) => Promise<unknown>> => {
      if (!('transactionId' in target) || field === undefined) return (id) => cuadra.vouchers.void(id, { reason });
      // En un movimiento el número vive en su campo: se devuelve lo que había.
      const before = (await cuadra.transactions.get(target.transactionId)).values[field] ?? null;
      return () => cuadra.transactions.update(target.transactionId, { values: { [field]: before } });
    };
    return {
      attach: (target: VoucherTarget, number: string) =>
        act(async () => {
          const undo = await back(target);
          const { value } = await cuadra.vouchers.attach(target, { number });
          return () => undo(value.id);
        }, { key: 'taxes.toast.voucher' }),
      attachEcf: (target: VoucherTarget, text: string) =>
        act(async () => {
          const undo = await back(target);
          const { value } = await cuadra.fiscal.saveEcf(ws, { text, target });
          return () => undo(value.id);
        }, { key: 'taxes.toast.voucher' }),
      none: (target: VoucherTarget) =>
        act(async () => {
          const { value } = await cuadra.vouchers.attach(target, { number: null });
          return () => cuadra.vouchers.void(value.id, { reason });
        }, { key: 'taxes.toast.none' }),
      taxId: (contactId: Id, taxId: string, accept: boolean) =>
        act(async () => {
          await cuadra.contacts.update(contactId, { taxId }, { acceptTaxId: accept });
          return () => cuadra.contacts.update(contactId, { taxId: null });
        }, { key: 'taxes.toast.taxId' }),
      ownTaxId: (taxId: TaxIdValue) =>
        act(async () => {
          await cuadra.fiscal.saveProfile(ws, { taxId });
          return () => cuadra.fiscal.saveProfile(ws, { taxId: null });
        }, { key: 'taxes.toast.taxId' }),
      toCost: (voucherId: Id, amountMinor: number) =>
        act(async () => {
          const before = (await cuadra.vouchers.get(voucherId)).vatToCostMinor;
          await cuadra.vouchers.update(voucherId, { vatToCostMinor: amountMinor });
          return () => cuadra.vouchers.update(voucherId, { vatToCostMinor: before });
        }, { key: 'taxes.toast.cost' }),
      modifies: (voucherId: Id, number: string) =>
        act(async () => {
          const before = (await cuadra.vouchers.get(voucherId)).modifies;
          await cuadra.vouchers.update(voucherId, { modifies: number });
          return () => cuadra.vouchers.update(voucherId, { modifies: before });
        }, { key: 'taxes.toast.modifies' }),
      confirm: (voucherId: Id) =>
        act(async () => {
          const before = (await cuadra.vouchers.get(voucherId)).extra.estimated;
          await cuadra.vouchers.update(voucherId, { extra: { estimated: undefined } });
          return () => cuadra.vouchers.update(voucherId, { extra: { estimated: before } });
        }, { key: 'taxes.toast.confirmed' }),
      type: (optionId: Id, types: { purchaseType?: number | null; incomeType?: number | null }, label: string) =>
        act(async () => {
          const before = (await cuadra.fiscal.categories(ws)).find((c) => c.optionId === optionId);
          await cuadra.fiscal.setCategory(optionId, types);
          return () => cuadra.fiscal.setCategory(optionId, { purchaseType: before?.purchaseType ?? null, incomeType: before?.incomeType ?? null });
        }, { key: 'taxes.toast.type', params: { label } }),
      voidUnused: (input: { from: string; to: string; date: string; code: number }) =>
        act(async () => {
          await cuadra.fiscal.voidUnused(ws, input);
          return () => Promise.resolve();
        }),
    };
  }, [cuadra, ws, act, t, field]);
}
export type Fixes = ReturnType<typeof useFixes>;
