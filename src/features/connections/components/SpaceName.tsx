import type { WorkspaceSummary } from '../../../core';
import { SpaceMark } from '../../../ui';

/** Un espacio como en el resto de la app: su inicial sobre su color, y su nombre. */
export const SpaceName = ({ space }: { space: Pick<WorkspaceSummary, 'id' | 'name' | 'color'> }) => (
  <span className="cx-space">
    <SpaceMark id={space.id} name={space.name} color={space.color} size="2rem" />
    <span className="cx-space__name">{space.name}</span>
  </span>
);

const SHOWN = 3;
/** Los de una conexión, juntos y solo con su inicial. Los nombres, para quien no los ve. */
export function SpaceStack({ spaces, label }: { spaces: readonly Pick<WorkspaceSummary, 'id' | 'name' | 'color'>[]; label: string }) {
  if (spaces.length === 0) return null;
  const more = spaces.length - SHOWN;
  return (
    <span className="cx-stack">
      <span className="visually-hidden">{label}</span>
      {spaces.slice(0, more > 1 ? SHOWN - 1 : SHOWN + 1).map((s) => (
        <SpaceMark key={s.id} id={s.id} name={s.name} color={s.color} size="1.75rem" />
      ))}
      {more > 1 ? (
        <span className="cx-stack__more num" aria-hidden="true">
          +{more + 1}
        </span>
      ) : null}
    </span>
  );
}
