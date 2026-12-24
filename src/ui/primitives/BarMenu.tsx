import { useSyncExternalStore } from 'react';
import { ActionsInBar, type BarItems } from './barItems';
import { Menu } from './Overlay';

/** El ⋯ de la cabecera, con lo que han dejado en ella. Sin nada, no sale. */
export function BarMenu({ from }: { from: BarItems }) {
  useSyncExternalStore(from.subscribe, from.version, from.version);
  const groups = from.groups().filter((g) => g.items.length > 0);
  const first = groups[0];
  if (first === undefined) return null;
  const now = (id: string) => from.groups().flatMap((g) => g.items).find((i) => i.id === id);
  return (
    <ActionsInBar value={null}>
      <Menu label={first.label} items={groups.flatMap((g) => g.items).map((i) => ({ ...i, onSelect: () => now(i.id)?.onSelect() }))} />
    </ActionsInBar>
  );
}
