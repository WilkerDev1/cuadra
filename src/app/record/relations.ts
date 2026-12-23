// Lo que tiene alrededor una cosa y lo que no se le puede hacer, listo para `Related` y para el aviso de su ficha. Sale de
// `relations.of`, que lo pregunta a la misma guarda que lo impediría: la pantalla y el guardado no dicen cosas distintas.
import type { EntityRef, Lock, LockedOp, Related } from '../../core';
import { useT } from '../../i18n';
import { queryDefs } from '../data/queryDefs';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { useWorkspaceId } from '../data/hooks';
import type { EntityKind } from '../registry/entities';
import type { RelatedItem } from '../registry/related';

type T = (key: string, params?: Record<string, string | number>) => string;

const KIND: Partial<Record<EntityRef['type'], EntityKind>> = {
  movement: 'transaction',
  batch: 'batch',
  account: 'account',
  contact: 'contact',
  debt: 'debt',
  invoice: 'invoice',
  schedule: 'schedule',
  statement: 'reconciliation',
  goal: 'goal',
  closing: 'closing',
  count: 'count',
};

export const entityKindOf = (ref: EntityRef): EntityKind | null => KIND[ref.type] ?? null;

/** Una línea de «Relacionado»: su nombre, qué tiene que ver y cuánto. Lo que no tiene ficha propia no sale. */
export function relatedItem(r: Related, t: T): RelatedItem | null {
  const kind = entityKindOf(r.ref);
  if (kind === null) return null;
  const number = r.number === null ? '' : t('common.related.number', { n: r.number });
  const name = r.label !== '' ? r.label : number !== '' ? `${t(`common.entity.${kind}`)} ${number}` : t(`common.entity.${kind}`);
  const role = r.role === 'belongs_to' ? '' : t(`common.related.role.${r.role}`);
  const state = [r.voided ? t(kind === 'schedule' ? 'common.related.ended' : 'common.related.voided') : '', role, r.label !== '' ? number : ''].filter((x) => x !== '').join(' · ');
  return {
    kind,
    id: r.ref.id,
    label: name,
    ...(state === '' ? {} : { state }),
    ...(r.date === null ? {} : { date: r.date }),
    ...(r.amountMinor === null || r.role === 'reconciled_in' || r.role === 'adjusts' ? {} : { amountMinor: r.direction === 'out' ? -r.amountMinor : r.amountMinor }),
  };
}

export interface Barrier {
  code: string;
  ops: LockedOp[];
  ref: EntityRef | null;
}

/** Los candados juntos por su causa: uno conciliado no se enseña cuatro veces. */
export function barriersOf(locks: readonly Lock[]): Barrier[] {
  const out = new Map<string, Barrier>();
  for (const l of locks) {
    const key = `${l.code} ${l.ref?.type ?? ''} ${l.ref?.id ?? ''}`;
    const at = out.get(key);
    if (at === undefined) out.set(key, { code: l.code, ops: [l.op], ref: l.ref });
    else at.ops.push(l.op);
  }
  return [...out.values()];
}

const NONE: never[] = [];

export function useRelations(ref: EntityRef): { items: RelatedItem[]; related: readonly Related[]; locks: readonly Lock[]; ready: boolean } {
  const t = useT();
  const q = useCuadraQuery(queryDefs.relations(useWorkspaceId(), ref));
  const related = q.data?.related ?? NONE;
  return { related, items: related.flatMap((r) => relatedItem(r, t) ?? []), locks: q.data?.locks ?? NONE, ready: q.data !== undefined };
}
