// Qué se tocó y qué se le hizo, sin leer: el distintivo de la cosa y, en su esquina, el de la acción. La forma del icono lo
// dice, no solo el color; y la frase de al lado lo escribe.
import { Archive, Ban, Check, Pencil, Plus, Undo2, type LucideIcon } from 'lucide-react';
import { thingMark } from '../../../app/registry/marks';
import type { AuditAction, AuditEntry } from '../../../core';
import { KindBadge, PersonMark, TintMark } from '../../../ui';
import { ACTION_GROUPS, entryAmount, isContact, type ActionGroup } from '../model';

const ICON: Record<ActionGroup, LucideIcon> = { record: Plus, edit: Pencil, void: Ban, restore: Undo2, check: Check, structure: Pencil, system: Plus };
const OWN: Partial<Record<AuditAction, LucideIcon>> = { archive: Archive, unarchive: Undo2, template_apply: Plus };
const GROUP = new Map((Object.keys(ACTION_GROUPS) as ActionGroup[]).flatMap((g) => ACTION_GROUPS[g].map((a): [AuditAction, ActionGroup] => [a, g])));

export function EntryMark({ entry, name }: { entry: AuditEntry; name: string }) {
  const group = GROUP.get(entry.action) ?? 'edit';
  const Icon = OWN[entry.action] ?? ICON[group];
  return (
    <span className="aud-mark" data-did={group}>
      <Thing entry={entry} name={name} />
      <span className="aud-mark__did" aria-hidden="true">
        <Icon />
      </span>
    </span>
  );
}

/** Un movimiento, como en su lista: lo que entró, lo que salió, lo que pasó de una cuenta a otra. */
function Thing({ entry, name }: { entry: AuditEntry; name: string }) {
  const { entityType, entityId } = entry;
  if (entityType === 'transfer') return <Movement kind="transfer" />;
  if (entityType === 'transaction' || entityType === 'split') {
    const kind = entryAmount(entry)?.kind;
    return kind === undefined || entityId === null ? <TintMark {...thingMark('transaction')} /> : <Movement kind={kind} />;
  }
  if (isContact(entry) && entityId !== null) return <PersonMark id={entityId} name={name} />;
  return <TintMark {...thingMark(entityType)} />;
}
const Movement = ({ kind }: { kind: 'income' | 'expense' | 'transfer' | 'opening' }) => (
  <span aria-hidden="true">
    <KindBadge kind={kind} size="mark" iconOnly />
  </span>
);
