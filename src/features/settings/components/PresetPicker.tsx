// Perfiles de partida: tocar uno enseña qué pone y qué quita, con la barra tal como queda; hasta «Usar» no cambia nada.
import { SlidersHorizontal } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useSpaceProfile } from '../../../app/data/hooks';
import { allFeatures, useAllHomeCards, useBottomBar, useHomeCards, useModules, usePresets } from '../../../app/registry/hooks';
import { frameOf, moduleDef, type ModuleId } from '../../../app/registry/modules';
import { PRESETS, type PresetId } from '../../../app/registry/presets';
import { BarMini } from '../../../app/settings';
import { useT } from '../../../i18n';
import { Button, Chip } from '../../../ui';

export function PresetPicker() {
  const t = useT();
  const { current, effect, choose } = usePresets();
  const [looking, setLooking] = useState<PresetId | null>(null);
  const panel = useId();
  const title = useId();
  return (
    <section className="ajgroup set-presets" aria-labelledby={title}>
      <div className="ajgroup__head">
        <h2 id={title} className="ajgroup__title">
          {t('settings.preset.title')}
        </h2>
      </div>
      <div className="set-presets__row" role="group" aria-labelledby={title}>
        {PRESETS.map((p) => (
          <Chip
            key={p.id}
            icon={p.icon}
            selected={p.id === current}
            className={looking === p.id ? 'set-presets__looking' : undefined}
            {...(p.id === current ? {} : { 'aria-expanded': looking === p.id, 'aria-controls': panel })}
            onClick={() => setLooking(p.id === current || p.id === looking ? null : p.id)}
          >
            {t(p.labelKey)}
          </Chip>
        ))}
        {/* Lo que queda en cuanto se toca algo a mano: se dice, no se elige. */}
        {current === null ? (
          <span className="set-presets__custom">
            <SlidersHorizontal aria-hidden="true" />
            {t('common.preset.custom')}
          </span>
        ) : null}
      </div>
      <div id={panel} aria-live="polite">
        {looking === null || looking === current ? null : (
          <Effect
            key={looking}
            id={looking}
            effect={effect(looking)}
            onUse={() => {
              void choose(looking);
              setLooking(null);
            }}
            onLeave={() => setLooking(null)}
          />
        )}
      </div>
    </section>
  );
}

function Effect({ id, effect, onUse, onLeave }: { id: PresetId; effect: ReturnType<ReturnType<typeof usePresets>['effect']>; onUse: () => void; onLeave: () => void }) {
  const t = useT();
  const profile = useSpaceProfile();
  const offered = useModules().map((m) => m.id);
  const now = useBottomBar();
  const cards = useAllHomeCards();
  const shown = useHomeCards().map((c) => c.id);
  const on = Object.keys(effect.modules).filter((m) => effect.modules[m] === true) as ModuleId[];
  const after = frameOf(allFeatures(), { ...profile, modules: on, navBar: effect.navBar, homeCards: effect.homeCards.length === 0 ? null : effect.homeCards });
  const chips = (ids: readonly ModuleId[]) =>
    ids.filter((m) => offered.includes(m)).map((m) => {
      const { icon, labelKey } = moduleDef(m);
      return (
        <Chip key={m} variant="info" icon={icon}>
          {t(labelKey)}
        </Chip>
      );
    });
  const added = after.cards.filter((c) => !shown.includes(c.id) && cards.some((k) => k.id === c.id));
  const puts = [...chips(effect.turnsOn), ...added.map((c) => <Chip key={`c-${c.id}`} variant="info">{t('settings.preset.card', { name: t(c.titleKey) })}</Chip>)];
  const drops = chips(effect.turnsOff);
  return (
    <div className="set-effect">
      <p className="set-effect__name">{t(`common.preset.${id}`)}</p>
      <dl className="set-effect__list">
        <Line label={t('settings.preset.on')} items={puts} />
        <Line label={t('settings.preset.off')} items={drops} />
      </dl>
      <BarMini tabs={after.tabs} more={after.overflow.length > 0} mark={after.tabs.filter((d) => !now.tabs.some((x) => x.id === d.id)).map((d) => d.id)} />
      <div className="set-savebar">
        <Button variant="filled" onClick={onUse}>
          {t('settings.preset.use')}
        </Button>
        <Button variant="ghost" onClick={onLeave}>
          {t('settings.preset.leave')}
        </Button>
      </div>
    </div>
  );
}

function Line({ label, items }: { label: string; items: ReactNode[] }) {
  return items.length === 0 ? null : (
    <div>
      <dt>{label}</dt>
      <dd>{items}</dd>
    </div>
  );
}
