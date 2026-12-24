// El monto que se está preguntando al empezar un libro. Va fuera de quien lo pinta porque lo abren dos: el hueco de la
// cuenta en la pizarra de Inicio y las piezas de «lo que falta». Además, al guardar el primer monto Inicio deja de estar en
// blanco y se rehace entero: la tarjeta es otra, y la hoja tiene que seguir por donde iba.
import { create } from 'zustand';
import type { Account, Id, SetupTask } from '../../core';

export type AmountTask = Extract<SetupTask, { kind: 'opening' | 'fixed' }>;

interface SetupStep {
  workspaceId: Id | null;
  task: AmountTask | null;
}

export const useSetupStep = create<SetupStep>()(() => ({ workspaceId: null, task: null }));

export const askNext = (workspaceId: Id, task: AmountTask | null): void => useSetupStep.setState({ workspaceId, task });

/** Preguntar cuánto hay en esta cuenta, también si ya se había dejado «para luego». */
export const askOpening = (account: Pick<Account, 'id' | 'workspaceId' | 'name' | 'type'>): void =>
  askNext(account.workspaceId, { key: `opening:${account.id}`, kind: 'opening', accountId: account.id, name: account.name, type: account.type });

/** La que va detrás de `task`, según como estaba la lista al guardar. */
export function taskAfter(tasks: readonly SetupTask[], task: AmountTask): AmountTask | null {
  const amounts = tasks.filter((t): t is AmountTask => t.kind === 'opening' || t.kind === 'fixed');
  return amounts[amounts.findIndex((a) => a.key === task.key) + 1] ?? null;
}
