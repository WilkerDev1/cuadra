// Lo que se repite en lo anotado y aún no es un fijo, con su «Sí». Y, sin nada de eso, lo que casi todo el mundo paga.
import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import type { ScheduleRule } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Chip, EmptyState, IconButton, List, ListItem, Skeleton } from '../../../ui';
import { COMMON, newFixedPath } from '../logic/form';
import { useAcceptIdea } from './answers';
import { FixedAmount, useWords } from './words';

/** Dos a la vez: al contestar una, entra la siguiente. */
const MAX = 2;

export function useIdeas() {
  return useCuadraQuery(queryDefs.scheduleIdeas(useWorkspaceId()));
}

/** «Internet, RD$1,850.00, cada día 5. ¿Se repite?» Tocar la fila abre el formulario ya escrito, para retocarlo. */
export function Ideas({ max = MAX }: { max?: number }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const cuadra = useCuadra();
  const act = useReversible();
  const ideas = useIdeas().data ?? [];
  const accept = useAcceptIdea();
  const wide = atLeast(useBreakpoint(), 'medium');
  const [all, setAll] = useState(false);
  if (ideas.length === 0) return null;
  return (
    <section className="up-part" aria-labelledby="up-ideas">
      <div className="up-part__head">
        <h2 id="up-ideas" className="t-title-lg">
          {t('upcoming.ideas')}
        </h2>
        {all || ideas.length <= max ? null : (
          <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
            {t('upcoming.ideas.all', { n: ideas.length })}
          </Button>
        )}
      </div>
      <List label={t('upcoming.ideas')}>
        {(all ? ideas : ideas.slice(0, max)).map((idea) => {
          const { description: name, amountMinor, amountIsEstimate = false, kind, rule } = idea.draft;
          const to = newFixedPath(ws, { idea: idea.key });
          const every = words.rule(rule as ScheduleRule);
          return (
            <ListItem
              key={idea.key}
              title={name}
              className="up-row"
              // En estrecho el monto baja a la segunda línea: el nombre es lo que se reconoce.
              meta={wide ? every : <><FixedAmount minor={amountMinor} kind={kind} estimate={amountIsEstimate} size="table" /> {every}</>}
              {...(wide ? { trailing: <FixedAmount minor={amountMinor} kind={kind} estimate={amountIsEstimate} /> } : {})}
              href={hrefOf(to)}
              onOpen={() => go(to)}
              control={
                <span className="up-answer">
                  <Button size="sm" variant="secondary" icon={Check} loading={accept.isPending && accept.variables.key === idea.key} onClick={() => accept.mutate(idea)} aria-label={t('upcoming.ideas.yesTo', { name })}>
                    {t('upcoming.ideas.yes')}
                  </Button>
                  <IconButton
                    size="sm"
                    icon={X}
                    label={t('upcoming.ideas.no', { name })}
                    onClick={() =>
                      void act(
                        async () => {
                          await cuadra.schedules.dismiss(ws, idea.key);
                          return () => cuadra.schedules.dismiss(ws, idea.key, false);
                        },
                        { key: 'upcoming.toast.dismissed', params: { name } },
                      )
                    }
                  />
                </span>
              }
            />
          );
        })}
      </List>
    </section>
  );
}

/** Sin ningún fijo: lo que ya se repite en el libro o, si no se ve nada, lo de casi todas las casas. */
export function StartFixed() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const ideas = useIdeas();
  if (ideas.isPending) return <Skeleton rows={4} />;
  if ((ideas.data ?? []).length > 0) return <Ideas max={6} />;
  return (
    <EmptyState
      message={t('upcoming.start')}
      action={
        <span className="up-chips">
          {COMMON.map((c) => {
            const name = t(`upcoming.start.${c.key}`);
            return (
              <Chip key={c.key} onClick={() => go(newFixedPath(ws, { kind: c.kind, name }))}>
                {name}
              </Chip>
            );
          })}
        </span>
      }
    />
  );
}
