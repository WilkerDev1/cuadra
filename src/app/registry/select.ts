// Selección pura sobre el registro (sin React ni import.meta): se prueba con listas literales.
import { DEFAULT_NAV_BAR, DESTINATIONS, type DestinationDef } from './destinations';
import type {
  DestinationId,
  FeatureModule,
  HomeCardDef,
  LockScreenDef,
  NavEntry,
  QuickAction,
  Scope,
  SettingsSectionDef,
} from './types';

const byOrder = <T extends { order: number; id: string }>(a: T, b: T): number => a.order - b.order || a.id.localeCompare(b.id);

/** Un destino con sus secciones, ya ordenadas. `landing` es la primera: adonde lleva tocarlo. */
export interface Destination extends DestinationDef {
  sections: NavEntry[];
  landing: NavEntry;
}

/** Los destinos que tienen algo dentro, en el orden fijo de `DESTINATIONS`. */
export function selectDestinations(features: readonly FeatureModule[]): Destination[] {
  const entries = features.flatMap((f) => f.nav ?? []);
  return DESTINATIONS.flatMap((def) => {
    const sections = entries.filter((e) => e.destination === def.id).sort(byOrder);
    const landing = sections[0];
    return landing === undefined ? [] : [{ ...def, sections, landing }];
  });
}

/**
 * Los destinos en el orden que eligió el espacio. Inicio siempre abre y Ajustes siempre cierra: son los dos que se buscan
 * sin mirar. Uno que el orden guardado no conoce sale detrás de su vecino de siempre.
 */
export function orderDestinations<T extends { id: DestinationId }>(destinations: readonly T[], order: readonly DestinationId[]): T[] {
  if (order.length === 0) return [...destinations];
  const out = order.flatMap((id) => destinations.find((d) => d.id === id) ?? []);
  destinations.forEach((d, i) => {
    if (out.includes(d)) return;
    const before = destinations.slice(0, i).reverse().find((x) => out.includes(x));
    out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, d);
  });
  const rank = (d: T) => (d.id === 'home' ? 0 : d.id === 'settings' ? 2 : 1);
  return out.sort((a, b) => rank(a) - rank(b));
}

/** Todas las secciones, por destino y orden. */
export function selectNav(features: readonly FeatureModule[]): NavEntry[] {
  return selectDestinations(features).flatMap((d) => d.sections);
}

export function selectQuickActions(features: readonly FeatureModule[]): QuickAction[] {
  return features.flatMap((f) => f.quickActions ?? []).sort(byOrder);
}

export function selectHomeCards(features: readonly FeatureModule[]): HomeCardDef[] {
  return features.flatMap((f) => f.homeCards ?? []).sort(byOrder);
}

/** Las que la persona pone, quita y ordena: ni la fija ni las que vienen de paso. */
export const isFreeCard = (c: Pick<HomeCardDef, 'pinned' | 'passing'>): boolean => c.pinned !== true && c.passing !== true;

/** ¿Tiene sentido en un espacio de esta plantilla? */
export const cardFits = (c: Pick<HomeCardDef, 'in'>, templateId: string | null): boolean => c.in === undefined || c.in.includes(templateId ?? '');

/**
 * Primero la fija, luego las de paso y luego las que el espacio o su plantilla eligieron, en ese orden; si nadie eligió,
 * las visibles por defecto en el suyo. Si de las elegidas no queda ninguna (eran de un módulo apagado o de otra versión),
 * también: Inicio nunca sale vacío.
 */
export function pickHomeCards(cards: readonly HomeCardDef[], chosen: readonly string[] | null): HomeCardDef[] {
  const free = cards.filter(isFreeCard);
  const picked = (chosen ?? []).flatMap((id) => free.find((c) => c.id === id) ?? []);
  return [...cards.filter((c) => c.pinned === true), ...cards.filter((c) => c.passing === true), ...(picked.length > 0 ? picked : free.filter((c) => c.defaultVisible))];
}

export function selectSettingsSections(features: readonly FeatureModule[], scope: Scope): SettingsSectionDef[] {
  return features
    .flatMap((f) => f.settingsSections ?? [])
    .filter((s) => s.scope === scope)
    .sort(byOrder);
}

/**
 * La pantalla de bloqueo: la primera feature (por id) que la declara; las de banco de pruebas (`_…`) solo valen si
 * ninguna real la declara. `null` = no se bloquea nada.
 */
export function selectLockScreen(features: readonly FeatureModule[]): LockScreenDef | null {
  const rank = (f: FeatureModule) => (f.id.startsWith('_') ? 1 : 0);
  const owners = features
    .filter((f) => f.lockScreen !== undefined)
    .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
  return owners[0]?.lockScreen ?? null;
}

/**
 * Barra inferior móvil: hasta cinco sitios. Si no caben todos van cuatro y «Más» con el resto. Cuáles son esos cuatro lo
 * dice el espacio (`preferred`); el hueco de uno sin pantallas lo toma el siguiente destino, y Ajustes el último. Inicio va
 * siempre. Los que salen conservan el orden de `destinations`, para que la barra y el riel digan lo mismo.
 */
export const BOTTOM_BAR_MAX = 5;
export function splitBottomBar<T extends { id: DestinationId }>(
  destinations: readonly T[],
  preferred: readonly DestinationId[] = DEFAULT_NAV_BAR,
): { tabs: T[]; overflow: T[] } {
  if (destinations.length <= BOTTOM_BAR_MAX) return { tabs: [...destinations], overflow: [] };
  const rank = (d: T): number => (d.id === 'home' ? -1 : preferred.includes(d.id) ? 0 : d.id === 'settings' ? 2 : 1);
  const chosen = new Set([...destinations].sort((a, b) => rank(a) - rank(b)).slice(0, BOTTOM_BAR_MAX - 1));
  return { tabs: destinations.filter((d) => chosen.has(d)), overflow: destinations.filter((d) => !chosen.has(d)) };
}

/** Atajo de una letra de «Anotar» (e/s/t/r…). Insensible a mayúsculas. */
export function findQuickActionByShortcut(actions: readonly QuickAction[], key: string): QuickAction | undefined {
  const k = key.toLowerCase();
  return actions.find((a) => a.shortcut !== undefined && a.shortcut.toLowerCase() === k);
}

/** Destino de `g` + letra. */
export function findNavByGoKey(entries: readonly NavEntry[], key: string): NavEntry | undefined {
  const k = key.toLowerCase();
  return entries.find((n) => n.goKey !== undefined && n.goKey.toLowerCase() === k);
}

/** Problemas del registro (ids o atajos repetidos, demasiados primarios). Vacío = bien. Se avisa en desarrollo. */
export function findRegistryProblems(features: readonly FeatureModule[]): string[] {
  const problems: string[] = [];
  const seen = (label: string, values: string[]) => {
    const counts = new Map<string, number>();
    for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
    for (const [v, n] of counts) if (n > 1) problems.push(`${label} repetido: ${v}`);
  };
  seen('id de feature', features.map((f) => f.id));
  seen('id de navegación', features.flatMap((f) => f.nav ?? []).map((n) => n.id));
  seen('id de acción rápida', features.flatMap((f) => f.quickActions ?? []).map((q) => q.id));
  seen('id de tarjeta de inicio', features.flatMap((f) => f.homeCards ?? []).map((c) => c.id));
  seen('id de sección de ajustes', features.flatMap((f) => f.settingsSections ?? []).map((s) => `${s.scope}:${s.id}`));
  seen('id de ajuste', features.flatMap((f) => f.settings ?? []).map((d) => d.id));
  seen(
    'ruta',
    features.flatMap((f) => f.routes ?? []).map((r) => `${r.scope}:${r.path}`),
  );
  seen('atajo de acción', features.flatMap((f) => f.quickActions ?? []).flatMap((q) => (q.shortcut === undefined ? [] : [q.shortcut.toLowerCase()])));
  seen('goKey', features.flatMap((f) => f.nav ?? []).flatMap((n) => (n.goKey === undefined ? [] : [n.goKey.toLowerCase()])));
  const reserved = new Set(['n', 'g', 'j', 'k', 'd', 'a', '/', '?']);
  for (const q of features.flatMap((f) => f.quickActions ?? [])) {
    if (q.shortcut !== undefined && reserved.has(q.shortcut.toLowerCase())) problems.push(`atajo reservado: ${q.shortcut}`);
  }
  seen('orden en el destino', features.flatMap((f) => f.nav ?? []).map((n) => `${n.destination}:${n.order}`));
  if (features.filter((f) => f.lockScreen !== undefined && !f.id.startsWith('_')).length > 1) problems.push('más de una lockScreen');
  const sections = new Set(features.flatMap((f) => f.settingsSections ?? []).map((s) => s.id));
  for (const d of features.flatMap((f) => f.settings ?? [])) if (!sections.has(d.section)) problems.push(`ajuste sin pantalla: ${d.id}`);
  for (const f of features) {
    for (const r of f.routes ?? []) {
      if ((r.presentation === 'sheet' || r.presentation === 'task') && r.scope === 'root') problems.push(`ruta sheet en scope root: ${f.id}/${r.path}`);
    }
  }
  return problems;
}

/**
 * De varias rutas de navegación, la que corresponde a `pathname`: la coincidencia más larga por segmentos (así en
 * `ajustes/campos` solo se marca «Campos y listas» y no también «Ajustes del espacio»). Una ruta que es el índice de
 * su scope (`/e/:wsId` o `/`) solo cuenta si coincide exacta. Devuelve el índice en `paths` o -1.
 */
export function pickActiveNav(paths: readonly string[], pathname: string, exact: readonly boolean[] = []): number {
  const clean = (p: string) => p.replace(/\/+$/, '') || '/';
  const here = clean(pathname);
  let best = -1;
  let bestLength = -1;
  paths.forEach((raw, i) => {
    const p = clean(raw);
    const matches = p === here || (exact[i] !== true && p !== '/' && here.startsWith(`${p}/`));
    if (matches && p.length > bestLength) {
      best = i;
      bestLength = p.length;
    }
  });
  return best;
}
