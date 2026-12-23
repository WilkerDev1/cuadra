// Antes del primer dato. Una pregunta, cuatro respuestas, y ya se sabe casi todo lo que toca.
import { useId } from 'react';
import { Building2, CircleHelp, Store, UserRound } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { StartTiles, type StartTile } from '../../../ui';
import { taxHref } from '../data';
import type { Who } from '../model';

export const WHO_LOOK: Record<Who, Pick<StartTile, 'icon' | 'tint'>> = {
  company: { icon: Building2, tint: 3 },
  natural: { icon: UserRound, tint: 1 },
  rst: { icon: Store, tint: 7 },
  unsure: { icon: CircleHelp, tint: 4 },
};

export function Start({ month }: { month: string }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const id = useId();
  return (
    <section className="tx-part" aria-labelledby={id}>
      <h2 id={id} className="t-title-lg">{t('taxes.start.ask')}</h2>
      <StartTiles
        labelledBy={id}
        fill
        items={(Object.keys(WHO_LOOK) as Who[]).map((who) => {
          const to = taxHref(ws, 'datos', month, { como: who });
          return { id: who, label: t(`taxes.start.${who}`), ...WHO_LOOK[who], href: hrefOf(to), onOpen: () => go(to) };
        })}
      />
    </section>
  );
}
