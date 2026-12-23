// Antes del primer dato. Una pregunta, cuatro respuestas, y ya se sabe casi todo lo que toca.
import { useId } from 'react';
import { Building2, CircleHelp, Store, UserRound } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { StartTiles, type StartTile } from '../../../ui';
import { taxDefs, taxHref, useTax } from '../data';
import { dueGroups, startOf, type Who } from '../model';
import { useTaxWords } from '../words';
import { DateLeaf } from './bits';

export const WHO_LOOK: Record<Who, Pick<StartTile, 'icon' | 'tint'>> = {
  company: { icon: Building2, tint: 3 },
  natural: { icon: UserRound, tint: 1 },
  rst: { icon: Store, tint: 7 },
  unsure: { icon: CircleHelp, tint: 4 },
};

export function Start({ month, now }: { month: string; /** El mes que corre: sus fechas están por venir. */ now: string }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const id = useId();
  return (
    <>
      <section className="tx-part tx-start" aria-labelledby={id}>
        <h2 id={id} className="t-title-lg">{t('taxes.start.ask')}</h2>
        <StartTiles
          labelledBy={id}
          items={(Object.keys(WHO_LOOK) as Who[]).map((who) => {
            const to = taxHref(ws, 'datos', month, { como: who });
            return { id: who, label: t(`taxes.start.${who}`), ...WHO_LOOK[who], href: hrefOf(to), onOpen: () => go(to) };
          })}
        />
      </section>
      <Calendar month={now} />
    </>
  );
}

/** Las fechas de una empresa este mes: lo que se gana contestando, a la vista antes de contestar. */
function Calendar({ month }: { month: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const id = useId();
  const o = useTax(taxDefs.outlook(ws, startOf('company'), month)).data;
  if (o === undefined || o.obligations.length === 0) return null;
  return (
    <section className="tx-part" aria-labelledby={id}>
      <h2 id={id} className="t-title-lg">{t('taxes.start.dates', { month: words.month(month) })}</h2>
      <ol className="tx-cal">
        {dueGroups(o.obligations).map((g) => (
          <li key={g.key}>
            <DateLeaf date={g.date} confirmed={g.confirmed} />
            <div>
              <p className="visually-hidden">{words.due({ dueDate: g.date, confirmed: g.confirmed })}</p>
              {g.items.map((x) => <p key={x.key}>{words.name(x)}</p>)}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
