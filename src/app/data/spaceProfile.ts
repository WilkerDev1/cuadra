// Lo que el espacio decide sobre el marco: módulos, orden de los destinos, barra del móvil y tarjetas de Inicio. Cada cosa sale de lo que el
// espacio guardó (`settings`: al crearlo o después) y, si no dijo nada, de la plantilla con la que nació.
import { CALENDAR, type PayCadence, type PeriodRules, type TemplateFile, type Workspace, type WorkspaceSettingsMap } from '../../core';
import { DEFAULT_NAV_BAR } from '../registry/destinations';
import { moduleDef, resolveModules, type ModuleId } from '../registry/modules';
import type { DestinationId } from '../registry/types';

export interface SpaceProfile {
  /** Plantilla con la que nació; `null` si ninguna. */
  templateId: string | null;
  /** Destinos que van en la barra inferior del móvil; el resto queda detrás del nombre del espacio. */
  navBar: readonly DestinationId[];
  /** Módulos puestos. */
  modules: readonly ModuleId[];
  /** Tarjetas de Inicio visibles y su orden; `null`: las que cada una diga. */
  homeCards: readonly string[] | null;
  /** Orden de los destinos en el riel, la barra y lo que queda detrás del nombre del espacio; vacío: el de siempre. */
  navOrder: readonly DestinationId[];
  /** Cuándo empiezan su mes y su semana. */
  rules: PeriodRules;
  /** Por qué período abre Inicio: su mes, su quincena o su semana. */
  periodUnit: PayCadence;
}

export const DEFAULT_PROFILE: SpaceProfile = { templateId: null, navBar: DEFAULT_NAV_BAR, modules: [], homeCards: null, navOrder: [], rules: CALENDAR, periodUnit: 'month' };

export type SpaceChoices = Pick<WorkspaceSettingsMap, 'modules' | 'nav.bar' | 'nav.order' | 'home.cards' | 'period.unit' | 'period.monthStart' | 'period.weekStart'>;
const NOTHING: SpaceChoices = { modules: {}, 'nav.bar': [], 'nav.order': [], 'home.cards': [], 'period.unit': 'month', 'period.monthStart': CALENDAR.monthStart, 'period.weekStart': CALENDAR.weekStart };

/**
 * La barra de partida: la de la plantilla, con el destino que trae cada módulo puesto en el último sitio (Facturas trae
 * Personas). Se calcula, no se guarda: al quitar el módulo vuelve la de antes.
 */
export function bornNavBar(fromTemplate: readonly DestinationId[] | undefined, modules: readonly ModuleId[]): readonly DestinationId[] {
  const bar = fromTemplate ?? DEFAULT_NAV_BAR;
  const brought = modules.flatMap((id) => moduleDef(id).brings ?? []).find((d) => !bar.includes(d));
  return brought === undefined ? bar : [...bar.slice(0, -1), brought];
}

export function profileOf(workspace: Pick<Workspace, 'templateId'>, templates: readonly TemplateFile[], own: SpaceChoices = NOTHING): SpaceProfile {
  const template = templates.find((t) => t.id === workspace.templateId);
  const filled = <T>(list: readonly T[] | undefined) => (list === undefined || list.length === 0 ? null : list);
  const modules = resolveModules(workspace.templateId, template?.modules, own.modules);
  return {
    templateId: workspace.templateId,
    navBar: filled(own['nav.bar']) ?? bornNavBar(template?.navBar, modules),
    modules,
    homeCards: filled(own['home.cards']) ?? filled(template?.homeCards),
    navOrder: own['nav.order'],
    rules: { monthStart: own['period.monthStart'], weekStart: own['period.weekStart'] },
    periodUnit: own['period.unit'],
  };
}
