// Lo que el formulario rellena solo. Lo dicho por la persona se queda como está; encima va lo habitual
// (`core/autofill.ts`), que se nota y se puede quitar. Lo que se quita no se vuelve a proponer.
import { autofill, type FieldValues, type FillContext, type Id } from '../../../core';
import type { EntryState } from './entry';

export type ProposedPart = 'account' | 'taxes' | `field:${Id}`;

export interface Proposal {
  /** El formulario como se ve y como se guarda: lo dicho y lo propuesto. */
  state: EntryState;
  /** Qué parte salió de la costumbre, en el orden del formulario. */
  parts: readonly ProposedPart[];
}

export interface ProposeInput {
  /** `undefined`: no se propone nada (editar, duplicar o aún sin leer). */
  ctx: FillContext | undefined;
  /** Los campos que enseña el formulario: en otro no se vería lo propuesto. */
  fields: ReadonlyArray<{ id: Id }>;
  /** La cuenta la eligió la persona o venía pedida; si no, es la de siempre y cede ante la costumbre. */
  accountSaid: boolean;
  declined: ReadonlySet<ProposedPart>;
  /** El espacio lleva impuestos. */
  taxes: boolean;
  /** Impuestos que con lo escrito ya no tocan, aunque sean los de siempre. */
  drop?: ReadonlySet<Id>;
}

export function propose(said: EntryState, { ctx, fields, accountSaid, declined, taxes, drop }: ProposeInput): Proposal {
  if (ctx === undefined) return { state: said, parts: [] };
  const concept = said.description.trim();
  const fill = autofill(
    { kind: said.kind, accountId: accountSaid ? said.accountId : null, amountMinor: null, date: said.date, description: concept === '' ? null : concept, values: said.values },
    ctx,
  );
  const parts: ProposedPart[] = [];
  const state: EntryState = { ...said };
  if (fill.accountId !== null && fill.accountId.source !== 'said' && fill.accountId.value !== said.accountId && !declined.has('account')) {
    state.accountId = fill.accountId.value;
    parts.push('account');
  }
  const values: FieldValues = { ...said.values };
  for (const { id } of fields) {
    const filled = fill.values[id];
    if (filled === undefined || filled.source === 'said' || declined.has(`field:${id}`)) continue;
    values[id] = filled.value;
    parts.push(`field:${id}`);
  }
  state.values = values;
  if (taxes && said.taxes === undefined && fill.taxIds !== null && !declined.has('taxes')) {
    const usual = fill.taxIds.value.filter((id) => drop?.has(id) !== true);
    if (usual.length > 0 || fill.taxIds.value.length === 0) {
      state.taxes = usual;
      parts.push('taxes');
    }
  }
  return { state, parts };
}
