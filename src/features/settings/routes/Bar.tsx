// ajustes/barra: los cuatro sitios de la barra del teléfono y lo que queda detrás del nombre del espacio. El orden vale también para el riel.
import { ArrowUp, Plus } from 'lucide-react';
import { useSpaceProfileReady, useWorkspaceId } from '../../../app/data/hooks';
import { useReversible } from '../../../app/data/useReversible';
import { useUiStore } from '../../../app/state/uiStore';
import { useBottomBar, useSpaceWriter } from '../../../app/registry/hooks';
import type { Destination } from '../../../app/registry/select';
import { BarItem, mergeOrder, SettingsPage, SortGrip, useSortable, useSpaceSetting } from '../../../app/settings';
import { useT } from '../../../i18n';
import type { DestinationId } from '../../../app/registry/types';
import { Button, List } from '../../../ui';
import { toBar, toMore, type Places } from '../lib/bar';
import '../settings.css';

/** Inicio abre y Ajustes cierra: ni se mueven ni salen. */
const FIXED: readonly DestinationId[] = ['home', 'settings'];
const ids = (list: readonly Destination[]) => list.map((d) => d.id);

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { tabs, rest } = useBottomBar();
  const write = useSpaceWriter();
  const reversible = useReversible();
  const [order] = useSpaceSetting(ws, 'nav.order');
  const [own] = useSpaceSetting(ws, 'nav.bar');

  const named = (list: readonly Destination[]) => list.filter((d) => !FIXED.includes(d.id)).map((d) => ({ id: d.id, name: t(d.labelKey), d }));
  const bar = named(tabs);
  const more = named(rest);
  const places: Places = { bar: bar.map((x) => x.id), more: more.map((x) => x.id) };

  const save = (next: Places) =>
    reversible(() =>
      write((now) => ({
        'nav.bar': mergeOrder(now['nav.bar'], ids(tabs), ['home', ...next.bar]),
        'nav.order': mergeOrder(now['nav.order'], ids([...tabs, ...rest]), ['home', ...next.bar, ...next.more]),
      })),
    );
  const reset = () => reversible(() => write(() => ({ 'nav.bar': [], 'nav.order': [] })), { key: 'common.sort.resetDone' });

  const barSort = useSortable({ items: bar, axis: 'x', onOrder: (next) => save({ ...places, bar: next as DestinationId[] }) });
  const moreSort = useSortable({ items: more, onOrder: (next) => save({ ...places, more: next as DestinationId[] }) });
  const home = tabs.find((d) => d.id === 'home');
  const settings = tabs.find((d) => d.id === 'settings');
  const layout = useUiStore((s) => s.prefs.phoneBar);
  const ready = useSpaceProfileReady(ws);

  if (!ready) return <SettingsPage section="bar">{null}</SettingsPage>;

  /** Los sitios, en su orden, con «Anotar» donde lo pone la barra de verdad: en medio o al final. */
  const slots = [
    home === undefined ? null : (
      <li key="home">
        <BarItem icon={home.icon} label={t(home.labelKey)} still />
      </li>
    ),
    ...barSort.items.map(({ id, name, d }) => (
      <li key={id} {...barSort.itemProps(id)}>
        <SortGrip bind={barSort.grip(id)} className="set-bar__grip" remove={more.length === 0 ? undefined : { label: t('settings.bar.toMore'), onSelect: () => void save(toMore(places, id)) }}>
          <BarItem icon={d.icon} label={name} />
        </SortGrip>
      </li>
    )),
    settings === undefined ? null : (
      <li key="settings">
        <BarItem icon={settings.icon} label={t(settings.labelKey)} still />
      </li>
    ),
  ].filter((x) => x !== null);
  slots.splice(
    layout === 'center' ? Math.ceil(slots.length / 2) : slots.length,
    0,
    <li key="add" className="set-bar__add">
      <BarItem icon={Plus} label={t('common.fab.label')} />
    </li>,
  );

  return (
    <SettingsPage
      section="bar"
      actions={
        (order?.length ?? 0) + (own?.length ?? 0) === 0 ? undefined : (
          <Button variant="ghost" onClick={() => void reset()}>
            {t('common.sort.reset')}
          </Button>
        )
      }
    >
      <div className="set-bar">
        <ul className="ajbar" data-sort-axis="x" aria-label={t('settings.bar.bar')}>
          {slots}
        </ul>
        {barSort.status}
      </div>
      {more.length === 0 ? null : (
        <section className="ajgroup set-bar__more" aria-labelledby="set-bar-more">
          <div className="ajgroup__head">
            <h2 id="set-bar-more" className="ajgroup__title">
              {t('settings.bar.more')}
            </h2>
          </div>
          <List>
            {moreSort.items.map(({ id, name, d }) => (
              <div key={id} role="listitem" className="ajrow" {...moreSort.itemProps(id)}>
                <d.icon aria-hidden="true" className="ajrow__icon" />
                <span className="ajrow__text">
                  <span className="ajrow__title">{name}</span>
                </span>
                <Button variant="secondary" size="sm" icon={ArrowUp} aria-label={t('settings.bar.toBarNamed', { name })} onClick={() => void save(toBar(places, id))}>
                  {t('settings.bar.toBar')}
                </Button>
                <SortGrip bind={moreSort.grip(id)} />
              </div>
            ))}
          </List>
          {moreSort.status}
        </section>
      )}
    </SettingsPage>
  );
}
