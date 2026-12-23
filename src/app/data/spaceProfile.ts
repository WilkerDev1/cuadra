// Lo que el espacio decide sobre el marco: qué va en la barra del móvil. Sale de la plantilla con la que nació.
import type { TemplateFile, Workspace } from '../../core';
import { DEFAULT_NAV_BAR } from '../registry/destinations';
import type { DestinationId } from '../registry/types';

export interface SpaceProfile {
  /** Destinos que van en la barra inferior del móvil, además de «Más». */
  navBar: readonly DestinationId[];
}

export const DEFAULT_PROFILE: SpaceProfile = { navBar: DEFAULT_NAV_BAR };

export function profileOf(workspace: Pick<Workspace, 'templateId'>, templates: readonly TemplateFile[]): SpaceProfile {
  const template = templates.find((t) => t.id === workspace.templateId);
  return { navBar: template?.navBar ?? DEFAULT_PROFILE.navBar };
}
