// Reabrir una conciliación, igual desde ella y desde un movimiento suyo: se dice antes si no se puede, y se deshace.
import { reopenBlock, type Id, type ReopenBlock } from '../../core';
import { useCuadra } from './CuadraProvider';
import { queryDefs } from './queryDefs';
import { useCuadraQuery } from './useCuadraQuery';
import { useReversible } from './useReversible';

/**
 * `block`: por qué no se puede, `null` si se puede y `undefined` mientras no se sabe. Una transferencia puede estar
 * conciliada en cualquiera de sus dos cuentas: `accountIds` lleva las dos.
 */
export function useReopenStatement(workspaceId: Id, id: Id | null, accountIds: readonly [Id, (Id | undefined)?]): { block: ReopenBlock | null | undefined; reopen: () => Promise<boolean> } {
  const cuadra = useCuadra();
  const reversible = useReversible();
  const [one, other] = accountIds;
  const own = useCuadraQuery({ ...queryDefs.statements(workspaceId, one), enabled: id !== null }).data;
  const across = useCuadraQuery({ ...queryDefs.statements(workspaceId, other ?? one), enabled: id !== null && other !== undefined }).data;
  const history = [own, across].find((h) => h?.some((s) => s.statement.id === id));
  return {
    block: id === null || history === undefined ? undefined : reopenBlock(history, id),
    reopen: () =>
      id === null
        ? Promise.resolve(false)
        : reversible(async () => {
            await cuadra.reconciliation.reopen(id);
            return () => cuadra.reconciliation.finish(id);
          }, { key: 'reconciliation.toast.reopened', about: id }),
  };
}
