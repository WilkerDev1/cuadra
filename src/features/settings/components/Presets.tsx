// Los perfiles de partida, de un toque. Elegir uno enseña antes qué se enciende y qué se apaga; nada cambia hasta «Aplicar».
import { useState } from 'react';
import { useSpaceProfile } from '../../../app/data/hooks';
import { useApplyPreset, useModules } from '../../../app/registry/hooks';
import { matchingPreset, moduleDef, PRESETS, presetChanges, type ModuleId, type PresetId } from '../../../app/registry/modules';
import { SettingGroup } from '../../../app/settings';
import { useT } from '../../../i18n';
import { Button, Card, Chip } from '../../../ui';

export function Presets() {
  const t = useT();
  const { modules: on } = useSpaceProfile();
  const offered = useModules().map((m) => m.id);
  const apply = useApplyPreset();
  const [picked, setPicked] = useState<PresetId | null>(null);
  const current = matchingPreset(on, offered);
  const preset = PRESETS.find((p) => p.id === picked && p.id !== current);
  const changes = preset === undefined ? null : presetChanges(preset.id, on, offered);
  const names = (ids: readonly ModuleId[]) => ids.map((id) => t(moduleDef(id).labelKey)).join(', ');
  return (
    <SettingGroup title={t('settings.preset.title')} {...(current === null ? { action: <span className="ajpreset__custom">{t('settings.preset.custom')}</span> } : {})}>
      <Card className="ajpreset">
        <div className="ajpreset__chips">
          {PRESETS.map((p) => (
            <Chip key={p.id} selected={p.id === (preset?.id ?? current)} onClick={() => setPicked(p.id === current || p.id === picked ? null : p.id)}>
              {t(p.labelKey)}
            </Chip>
          ))}
        </div>
        <div aria-live="polite">
          {preset === undefined || changes === null ? null : (
            <div className="ajpreset__preview">
              <dl className="ajpreset__diff">
                {(['on', 'off'] as const).map((side) =>
                  changes[side].length === 0 ? null : (
                    <div key={side}>
                      <dt>{t(`settings.preset.${side}`)}</dt>
                      <dd>{names(changes[side])}</dd>
                    </div>
                  ),
                )}
              </dl>
              <Button
                variant="filled"
                onClick={() => {
                  setPicked(null);
                  void apply(changes, t(preset.labelKey));
                }}
              >
                {t('settings.preset.apply')}
              </Button>
            </div>
          )}
        </div>
      </Card>
    </SettingGroup>
  );
}
