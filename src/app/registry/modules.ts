// Los módulos de Cuadra (PLAN-0.2). Añadir uno es una línea en `MODULES` y su nombre en `i18n/es/common.ts`: «Qué
// lleva» en Ajustes, el buscador, los valores por plantilla y el tipo `ModuleId` salen de aquí.
//
// Un módulo quita o pone pantallas y campos, nunca datos: apagado, lo suyo sigue en el libro, en las sumas y en el
// respaldo, y un enlace directo a algo suyo abre igual. Fiado, fijos, arqueo, conciliación y cierres no son módulos:
// están siempre.
import { ChartPie, Coffee, HandCoins, LibraryBig, Percent, PiggyBank, ReceiptText, Repeat2, type LucideIcon } from 'lucide-react';
import type { FeatureModule } from './types';

export interface ModuleDef {
  id: string;
  labelKey: string;
  icon: LucideIcon;
  /** Plantillas de Cuadra que lo traen puesto. */
  in: readonly ('negocio' | 'despacho' | 'organizacion' | 'personal' | 'blanco')[];
}

export const MODULES = [
  { id: 'invoices', labelKey: 'common.module.invoices', icon: ReceiptText, in: ['negocio'] },
  { id: 'taxes', labelKey: 'common.module.taxes', icon: Percent, in: ['despacho'] },
  { id: 'books', labelKey: 'common.module.books', icon: LibraryBig, in: ['despacho', 'organizacion'] },
  { id: 'budget', labelKey: 'common.module.budget', icon: ChartPie, in: ['personal', 'organizacion'] },
  { id: 'goals', labelKey: 'common.module.goals', icon: PiggyBank, in: ['personal', 'organizacion'] },
  { id: 'subscriptions', labelKey: 'common.module.subscriptions', icon: Repeat2, in: ['personal'] },
  { id: 'small_spend', labelKey: 'common.module.small_spend', icon: Coffee, in: ['personal'] },
  { id: 'san', labelKey: 'common.module.san', icon: HandCoins, in: [] },
] as const satisfies readonly ModuleDef[];

export type ModuleId = (typeof MODULES)[number]['id'];

/** Los módulos puestos, en el orden del registro: lo que el espacio decidió y, donde no dijo nada, lo de su plantilla. */
export function resolveModules(templateId: string | null, fromTemplate: readonly string[] | undefined, own: Readonly<Record<string, boolean>>): ModuleId[] {
  const born = (m: ModuleDef) => fromTemplate?.includes(m.id) ?? (m.in as readonly string[]).includes(templateId ?? '');
  return MODULES.filter((m) => own[m.id] ?? born(m)).map((m) => m.id);
}

type Flagged = { flag?: ModuleId };

/** El registro tal como lo ve un espacio: sin lo que pertenece a módulos apagados. Las rutas quedan todas. */
export function withModules(features: readonly FeatureModule[], on: readonly ModuleId[]): FeatureModule[] {
  const shown = (x: Flagged) => x.flag === undefined || on.includes(x.flag);
  return features.map((f) => {
    if (!shown(f)) return { id: f.id, ...(f.routes === undefined ? {} : { routes: f.routes }) };
    const out = { ...f };
    if (f.nav !== undefined) out.nav = f.nav.filter(shown);
    if (f.quickActions !== undefined) out.quickActions = f.quickActions.filter(shown);
    if (f.homeCards !== undefined) out.homeCards = f.homeCards.filter(shown);
    if (f.settingsSections !== undefined) out.settingsSections = f.settingsSections.filter(shown);
    return out;
  });
}

/** Los módulos que ya hacen algo: alguna feature los nombra. Los demás no se ofrecen, igual que un destino vacío. */
export function usedModules(features: readonly FeatureModule[]): ModuleDef[] {
  const named = new Set(
    features.flatMap((f) => [f, ...(f.nav ?? []), ...(f.quickActions ?? []), ...(f.homeCards ?? []), ...(f.settingsSections ?? [])].map((x) => x.flag).concat(f.uses ?? [])),
  );
  return MODULES.filter((m) => named.has(m.id));
}
