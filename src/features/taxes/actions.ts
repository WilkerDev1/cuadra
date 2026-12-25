// Lo que se hace desde Impuestos. Todo se puede deshacer desde el aviso, menos anular números perdidos.
import { useMemo } from 'react';
import { useCuadra } from '../../app/data/CuadraProvider';
import { useFields, useWorkspaceId } from '../../app/data/hooks';
import { useReversible, type Undo } from '../../app/data/useReversible';
import type { Cuadra, Id, Minor, MonthObligation, TaxIdValue, TaxInput, VoucherExtra, VoucherTarget } from '../../core';
import { useT } from '../../i18n';

export interface ForeignInput {
  foreign: NonNullable<VoucherExtra['foreign']>;
  /** El número fiscal de fuera, que es de la persona y no del papel. `null`: se deja como está. */
  taxId: { contactId: Id; value: string } | null;
}
export interface PaperInput {
  taxes?: { id: Id; next: TaxInput[]; before: TaxInput[] };
  voucher?: { id: Id; next: { tipMinor?: Minor; selectiveMinor?: Minor; otherTaxesMinor?: Minor; extra?: { withholdingBox: number } } };
  foreign?: ForeignInput & { voucherId: Id };
}

async function saveForeign(cuadra: Cuadra, voucherId: Id, { foreign, taxId }: ForeignInput): Promise<Undo> {
  const before = (await cuadra.vouchers.get(voucherId)).extra.foreign;
  await cuadra.vouchers.update(voucherId, { extra: { foreign } });
  if (taxId === null) return () => cuadra.vouchers.update(voucherId, { extra: { foreign: before } });
  const was: TaxIdValue | null = (await cuadra.contacts.get(taxId.contactId)).taxId;
  await cuadra.contacts.update(taxId.contactId, { taxId: { kind: 'passport', value: taxId.value } });
  return async () => {
    await cuadra.contacts.update(taxId.contactId, { taxId: was }, { acceptTaxId: true });
    await cuadra.vouchers.update(voucherId, { extra: { foreign: before } });
  };
}

/** Devuelve el número como estaba: en un movimiento vive en su campo; en lo demás, se anula lo que se puso. */
async function numberUndo(cuadra: Cuadra, target: VoucherTarget, field: Id | undefined, reason: string): Promise<(voucherId: Id) => Promise<unknown>> {
  if (!('transactionId' in target) || field === undefined) return (id) => cuadra.vouchers.void(id, { reason });
  const before = (await cuadra.transactions.get(target.transactionId)).values[field] ?? null;
  return () => cuadra.transactions.update(target.transactionId, { values: { [field]: before } });
}

/** Pone el número. `repeated`: ese comprobante ya está en otro movimiento. */
export async function attachNumberUndoable(cuadra: Cuadra, target: VoucherTarget, number: string, field: Id | undefined, reason: string): Promise<{ undo: Undo; repeated: boolean }> {
  const back = await numberUndo(cuadra, target, field, reason);
  const { value, warnings } = await cuadra.vouchers.attach(target, { number });
  return { undo: () => back(value.id), repeated: warnings.some((w) => w.code === 'voucher_repeated') };
}

/** El comprobante electrónico pone el número y, al movimiento que no llevaba ningún impuesto, los suyos: se quitan los dos. */
export async function attachEcfUndoable(cuadra: Cuadra, ws: Id, target: VoucherTarget, text: string, field: Id | undefined, reason: string): Promise<Undo> {
  const number = await numberUndo(cuadra, target, field, reason);
  const txId = 'transactionId' in target ? target.transactionId : null;
  const bare = txId !== null && (await cuadra.transactions.get(txId)).taxes.length === 0;
  const { value } = await cuadra.fiscal.saveEcf(ws, { text, target });
  const added = bare && (await cuadra.transactions.get(txId!)).taxes.length > 0;
  return async () => {
    await number(value.id);
    if (added) await cuadra.transactions.update(txId!, { taxes: [] });
  };
}

/** Deshacer devuelve el número fiscal que la persona tenía, aunque no cumpla la regla: ya estaba así. */
export async function taxIdUndoable(cuadra: Cuadra, contactId: Id, taxId: string, accept: boolean): Promise<Undo> {
  const before = (await cuadra.contacts.get(contactId)).taxId;
  await cuadra.contacts.update(contactId, { taxId }, { acceptTaxId: accept });
  return () => cuadra.contacts.update(contactId, { taxId: before }, { acceptTaxId: true });
}

/** «No me toca este mes»: la hoja vacía que no se presenta queda hecha, y se puede deshacer. */
export function useSkip() {
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const act = useReversible();
  const t = useT();
  return ({ key, period }: Pick<MonthObligation, 'key' | 'period'>) =>
    act(async () => {
      const { value } = await cuadra.fiscal.file(ws, { obligation: key, period, status: 'not_applicable' });
      return () => cuadra.fiscal.unfile(value.id, t('taxes.undo.reason'));
    }, { key: 'taxes.toast.skipped', params: { name: t(`fiscal.obligation.${key}`) } });
}

export function useFixes() {
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const act = useReversible();
  const t = useT();
  const field = (useFields().data ?? []).find((f) => f.role === 'reference' && f.type === 'text' && f.active)?.id;
  return useMemo(() => {
    const reason = t('taxes.undo.reason');
    return {
      attach: (target: VoucherTarget, number: string) => {
        // `act` lee el aviso después de guardar: ahí ya se sabe si el número estaba en otro.
        const toast = { key: 'taxes.toast.voucher' };
        return act(async () => {
          const { undo, repeated } = await attachNumberUndoable(cuadra, target, number, field, reason);
          if (repeated) toast.key = 'taxes.toast.voucherRepeated';
          return undo;
        }, toast);
      },
      attachEcf: (target: VoucherTarget, text: string) =>
        act(async () => attachEcfUndoable(cuadra, ws, target, text, field, reason), { key: 'taxes.toast.voucher' }),
      none: (target: VoucherTarget) =>
        act(async () => {
          const { value } = await cuadra.vouchers.attach(target, { number: null });
          return () => cuadra.vouchers.void(value.id, { reason });
        }, { key: 'taxes.toast.none' }),
      taxId: (contactId: Id, taxId: string, accept: boolean) =>
        act(async () => taxIdUndoable(cuadra, contactId, taxId, accept), { key: 'taxes.toast.taxId' }),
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
      box: (voucherId: Id, box: number) =>
        act(async () => {
          const before = (await cuadra.vouchers.get(voucherId)).extra.withholdingBox;
          await cuadra.vouchers.update(voucherId, { extra: { withholdingBox: box } });
          return () => cuadra.vouchers.update(voucherId, { extra: { withholdingBox: before } });
        }, { key: 'taxes.toast.box' }),
      foreign: (voucherId: Id, input: ForeignInput) =>
        act(async () => saveForeign(cuadra, voucherId, input), { key: 'taxes.toast.foreign' }),
      card: (month: string, minor: Minor) =>
        act(async () => {
          const { value: before } = await cuadra.fiscal.setCardWithheld(ws, month, minor);
          return () => cuadra.fiscal.setCardWithheld(ws, month, before);
        }, { key: 'taxes.toast.card' }),
      /** Lo que dice el papel de un movimiento, de una vez y con un solo «Deshacer». */
      paper: (input: PaperInput) =>
        act(async () => {
          const undo: Array<() => Promise<unknown>> = [];
          if (input.taxes !== undefined) {
            const { id, next, before } = input.taxes;
            await cuadra.transactions.update(id, { taxes: next });
            undo.push(() => cuadra.transactions.update(id, { taxes: before }));
          }
          if (input.voucher !== undefined) {
            const { id, next } = input.voucher;
            const was = await cuadra.vouchers.get(id);
            await cuadra.vouchers.update(id, next);
            undo.push(() =>
              cuadra.vouchers.update(id, {
                ...(next.tipMinor === undefined ? {} : { tipMinor: was.tipMinor }),
                ...(next.selectiveMinor === undefined ? {} : { selectiveMinor: was.selectiveMinor }),
                ...(next.otherTaxesMinor === undefined ? {} : { otherTaxesMinor: was.otherTaxesMinor }),
                ...(next.extra === undefined ? {} : { extra: { withholdingBox: was.extra.withholdingBox } }),
              }),
            );
          }
          if (input.foreign !== undefined) undo.push(await saveForeign(cuadra, input.foreign.voucherId, input.foreign));
          return async () => {
            for (const back of undo.toReversed()) await back();
          };
        }, { key: 'taxes.toast.paper' }),
      /** El mismo papel respalda todos: se anota una vez. */
      unite: (voucherId: Id, targets: VoucherTarget[]) =>
        act(async () => {
          await cuadra.vouchers.link(voucherId, targets);
          return () => cuadra.vouchers.unlink(voucherId, targets);
        }, { key: 'taxes.toast.united' }),
      renumber: (transactionId: Id, number: string) =>
        act(async () => {
          const before = (await cuadra.transactions.get(transactionId)).values[field!] ?? null;
          await cuadra.transactions.update(transactionId, { values: { [field!]: { type: 'text', value: number } } });
          return () => cuadra.transactions.update(transactionId, { values: { [field!]: before } });
        }, { key: 'taxes.toast.renumbered' }),
      voidUnused: (input: { from: string; to: string; date: string; code: number }) =>
        act(async () => {
          await cuadra.fiscal.voidUnused(ws, input);
          return () => Promise.resolve();
        }),
    };
  }, [cuadra, ws, act, t, field]);
}
export type Fixes = ReturnType<typeof useFixes>;
