// El índice de Ajustes: qué hay, dónde y con qué palabras se busca. Puro: sale del registro y lo leen la pantalla de
// Ajustes, su buscador y el general. Lo que pide un módulo apagado también se encuentra, y ofrece encenderlo.
import type { LucideIcon } from 'lucide-react';
import { flagsOf, isShown, moduleDef, usedModules, type ModuleDef, type ModuleId } from '../registry/modules';
import { rank } from '../registry/match';
import { selectSettingsSections } from '../registry/select';
import type { FeatureModule, SettingDef, SettingsGroupId, SettingsSectionDef } from '../registry/types';

export const SETTINGS_GROUPS: readonly SettingsGroupId[] = ['space', 'carry', 'app'];

export const groupOf = (s: SettingsSectionDef): SettingsGroupId => s.group ?? (s.scope === 'workspace' ? 'space' : 'app');

const usable = (x: { available?: () => boolean }): boolean => x.available?.() !== false;

/** Las pantallas del índice por grupos, sin las vacías ni las que se abren desde otro sitio. */
export function groupSections(sections: readonly SettingsSectionDef[], hasSpace: boolean): { id: SettingsGroupId; sections: SettingsSectionDef[] }[] {
  const listed = sections.filter((s) => s.unlisted !== true && usable(s) && (hasSpace || s.scope === 'root'));
  return SETTINGS_GROUPS.map((id) => ({ id, sections: listed.filter((s) => groupOf(s) === id).sort((a, b) => a.order - b.order) })).filter((g) => g.sections.length > 0);
}

interface Entry {
  key: string;
  label: string;
  words: string;
  /** Dónde está: «La app», «Apariencia». */
  path: string;
  icon: LucideIcon;
}
export type SettingsHit = Entry &
  (
    | { kind: 'section'; section: SettingsSectionDef; missing: ModuleId | null }
    | { kind: 'setting'; section: SettingsSectionDef; def: SettingDef; missing: ModuleId | null }
    | { kind: 'module'; module: ModuleDef & { id: ModuleId } }
  );

export interface IndexSources {
  t: (key: string) => string;
  /** El registro entero, sin filtrar por módulos. */
  features: readonly FeatureModule[];
  /** Módulos puestos en el espacio. */
  on: readonly ModuleId[];
  hasSpace: boolean;
}

export function buildSettingsIndex({ t, features, on, hasSpace }: IndexSources): SettingsHit[] {
  const offered = usedModules(features).map((m) => m.id);
  // Apagado por un módulo que esta versión no ofrece: no hay nada que encender, así que tampoco se nombra.
  const missingOf = (x: { flag?: ModuleId | readonly ModuleId[] }): ModuleId | null | undefined => (isShown(x, on) ? null : flagsOf(x).find((id) => offered.includes(id)));
  const say = (key: string | undefined) => (key === undefined ? '' : t(key));

  const all = [...selectSettingsSections(features, 'workspace'), ...selectSettingsSections(features, 'root')].filter((s) => usable(s) && (hasSpace || s.scope === 'root'));
  const hits: SettingsHit[] = [];
  for (const section of all) {
    const missing = missingOf(section);
    if (missing === undefined) continue;
    const label = t(section.labelKey);
    hits.push({ kind: 'section', key: `section:${section.scope}:${section.id}`, section, missing, label, words: say(section.wordsKey), path: t(`common.settings.group.${groupOf(section)}`), icon: section.icon });
  }
  for (const def of features.flatMap((f) => f.settings ?? [])) {
    const section = all.find((s) => s.id === def.section);
    if (section === undefined || !usable(def)) continue;
    const missing = missingOf(def) ?? missingOf(section);
    if (missing === undefined) continue;
    hits.push({ kind: 'setting', key: `setting:${def.id}`, section, def, missing, label: t(def.labelKey), words: say(def.wordsKey), path: t(section.labelKey), icon: section.icon });
  }
  if (hasSpace) {
    for (const id of offered) {
      const module = moduleDef(id as ModuleId);
      hits.push({
        kind: 'module', key: `module:${id}`, module, label: t(module.labelKey), icon: module.icon, path: t('common.settings.modules'),
        words: [t(`${module.labelKey}.adds`), t(`${module.labelKey}.words`), t('common.module.any')].join(', '),
      });
    }
  }
  return hits;
}

export const searchSettings = (index: readonly SettingsHit[], query: string, limit = 10): SettingsHit[] => rank(index, query, (hit) => hit, limit);
