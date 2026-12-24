// ajustes/inicio: Inicio en miniatura, con los datos del espacio. Se arrastra para ordenar y se toca para poner o quitar;
// lo que se ve es lo que queda.
import { Minus, Plus } from 'lucide-react';
import { useMemo } from 'react';
import type { Id } from '../../../core';
import { useSpaceProfileReady, useWorkspaceId } from '../../../app/data/hooks';
import { useReversible } from '../../../app/data/useReversible';
import { useAllHomeCards, useHomeCards, useSpaceWriter } from '../../../app/registry/hooks';
import { isFreeCard } from '../../../app/registry/select';
import type { HomeCardDef } from '../../../app/registry/types';
import { CardMini, mergeOrder, SettingsPage, SortGrip, useSortable, useSpaceSetting } from '../../../app/settings';
import { useT } from '../../../i18n';
import { Button } from '../../../ui';
import '../settings.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const all = useAllHomeCards();
  const shown = useHomeCards();
  const write = useSpaceWriter();
  const reversible = useReversible();
  const [own] = useSpaceSetting(ws, 'home.cards');

  const free = useMemo(() => shown.filter(isFreeCard).map((c) => ({ id: c.id, name: t(c.titleKey), card: c })), [shown, t]);
  const ids = free.map((c) => c.id);
  const rest = all.filter((c) => isFreeCard(c) && !ids.includes(c.id));
  const save = (next: readonly string[], toast?: { key: string; params?: Record<string, string> }) =>
    reversible(() => write((now) => ({ 'home.cards': next.length === 0 ? [] : mergeOrder(now['home.cards'], ids, next) })), toast);
  const sort = useSortable({ items: free, onOrder: (next) => save(next) });
  if (!useSpaceProfileReady(ws)) return <SettingsPage section="home" wide>{null}</SettingsPage>;

  return (
    <SettingsPage
      section="home"
      wide
      actions={
        own === undefined || own.length === 0 ? undefined : (
          <Button variant="ghost" onClick={() => void save([], { key: 'common.sort.resetDone' })}>
            {t('common.sort.reset')}
          </Button>
        )
      }
    >
      <div className="set-home">
        <div className="set-home__phone ajphone" role="list" aria-label={t('settings.home.shown')}>
          {shown
            .filter((c) => c.pinned === true)
            .map((c) => (
              <div key={c.id} role="listitem" className="set-home__row" aria-label={t('settings.home.always', { name: t(c.titleKey) })}>
                <CardMini card={c} workspaceId={ws} />
              </div>
            ))}
          {sort.items.map(({ id, name, card }) => (
            <div key={id} role="listitem" className="set-home__row" {...sort.itemProps(id)}>
              <CardToggle card={card} name={name} ws={ws} on last={ids.length === 1} onToggle={() => void save(ids.filter((x) => x !== id))} />
              <SortGrip bind={sort.grip(id)} />
            </div>
          ))}
          {sort.status}
        </div>
        {rest.length === 0 ? null : (
          <section className="set-home__rest" aria-labelledby="set-home-rest">
            <h2 id="set-home-rest" className="ajgroup__title">
              {t('settings.home.rest')}
            </h2>
            <div className="ajphone" role="list">
              {rest.map((c) => (
                <div key={c.id} role="listitem" className="set-home__row" data-off="">
                  <CardToggle card={c} name={t(c.titleKey)} ws={ws} on={false} last={false} onToggle={() => void save([...ids, c.id])} />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </SettingsPage>
  );
}

/** La miniatura entera es el botón: tocarla la quita o la pone. La última no se quita, para que Inicio no quede solo. */
function CardToggle({ card, name, ws, on, last, onToggle }: { card: HomeCardDef; name: string; ws: Id; on: boolean; last: boolean; onToggle: () => void }) {
  const t = useT();
  const Icon = on ? Minus : Plus;
  return (
    <div className="set-home__card">
      <CardMini card={card} workspaceId={ws} />
      {card.wide === true ? <span className="set-home__where">{t('settings.home.wide')}</span> : null}
      {last ? null : (
        <button type="button" className="set-home__tap" aria-label={t(on ? 'settings.home.remove' : 'settings.home.add', { name })} onClick={onToggle}>
          <span className="set-home__badge">
            <Icon aria-hidden="true" />
          </span>
        </button>
      )}
    </div>
  );
}
