// «Para qué lo uso» encima de los módulos: lo contestado, en una línea. Tocarla abre las mismas preguntas del principio.
import { NotebookPen } from 'lucide-react';
import { useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useModules } from '../../../app/registry/hooks';
import { SettingGroup } from '../../../app/settings';
import { planFromProfile, type Profile } from '../../../core';
import { useT } from '../../../i18n';
import { ListItem } from '../../../ui';

/** Lo puesto ya no es lo que pide el perfil: alguien tocó un módulo a mano. Solo cuentan los que esta versión enseña. */
export function isTuned(profile: Profile, on: readonly string[], offered: readonly string[]): boolean {
  const planned: readonly string[] = planFromProfile(profile).modules;
  return offered.some((m) => planned.includes(m) !== on.includes(m));
}

export function PurposeRow() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const { modules } = useSpaceProfile();
  const offered = useModules().map((m) => m.id);
  const { data } = useCuadraQuery(queryDefs.profile(ws));
  const to = `/e/${ws}/ajustes/uso`;
  const meta = (p: Profile): string => {
    const use = t(`onboarding.use.${p.use}`);
    if (isTuned(p, modules, offered)) return t('settings.use.tuned', { use });
    if (p.use === 'personal' && p.payEvery !== null) return t(`settings.use.salary.${p.payEvery}`, { use });
    return p.use === 'business' && p.helpers === true ? t('settings.use.team', { use }) : use;
  };
  return (
    <SettingGroup>
      <ListItem
        icon={NotebookPen}
        title={t('onboarding.use.title')}
        meta={data === undefined ? ' ' : data.profile === null ? t('settings.use.none') : meta(data.profile)}
        chevron
        href={hrefOf(to)}
        onOpen={() => go(to)}
      />
    </SettingGroup>
  );
}
