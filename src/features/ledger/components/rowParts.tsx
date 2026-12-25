// Lo que dice una fila de movimientos, igual en la lista y en la tabla, y lo que se puede hacer con ella.
import { Ban, Copy, Pencil, RotateCcw } from 'lucide-react';
import type { Account, Currency, Field, Id, TransactionRow } from '../../../core';
import { fieldValueText, type ChangeContext } from '../../../app/data/changes';
import { categoryIn } from '../../../app/data/categories';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { AmountText, type RowAction } from '../../../ui';
import type { RowItem } from '../logic/days';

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

/** El nombre de su categoría, si la tiene. */
export const categoryOf = (row: TransactionRow, fields: readonly Field[]): string | null => categoryIn(row.values, fields)?.label ?? null;

/** ¿El concepto ya lo dice? «Compra de mercancía — Granos y Más» no necesita debajo «Compra de mercancía». */
const says = (title: string, what: string): boolean => title.toLocaleLowerCase().includes(what.toLocaleLowerCase());

export function useRowText() {
  const t = useT();
  const route = (row: TransactionRow, ctx: RowCtx): string | null => {
    if (row.kind !== 'transfer' || row.counterpart === null) return null;
    const [from, to] = row.direction === 'out' ? [row.accountId, row.counterpart.accountId] : [row.counterpart.accountId, row.accountId];
    return `${accountName(ctx.accounts, from)} → ${accountName(ctx.accounts, to)}`;
  };
  const title = (row: TransactionRow) => (row.description.trim() === '' ? t(`ledger.kind.${row.kind}`) : row.description);
  return {
    title,
    /** La cuenta, o de cuál a cuál. */
    accounts: (row: TransactionRow, ctx: RowCtx) => route(row, ctx) ?? accountName(ctx.accounts, row.accountId),
    /** Bajo el concepto: categoría y cuenta. */
    meta: (item: RowItem, ctx: RowCtx): Array<string | null> => {
      const { row, parts } = item;
      const way = route(row, ctx);
      if (way !== null) return [title(row).includes(way) ? null : way];
      const what = parts !== undefined ? t('ledger.parts.count', { n: parts.length }) : row.kind === 'opening' && row.description.trim() !== '' ? t('ledger.kind.opening') : categoryOf(row, ctx.fields);
      return [what === null || says(title(row), what) ? null : what, ctx.singleAccount ? null : accountName(ctx.accounts, row.accountId)];
    },
    /** Junto al concepto en la tabla, si no hay columna que lo diga ni lo dice el concepto. */
    sub: (row: TransactionRow, ctx: RowCtx): string => {
      const way = ctx.singleAccount ? route(row, ctx) : null;
      return way === null || title(row).includes(way) ? '' : way;
    },
  };
}

export function RowAmount({ row, currency, size = 'row', symbol = true }: { row: TransactionRow; currency: Currency; size?: 'row' | 'table'; symbol?: boolean }) {
  return (
    <AmountText
      minor={row.kind === 'opening' && row.direction === 'out' ? -row.amountMinor : row.amountMinor}
      currency={currency}
      size={size}
      symbol={symbol}
      voided={row.status === 'voided'}
      {...(row.kind === 'opening' ? { neutral: true } : { kind: row.kind })}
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
