// Lo que el espacio decide sobre el marco: módulos, barra del móvil y tarjetas de Inicio. Cada cosa sale de lo que el
// espacio guardó (`settings`: al crearlo o después) y, si no dijo nada, de la plantilla con la que nació.
import type { TemplateFile, Workspace, WorkspaceSettingsMap } from '../../core';
import { DEFAULT_NAV_BAR } from '../registry/destinations';
import { resolveModules, type ModuleId } from '../registry/modules';
import type { DestinationId } from '../registry/types';

export interface SpaceProfile {
  /** Destinos que van en la barra inferior del móvil, además de «Más». */
  navBar: readonly DestinationId[];
  /** Módulos puestos. */
  modules: readonly ModuleId[];
  /** Tarjetas de Inicio visibles y su orden; `null`: las que cada una diga. */
  homeCards: readonly string[] | null;
}

export const DEFAULT_PROFILE: SpaceProfile = { navBar: DEFAULT_NAV_BAR, modules: [], homeCards: null };

export type SpaceChoices = Pick<WorkspaceSettingsMap, 'modules' | 'nav.bar' | 'home.cards'>;
const NOTHING: SpaceChoices = { modules: {}, 'nav.bar': [], 'home.cards': [] };

export function profileOf(workspace: Pick<Workspace, 'templateId'>, templates: readonly TemplateFile[], own: SpaceChoices = NOTHING): SpaceProfile {
  const template = templates.find((t) => t.id === workspace.templateId);
  const filled = <T>(list: readonly T[] | undefined) => (list === undefined || list.length === 0 ? null : list);
  return {
    navBar: filled(own['nav.bar']) ?? template?.navBar ?? DEFAULT_PROFILE.navBar,
    modules: resolveModules(workspace.templateId, template?.modules, own.modules),
    homeCards: filled(own['home.cards']) ?? filled(template?.homeCards),
  };
}
