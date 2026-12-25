// «Cambiar»: el formulario de siempre llega con lo propuesto ya puesto. Lo que la persona guarde es suyo, así que al guardarlo la
// propuesta se quita; si cierra sin guardar, sigue esperando donde estaba.
import { useCallback, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';
import type { AgentProposal, AuditEntry, FieldValue, FieldValues, Id } from '../../core';
import { useCuadra } from '../data/CuadraProvider';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { useWorkspaceId } from '../data/hooks';
import { proposalDefs } from './data';
import { PROPOSAL_PARAM } from './edit';
import type { ProposedThing } from './read';
import { useReader } from './words';

export interface Proposed {
  proposal: AgentProposal;
  things: readonly ProposedThing[];
  /** Lo que cambia de algo que ya existe, sin traducir: `amount_minor`, `contact:phone`. */
  changeOf: (entityId: Id, path: string) => unknown;
}

/** Los campos de un movimiento que ya existe, con los que la propuesta cambia. */
export function proposedValues({ proposal }: Pick<Proposed, 'proposal'>, entityId: Id, values: FieldValues): FieldValues {
  const out: Record<Id, FieldValue | null> = { ...values };
  for (const e of proposal.preview.entries) {
    for (const c of e.changes) if ((c.entityId ?? e.entityId) === entityId && c.path.startsWith('field:')) out[c.path.slice('field:'.length)] = (c.new ?? null) as FieldValue | null;
  }
  return Object.fromEntries(Object.entries(out).filter((x): x is [Id, FieldValue] => x[1] !== null));
}

/** La nota y los impuestos de algo que se crea: la tarjeta no los trata aparte, el formulario sí. */
export function bornWith({ proposal }: Pick<Proposed, 'proposal'>, entityId: Id): { notes: string; taxes: Id[] } {
  const mine = proposal.preview.entries.flatMap((e) => e.changes.filter((c) => (c.entityId ?? e.entityId) === entityId));
  const born = mine.find((c) => c.path === '*')?.new as { notes?: unknown } | undefined;
  return {
    notes: typeof born?.notes === 'string' ? born.notes : '',
    taxes: mine.flatMap((c) => (c.path.startsWith('tax:') && c.new != null ? [c.path.slice('tax:'.length)] : [])),
  };
}

/** Lo que se crearía en la entrada que hace eso, tal como lo dejó el ensayo: con ello se llena el formulario. */
export function bornOf<T>({ proposal }: Pick<Proposed, 'proposal'>, message: RegExp): { born: T; entry: AuditEntry } | null {
  const entry = proposal.preview.entries.find((e) => message.test(e.message));
  const born = entry?.changes.find((c) => c.path === '*')?.new;
  return entry === undefined || born === undefined || born === null ? null : { born: born as T, entry };
}

const changeIn = (entries: readonly AuditEntry[], entityId: Id, path: string): unknown =>
  entries.flatMap((e) => e.changes.filter((c) => (c.entityId ?? e.entityId) === entityId && c.path === path)).at(-1)?.new;

/** `pending`: se pidió una y todavía no se ha leído. Si ya no espera, el formulario sale como si no se hubiera pedido. */
export function useProposed(): { pending: boolean; proposed: Proposed | null; onSaved: () => void } {
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const id = useSearchParams()[0].get(PROPOSAL_PARAM);
  const q = useCuadraQuery({ ...proposalDefs.one(ws, id ?? ''), enabled: id !== null });
  const read = useReader();
  // Al guardar la propuesta se quita, y el formulario todavía está delante: se queda con la que leyó.
  const kept = useRef<Proposed | null>(null);
  const p = q.data;
  if (kept.current === null && p != null) {
    const { entries } = p.preview;
    kept.current = { proposal: p, things: read(p.preview).things, changeOf: (entityId, path) => changeIn(entries, entityId, path) };
  }
  const done = useRef(false);
  useEffect(() => { done.current = false; }, [id]);
  const onSaved = useCallback(() => {
    if (id === null || done.current) return;
    done.current = true;
    void cuadra.agentProposals.discard([id]);
  }, [cuadra, id]);
  return { pending: id !== null && q.isPending, proposed: id === null ? null : kept.current, onSaved };
}
