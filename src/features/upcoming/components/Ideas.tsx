// Lo que se repite en lo anotado y aún no es un fijo, con su «Sí». Y, sin nada de eso, lo que casi todo el mundo paga.
import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { normalizeSearch, type ScheduleRule } from '../../../core';
import { useT } from '../../../i18n';
import { Button, IconButton, List, ListItem, Skeleton } from '../../../ui';
import { COMMON, newFixedPath } from '../logic/form';
import { useAcceptIdea } from './answers';
import { useRowParts } from './rowParts';
import { FIXED_LOOK } from './looks';
import { FEW, MORE, Starts, type StartItem } from './Starts';
import { useWords } from './words';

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
  const parts = useRowParts();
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
          return (
            <ListItem
              key={idea.key}
              title={name}
              href={hrefOf(to)}
              onOpen={() => go(to)}
              {...parts({
                amount: (size) => <FixedAmount minor={amountMinor} kind={kind} estimate={amountIsEstimate} size={size} />,
                when: words.rule(rule as ScheduleRule),
                control: (
                <span className="up-answer">
                  <Button size="sm" variant="secondary" loading={accept.isPending && accept.variables.key === idea.key} onClick={() => accept.mutate(idea)} aria-label={t('upcoming.ideas.yesTo', { name })}>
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
                ),
              })}
            />
          );
        })}
      </List>
    </section>
  );
}

/** Lo de casi todas las casas, con su nombre puesto. `taken`: los nombres que ya están. */
function useCommon(taken: readonly string[] = []): StartItem[] {
  const t = useT();
  const ws = useWorkspaceId();
  const has = new Set(taken.map(normalizeSearch));
  return COMMON.map((c) => ({ ...FIXED_LOOK[c.key], id: c.key, label: t(`upcoming.start.${c.key}`), kind: c.kind }))
    .filter((c) => !has.has(normalizeSearch(c.label)))
    .map(({ kind, ...c }) => ({ ...c, to: newFixedPath(ws, { kind, name: c.label }) }));
}

/** Sin ningún fijo: lo que ya se repite en el libro o, si no se ve nada, lo de casi todas las casas. */
export function StartFixed() {
  const t = useT();
  const ws = useWorkspaceId();
  const ideas = useIdeas();
  const common = useCommon();
  if (ideas.isPending) return <Skeleton rows={4} />;
  if ((ideas.data ?? []).length > 0) return <Ideas max={6} />;
  return <Starts ask={t('upcoming.start')} items={[...common, { id: 'other', label: t('upcoming.goal.common.other'), icon: Plus, tint: 8, to: newFixedPath(ws) }]} />;
}

/** Con pocos, y nada visto en lo anotado, lo que suele faltar. */
export function MoreFixed({ names }: { names: readonly string[] }) {
  const t = useT();
  const ideas = useIdeas().data;
  const common = useCommon(names);
  if (names.length > FEW || ideas === undefined || ideas.length > 0) return null;
  return <Starts more ask={t('upcoming.start.more')} items={common.slice(0, MORE)} />;
}
