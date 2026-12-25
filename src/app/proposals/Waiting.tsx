// Lo que espera a que alguien lo acepte y lo que ya hizo una IA sin que se haya mirado, por quien lo propone. Pocas, cada una
// con su tarjeta; muchas, una sola que abre su hoja.
import { ChevronRight } from 'lucide-react';
import type { AgentProposal, Id } from '../../core';
import { useT } from '../../i18n';
import { Button, PencilCard, PencilRows } from '../../ui';
import { hrefOf } from '../registry/links';
import { useGo } from '../registry/navigation';
import { thingsIn, type ProposedThing } from './read';
import { useUnseen, useWaiting, type FromWho } from './data';
import { ProgramMark } from './ProgramMark';
import { ProposalCard } from './ProposalCard';
import { ThingRow } from './Thing';
import { useReader } from './words';
import type { Who } from './who';
import './proposals.css';

/** Más de estas llenan la pantalla: van a su hoja. */
const APART = 2;
const PEEK = 3;

export const proposalsPath = (ws: Id, who: string): string => `/e/${ws}/asistente/propuestas/${who}`;
export const didPath = (ws: Id, who: string): string => `/e/${ws}/asistente/hecho/${who}`;

export function WhoHead({ who, n }: { who: Who; n?: number }) {
  return (
    <h2 className="prop-who">
      <ProgramMark program={who.program} state="on" size="2rem" />
      <span className="prop-who__name">{who.name}</span>
      {n === undefined ? null : <span className="prop-who__n num">{n}</span>}
    </h2>
  );
}

export function Waiting({ ws, waiting }: { ws: Id; waiting: ReturnType<typeof useWaiting> }) {
  const unseen = useUnseen(ws);
  return (
    <>
      {unseen.map(({ who, list }) => (
        <Did key={who.id} ws={ws} who={who} n={thingsIn(list.map((e) => e.preview))} />
      ))}
      {waiting.groups.map((g) => {
        // Lo recién aceptado se queda en tinta en su tarjeta: a la pila solo va lo que aún espera.
        const live = g.list.filter((p) => !waiting.held.some((h) => h.id === p.id));
        const pile = live.length > APART;
        return (
          <section key={g.who.id} className="prop-group">
            <WhoHead who={g.who} />
            {g.list
              .filter((p) => !pile || !live.includes(p))
              .map((p) => <ProposalCard key={p.id} proposal={p} onHold={waiting.hold} onRelease={waiting.release} />)}
            {pile ? <Pile ws={ws} group={{ who: g.who, list: live }} /> : null}
          </section>
        );
      })}
    </>
  );
}

/** Lo que hizo y no se ha mirado: una línea que abre su lista. */
function Did({ ws, who, n }: { ws: Id; who: Who; n: number }) {
  const t = useT('assistant');
  return (
    <a className="prop-did ui-state" data-row={`did-${who.id}`} href={hrefOf(didPath(ws, who.id))}>
      <ProgramMark program={who.program} state="on" />
      <span className="prop-did__text">{t('did.line', { name: who.name, n })}</span>
      <ChevronRight aria-hidden="true" />
    </a>
  );
}

function Pile({ ws, group: { who, list } }: { ws: Id; group: FromWho<AgentProposal> }) {
  const t = useT('assistant');
  const go = useGo();
  const read = useReader();
  const things: ProposedThing[] = list.flatMap((p) => read(p.preview).things);
  return (
    <div data-row={who.id}>
      <PencilCard
        label={who.name}
        action={
          <Button variant="filled" size="lg" onClick={() => go(proposalsPath(ws, who.id))}>
            {t('reviewAll', { n: things.length })}
          </Button>
        }
      >
        <PencilRows>
          {things.slice(0, PEEK).map((x) => (
            <div key={x.id}><ThingRow thing={x} /></div>
          ))}
        </PencilRows>
      </PencilCard>
    </div>
  );
}
