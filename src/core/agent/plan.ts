// Lo que una herramienta de escribir quiere hacer, como datos: las llamadas a los servicios de siempre, con los
// identificadores ya resueltos y las fechas puestas. Se ensaya, se guarda con la propuesta y se repite igual al aceptar,
// aunque Cuadra se haya cerrado entre medias. Lo escribe el código de la herramienta, nunca el modelo.
import { DomainError } from '../errors';
import type { ComposedCuadra } from '../index';
import type { Id } from '../types';

/** Lo único que un plan puede llamar. Añadir una herramienta es añadir aquí sus llamadas. */
export const PLAN_CALLS = [
  'contacts.create',
  'contacts.update',
  'transactions.create',
  'transactions.createTransfer',
  'transactions.createSplit',
  'transactions.update',
  'transactions.void',
  'transactions.restore',
  'transactions.setVoidReason',
  'transactions.moveToAccount',
  'debts.create',
  'debts.chargeContact',
  'debts.addCharge',
  'debts.addPayment',
  'debts.update',
  'debts.voidEntry',
  'debts.settle',
  'debts.reopen',
  'schedules.create',
  'schedules.update',
  'schedules.pause',
  'schedules.resume',
  'schedules.end',
  'schedules.reopen',
  'schedules.post',
  'schedules.link',
  'schedules.skip',
  'schedules.unskip',
  'subscriptions.create',
  'subscriptions.mark',
  'subscriptions.unmark',
  'subscriptions.setTrial',
  'subscriptions.cancel',
  'subscriptions.resume',
  'budgets.setMany',
  'goals.create',
  'goals.update',
  'goals.put',
  'goals.take',
  'goals.close',
  'goals.reopen',
  'cards.setTerms',
  'accounts.create',
  'accounts.update',
  'accounts.unarchive',
  'transactions.setOpening',
  'fields.create',
  'fields.update',
  'fields.deactivate',
  'fields.reactivate',
  'fields.addOption',
  'fields.updateOption',
  'fields.deactivateOption',
  'fields.reactivateOption',
  'views.save',
  'views.update',
  'views.remove',
  'sans.create',
  'sans.update',
  'sans.setMember',
  'sans.setPaid',
  'sans.put',
  'sans.receive',
  'sans.close',
  'sans.reopen',
  'invoices.create',
  'invoices.update',
  'invoices.fromQuote',
  'invoices.duplicate',
  'invoices.creditNote',
  'cash.count',
  'questions.ask',
  'questions.answer',
  'questions.close',
  'questions.reopen',
] as const;
export type PlanCall = (typeof PLAN_CALLS)[number];
export type Step = readonly [call: PlanCall, ...args: unknown[]];
export type Plan = readonly Step[];

/** El id de lo que crea un paso anterior: la persona nueva que se usa en el siguiente. */
export const fromStep = (step: number): { $step: number } => ({ $step: step });
/** Como clave de `values`: el campo de las personas, que puede no existir hasta que un paso lo crea. */
export const CONTACT_FIELD = '$contact_field';

/** Los ids que salen de los pasos: `value.id`, o el de la deuda. */
const idOf = (result: unknown): Id => {
  const value = (result as { value?: { id?: Id; debt?: { id: Id } } } | undefined)?.value;
  const id = value?.id ?? value?.debt?.id;
  if (id === undefined) throw new DomainError('not_found', { entity: 'step' });
  return id;
};

export async function runPlan(cuadra: ComposedCuadra, workspaceId: Id, plan: Plan): Promise<unknown[]> {
  const results: unknown[] = [];
  let contactField: Id | undefined;
  const fill = async (value: unknown): Promise<unknown> => {
    if (Array.isArray(value)) return Promise.all(value.map(fill));
    if (typeof value !== 'object' || value === null) return value;
    const entries = Object.entries(value);
    if (entries.length === 1 && entries[0]![0] === '$step') return idOf(results[entries[0]![1] as number]);
    const out: Record<string, unknown> = {};
    for (const [key, inner] of entries) {
      if (key === CONTACT_FIELD) contactField ??= (await cuadra.fields.list(workspaceId)).find((f) => f.role === 'contact')!.id;
      out[key === CONTACT_FIELD ? contactField! : key] = await fill(inner);
    }
    return out;
  };
  for (const [call, ...args] of plan) {
    if (!PLAN_CALLS.includes(call)) throw new DomainError('not_found', { entity: 'step', call });
    const [service, method] = call.split('.') as ['transactions', 'create'];
    const api = cuadra[service] as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const filled: unknown[] = [];
    for (const arg of args) filled.push(await fill(arg));
    results.push(await api[method]!(...filled));
  }
  return results;
}
