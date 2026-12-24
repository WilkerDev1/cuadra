// Al pagar por transferencia se ofrece el impuesto como línea aparte, con la tasa de la fecha del pago.
import { useState } from 'react';
import { useAuth } from '../../../app/data/auth';
import { useWorkspaceSetting } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { transferTax, type AccountWithBalance, type Cuadra, type Field, type FieldOption, type Minor, type TxDraft } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { Switch } from '../../../ui';
import { useCurrency, useSignedAmount } from '../hooks';
import type { EntryState } from '../logic/entry';

const percent = (bp: number) => (bp / 100).toFixed(2);

export function useTransferTax(i: { enabled: boolean; state: EntryState; minor: Minor | null; fields: ReadonlyArray<Field & { options: FieldOption[] }>; account: AccountWithBalance | undefined }) {
  const t = useT('capture');
  const money = useSignedAmount();
  const dominican = useCurrency().code === 'DOP';
  const [usual, setUsual] = useWorkspaceSetting('capture.transferTax');
  // Con el aparato prestado, lo que se marque vale para lo que se anota y no cambia la costumbre de quien lo presta.
  const lent = useAuth().lent !== null;
  const [own, setOwn] = useState<'ask' | 'on'>();
  const mode = own ?? usual;
  const choose = (on: boolean) => {
    const next = on ? 'on' : 'ask';
    if (lent) setOwn(next);
    else void setUsual(next);
  };
  const method = i.fields.find((f) => f.role === 'payment_method');
  const picked = method === undefined ? undefined : i.state.values[method.id];
  const byTransfer = picked?.type === 'list' && method?.options.find((o) => o.id === picked.optionId)?.key === 'transferencia';
  const fromBank = i.account?.type === 'bank' || i.account?.type === 'savings';
  const tax = i.enabled && dominican && byTransfer && fromBank && i.state.kind === 'expense' && i.minor !== null && mode !== 'off' ? transferTax({ kind: 'third_party', amountMinor: i.minor, date: i.state.date }) : null;
  const shown = tax !== null && tax.amountMinor > 0;
  const label = shown ? t('transferTax.line', { rate: percent(tax.rateBp) }) : '';
  const write = (c: Pick<Cuadra, 'transferTax'>, d: TxDraft) => c.transferTax.pay(d, { description: label });
  const pay = useCuadraMutation(write, {
    successToast: (r) => ({ key: 'capture.toast.saved', params: { amount: money(r.payment.amountMinor + (r.tax?.amountMinor ?? 0), 'expense'), account: i.account?.name ?? '' } }),
    undo: async (c, r) => {
      if (r.tax !== null) await c.transactions.void(r.tax.id, tGlobal('capture.undoReason'));
      await c.transactions.void(r.payment.id, tGlobal('capture.undoReason'));
    },
    errorToast: false,
  });
  return {
    /** Se anota con su impuesto. */
    on: shown && mode === 'on',
    busy: pay.isPending,
    /** Todavía no se sabe si la persona lo quiere puesto. */
    loading: mode === undefined,
    pay: pay.mutateAsync,
    /** El mismo pago, para quien lo guarda junto a su papel. */
    write,
    view: shown ? <Switch label={label} description={money(tax.amountMinor)} checked={mode === 'on'} onChange={choose} /> : null,
  };
}
