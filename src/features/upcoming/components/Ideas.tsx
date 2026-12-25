// Lo que se repite en lo anotado y aún no es un fijo, con su «Sí». Y, sin nada de eso, lo que casi todo el mundo paga.
import { useState } from 'react';
import { Plus, Repeat2, X } from 'lucide-react';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { hrefOf } from '../../../app/registry/links';
import { useModule } from '../../../app/registry/hooks';
import { useGo } from '../../../app/registry/navigation';
import { normalizeSearch, type ScheduleRule, type ScheduleSuggestion } from '../../../core';
import { useT } from '../../../i18n';
import { Start, type StartItem } from '../../../app/registry/start';
import { Button, FEW, IconButton, List, ListItem, Skeleton } from '../../../ui';
import { commonFor, newFixedPath } from '../logic/form';
import { useAcceptIdea } from './answers';
import { DaySheet } from './DaySheet';
import { useRowParts } from './rowParts';
import { tileLook } from './looks';
import { useWords } from './words';

/** Dos a la vez: al contestar una, entra la siguiente. */
const MAX = 2;
/** Con pocos fijos, cuántos se proponen: una fila en ancho, dos en el teléfono. */
export const MORE = 4;

/** `paying`: solo lo que parece una suscripción; de lo conocido bastan dos veces. */
export function useIdeas(paying = false) {
  const ws = useWorkspaceId();
  return useCuadraQuery(paying ? queryDefs.subscriptionIdeas(ws) : queryDefs.scheduleIdeas(ws));
}
/** «No»: ni aquí ni en Suscripciones. Con `false`, se vuelve a proponer. */
export function useRefuse(): (idea: ScheduleSuggestion, on: boolean) => Promise<void> {
  const ws = useWorkspaceId();
  const { schedules, subscriptions } = useCuadra();
  return async (idea, on) => {
    await schedules.dismiss(ws, idea.key, on);
    if (idea.subscription) await subscriptions.dismiss(ws, idea.key, on);
  };
}

/** «Internet, RD$1,850.00, cada día 5. ¿Se repite?» Tocar la fila abre el formulario ya escrito, para retocarlo. */
export function Ideas({ max = MAX, paying = false }: { max?: number; /** Solo lo que parece una suscripción. */ paying?: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const refuse = useRefuse();
  const act = useReversible();
  const ideas = useIdeas(paying).data ?? [];
  const accept = useAcceptIdea();
  const parts = useRowParts();
  const [all, setAll] = useState(false);
  if (ideas.length === 0) return null;
  return (
    <section className="up-part" aria-labelledby="up-ideas">
      <div className="up-part__head">
        <h2 id="up-ideas" className="t-title-lg">
          {t(paying ? 'subscriptions.found' : 'upcoming.ideas')}
        </h2>
        {all || ideas.length <= max ? null : (
          <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
            {t('upcoming.ideas.all', { n: ideas.length })}
          </Button>
        )}
      </div>
      <List label={t(paying ? 'subscriptions.found' : 'upcoming.ideas')}>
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
                  <Button size="sm" variant="secondary" loading={accept.isPending && accept.variables.key === idea.key} onClick={() => accept.mutate(idea)} aria-label={paying ? `${t('subscriptions.found.yes')}: ${name}` : t('upcoming.ideas.yesTo', { name })}>
                    {t('upcoming.ideas.yes')}
                  </Button>
                  <IconButton
                    size="sm"
                    icon={X}
                    label={t(paying ? 'subscriptions.found.no' : 'upcoming.ideas.no', { name })}
                    onClick={() =>
                      void act(
                        async () => {
                          await refuse(idea, true);
                          return () => refuse(idea, false);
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
  const { templateId } = useSpaceProfile();
  const has = new Set(taken.map(normalizeSearch));
  return commonFor(templateId).map((c) => ({ ...tileLook({ label: t(`upcoming.start.${c.key}`) }), id: c.key, label: t(`upcoming.start.${c.key}`), kind: c.kind }))
    .filter((c) => !has.has(normalizeSearch(c.label)))
    .map(({ kind, ...c }) => ({ ...c, to: newFixedPath(ws, { kind, name: c.label }) }));
}

function useSubscriptionsTile(): StartItem {
  return { id: 'subscriptions', label: useT()('subscriptions.title'), icon: Repeat2, tint: 4, module: 'subscriptions', to: `/e/${useWorkspaceId()}/por-venir/suscripciones` };
}

/** Sin ningún fijo: lo que ya se repite en el libro o, si no se ve nada, lo de casi todas las casas. */
export function StartFixed({ extra = [] }: { /** Lo que además se espera ver en la pantalla que la pinta. */ extra?: readonly StartItem[] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const ideas = useIdeas();
  const common = useCommon(ideas.data?.map((i) => i.draft.description));
  const subscriptions = useSubscriptionsTile();
  const other: StartItem = { id: 'other', label: t('upcoming.goal.common.other'), icon: Plus, tint: 8, to: newFixedPath(ws) };
  if (ideas.isPending) return <Skeleton rows={4} />;
  // Lo visto en el libro no es todo lo que se paga: debajo, lo que falta y «Otra cosa», que es la única forma de crear aquí.
  if ((ideas.data ?? []).length > 0)
    return (
      <>
        <Ideas max={6} />
        <Start more ask={t('upcoming.start.more')} items={[...common.slice(0, MORE - 1), ...extra, other]} />
      </>
    );
  return (
    <Start
      ask={t('upcoming.start')}
      said={t('upcoming.start.none')}
      items={[...common, subscriptions, ...extra, other]}
      leadLast
      lead={<DaySheet pick={(day) => newFixedPath(ws, { day })} />}
    />
  );
}

/** Con pocos, y nada visto en lo anotado, lo que suele faltar. */
export function MoreFixed({ names }: { names: readonly string[] }) {
  const t = useT();
  const ideas = useIdeas().data;
  const common = useCommon(names);
  const subscriptions = useSubscriptionsTile();
  const none = useCuadraQuery({ ...queryDefs.subscriptions(useWorkspaceId()), enabled: useModule('subscriptions') }).data?.active.length === 0;
  if (names.length > FEW || ideas === undefined || ideas.length > 0) return null;
  return <Start more ask={t('upcoming.start.more')} items={none ? [...common.slice(0, MORE - 1), subscriptions] : common.slice(0, MORE)} />;
}
