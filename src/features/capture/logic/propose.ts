// Lo que el formulario rellena solo. Lo dicho por la persona se queda como está; encima va lo habitual
// (`core/autofill.ts`), que se nota y se puede quitar. Lo que se quita no se vuelve a proponer.
import { autofill, taxesOf, type FieldValues, type FillContext, type Id } from '../../../core';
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
}

export function propose(said: EntryState, { ctx, fields, accountSaid, declined, taxes }: ProposeInput): Proposal {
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
  if (taxes && said.taxes === undefined && !declined.has('taxes')) {
    // Sobre lo que el formulario enseña: quitada la categoría, se van con ella los impuestos que traía.
    const shown = Object.fromEntries(fields.flatMap(({ id }) => (values[id] === undefined ? [] : [[id, values[id]]])));
    const usual = taxesOf(ctx, said.kind, said.date, shown);
    if (usual.length > 0) {
      state.taxes = usual;
      parts.push('taxes');
    }
  }
  return { state, parts };
}

/** Si `next` cambiaría la cuenta o los impuestos de lo que está a la vista: eso no se guarda sin haberlo enseñado. */
export const movesUnseen = (next: Proposal, shown: Proposal): boolean =>
  next.state.accountId !== shown.state.accountId || (next.state.taxes ?? []).join() !== (shown.state.taxes ?? []).join();
