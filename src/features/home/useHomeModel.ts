// Derivados del panel que comparten escritorio y móvil: enlaces, lo que pide atención y la categoría para las filas.
import { useMemo } from 'react';
import { attentionLines, type AttentionLine } from '../../app/data/attention';
import { useAttention, useFields, useSpaceProfile, useWorkspaceId } from '../../app/data/hooks';
import { useDestinations } from '../../app/registry/hooks';
import { resolveTo } from '../../app/registry/links';
import { groupFilter, monthRange, type DateRange, type Field, type GroupBy, type Id, type TxFilter } from '../../core';
import { movementsHref } from './logic/links';

export interface HomeLinks {
  movements: (filter?: TxFilter) => string;
  account: (id: Id) => string;
  tx: (id: Id) => string;
  month: (key: string) => string;
  /** `kind`: solo entradas o solo salidas (lo que mide el reparto), así la suma de la lista es la de la barra. */
  group: (groupBy: GroupBy, key: string | null, period: DateRange, kind?: 'income' | 'expense') => string;
  record: string;
}

export function useHomeLinks(): HomeLinks {
  const ws = useWorkspaceId();
  const { rules } = useSpaceProfile();
  const fields = useFields({ includeInactive: true });
  return useMemo(() => {
    const fieldType = (id: Id) => fields.data?.find((f) => f.id === id)?.type;
    return {
      movements: (filter = {}) => movementsHref(ws, filter),
      account: (id) => movementsHref(ws, { accountIds: [id] }),
      tx: (id) => `/e/${ws}/movimientos/${id}`,
      month: (key) => movementsHref(ws, { period: monthRange(key, rules), kinds: ['income', 'expense'] }),
      group: (groupBy, key, period, kind) => {
        const ft = groupBy.by === 'field' ? fieldType(groupBy.fieldId) : undefined;
        const base: TxFilter = kind === undefined ? { period } : { period, kinds: [kind] };
        return movementsHref(ws, groupFilter(base, groupBy, key, ft === undefined ? {} : { fieldType: ft }));
      },
      record: `/e/${ws}/nuevo?tipo=entrada`,
    };
  }, [ws, fields.data, rules]);
}

/** El campo de categoría (rol), o la primera lista activa: da la meta de las filas recientes. */
export function useCategoryField(): Field | null {
  const fields = useFields({ includeInactive: true });
  return useMemo(() => {
    const lists = (fields.data ?? []).filter((f) => f.type === 'list');
    return lists.find((f) => f.role === 'category') ?? lists.find((f) => f.active) ?? null;
  }, [fields.data]);
}

/**
 * Lo que pide atención, listo para pintar. `undefined`: aún se está leyendo; Inicio espera por ella la primera vez, para no
 * empujar lo de abajo al llegar. Si falla, Inicio sale sin ella.
 */
export function useAttentionLines(): AttentionLine[] | undefined {
  const ws = useWorkspaceId();
  const destinations = useDestinations();
  const { data, isError } = useAttention();
  return useMemo(() => {
    if (data === undefined) return isError ? [] : undefined;
    return attentionLines(ws, data, (id) => {
      const d = destinations.find((x) => x.id === id);
      return d === undefined ? undefined : resolveTo('workspace', d.landing.to, ws);
    });
  }, [data, isError, destinations, ws]);
}
