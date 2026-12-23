// Dónde se nota un módulo, con la pieza de verdad en pequeño: su pestaña, su tarjeta, lo que añade al anotar.
import type { ReactNode } from 'react';
import type { Id } from '../../../core';
import { allFeatures, useAllHomeCards } from '../../../app/registry/hooks';
import { frameOf, placesOf, type ModuleId, type ModulePlace } from '../../../app/registry/modules';
import { CardMini, TabsMini } from '../../../app/settings';
import { useSpaceProfile } from '../../../app/data/hooks';
import { useT } from '../../../i18n';

export function ModulePlaces({ id, wsId }: { id: ModuleId; wsId: Id }) {
  const t = useT();
  const profile = useSpaceProfile();
  const cards = useAllHomeCards();
  const features = allFeatures();
  // Como queda con él puesto, lo esté o no.
  const { destinations } = frameOf(features, { ...profile, modules: [...new Set([...profile.modules, id])] });
  const views = placesOf(features, id).flatMap((place, i): ReactNode => {
    const shown = view(place);
    return shown === null ? [] : [<Place key={i} {...shown} />];
  });

  function view(place: ModulePlace): { title: string; children: ReactNode } | null {
    switch (place.kind) {
      case 'tab': {
        const destination = destinations.find((d) => d.id === place.destination);
        return destination === undefined ? null : { title: t('settings.mod.tab', { place: t(destination.labelKey) }), children: <TabsMini destination={destination} mark={place.entry} /> };
      }
      case 'card': {
        const card = cards.find((c) => c.id === place.id) ?? features.flatMap((f) => f.homeCards ?? []).find((c) => c.id === place.id);
        return card === undefined ? null : { title: t('settings.mod.card'), children: <CardMini card={card} workspaceId={wsId} /> };
      }
      case 'quick': {
        const action = features.flatMap((f) => f.quickActions ?? []).find((q) => q.id === place.id);
        return action === undefined
          ? null
          : {
              title: t('settings.mod.quick'),
              children: (
                <span className="ajpiece">
                  <action.icon aria-hidden="true" />
                  {t(action.labelKey)}
                </span>
              ),
            };
      }
      case 'inside':
        return place.labelKey === null
          ? null
          : {
              title: t('settings.mod.inside'),
              children: (
                <div className="ajfieldmini">
                  <span>{t(place.labelKey)}</span>
                </div>
              ),
            };
      case 'setting':
        return null;
    }
  }
  return views.length === 0 ? null : <ul className="set-places">{views}</ul>;
}

function Place({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="set-place">
      <p className="set-place__title">{title}</p>
      {children}
    </li>
  );
}
