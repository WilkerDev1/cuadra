// Piezas comunes de una fila de libro: meta, monto y acciones.
import { Ban, Copy, Pencil, RotateCcw } from 'lucide-react';
import type { Account, Currency, Field, Id, TransactionRow } from '../../../core';
import { fieldValueText, type ChangeContext } from '../../../app/data/changes';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { AmountText, type RowAction } from '../../../ui';
import { padSeq } from '../logic/days';

export interface RowCtx {
  accounts: readonly Account[];
  fields: readonly Field[];
  currency: Currency;
  /** Listado de una sola cuenta: no se repite la cuenta y hay saldo corrido. */
  singleAccount: boolean;
}

export function accountName(accounts: readonly Account[], id: Id): string {
  return accounts.find((a) => a.id === id)?.name ?? '—';
}

/** Primer campo de lista con rol categoría que tenga valor. */
export function categoryOf(row: TransactionRow, fields: readonly Field[]): string | null {
  const cat = fields.find((f) => f.role === 'category' && row.values[f.id] !== undefined);
  if (cat === undefined) return null;
  const v = row.values[cat.id];
  if (v?.type !== 'list') return null;
  return cat.options.find((o) => o.id === v.optionId)?.label ?? null;
}

export function useRowText() {
  const t = useT();
  return {
    title: (row: TransactionRow) => (row.description.trim() === '' ? t(`ledger.kind.${row.kind}`) : row.description),
    meta: (row: TransactionRow, ctx: RowCtx) => {
      const parts: string[] = [];
      if (row.kind === 'transfer' && row.counterpart !== null) {
        const from = row.direction === 'out' ? row.accountId : row.counterpart.accountId;
        const to = row.direction === 'out' ? row.counterpart.accountId : row.accountId;
        parts.push(`${accountName(ctx.accounts, from)} → ${accountName(ctx.accounts, to)}`);
      } else {
        if (row.kind === 'opening') parts.push(t('ledger.kind.opening'));
        const cat = categoryOf(row, ctx.fields);
        if (cat !== null) parts.push(cat);
        if (!ctx.singleAccount) parts.push(accountName(ctx.accounts, row.accountId));
      }
      parts.push(t('ledger.seq', { seq: padSeq(row.seq) }));
      return parts.join(' · ');
    },
  };
}

export function RowAmount({ row, currency, size = 'row', notation = 'sign' }: { row: TransactionRow; currency: Currency; size?: 'row' | 'table'; notation?: 'sign' | 'columns' }) {
  const kind = row.kind === 'opening' ? undefined : row.kind;
  const minor = row.kind === 'opening' ? (row.direction === 'out' ? -row.amountMinor : row.amountMinor) : row.amountMinor;
  return (
    <AmountText
      minor={minor}
      currency={currency}
      size={size}
      notation={notation}
      voided={row.status === 'voided'}
      {...(kind === undefined ? { neutral: true } : { kind })}
    />
  );
}

export function fieldText(row: TransactionRow, field: Field, ctx: ChangeContext): string | null {
  return fieldValueText(row.values[field.id], field, ctx);
}

/** Acciones de una fila (deslizar, ⋯): Editar, Duplicar, Anular o Restaurar. */
export function useRowActions(onVoid: (row: TransactionRow) => void) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const restore = useCuadraMutation((c, id: Id) => c.transactions.restore(id), { successToast: 'ledger.toast.restored' });
  return (row: TransactionRow): RowAction[] => {
    const list: RowAction[] = [];
    if (row.status === 'voided') {
      list.push({ id: 'restore', label: t('ledger.action.restoreOne'), icon: RotateCcw, onSelect: () => restore.mutate(row.id) });
      return list;
    }
    if (row.kind !== 'opening') {
      list.push({ id: 'edit', label: t('ledger.action.editOne'), icon: Pencil, onSelect: () => go(`/e/${ws}/nuevo?editar=${row.id}`) });
      list.push({ id: 'dup', label: t('ledger.action.duplicate'), icon: Copy, onSelect: () => go(`/e/${ws}/nuevo?desde=${row.id}`) });
    }
    list.push({ id: 'void', label: t('ledger.action.voidOne'), icon: Ban, tone: 'danger', onSelect: () => onVoid(row) });
    return list;
  };
}
