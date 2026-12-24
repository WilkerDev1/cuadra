// El monto que se está preguntando al empezar un libro. Va fuera de quien lo pinta porque lo abren varios: el hueco de la
// cuenta en la pizarra de Inicio y en Cuentas, y las piezas de «lo que falta». La hoja es una sola, la del marco
// (`app/shell/AmountStep`): al guardar el primer monto Inicio deja de estar en blanco y se rehace entero.
import { create } from 'zustand';
import type { Account, Id, SetupTask } from '../../core';

export type AmountTask = Extract<SetupTask, { kind: 'opening' | 'fixed' }>;

/** Con qué sigue la hoja al guardar: todo lo que falte, solo las demás cuentas, o nada más. */
export type Chain = 'all' | 'accounts' | 'none';

interface SetupStep {
  workspaceId: Id | null;
  task: AmountTask | null;
  chain: Chain;
}

export const useSetupStep = create<SetupStep>()(() => ({ workspaceId: null, task: null, chain: 'all' }));

export const askNext = (workspaceId: Id, task: AmountTask | null, chain?: Chain): void => useSetupStep.setState({ workspaceId, task, ...(chain === undefined ? {} : { chain }) });

/** Preguntar cuánto hay en esta cuenta, también si ya se había dejado «para luego». */
export const askOpening = (account: Pick<Account, 'id' | 'workspaceId' | 'name' | 'type'>, chain: Chain = 'all'): void =>
  askNext(account.workspaceId, { key: `opening:${account.id}`, kind: 'opening', accountId: account.id, name: account.name, type: account.type }, chain);

/** La que va detrás de `task`, según como estaba la lista al guardar. */
export function taskAfter(tasks: readonly SetupTask[], task: AmountTask): AmountTask | null {
  const amounts = tasks.filter((t): t is AmountTask => t.kind === 'opening' || t.kind === 'fixed');
  return amounts[amounts.findIndex((a) => a.key === task.key) + 1] ?? null;
}
