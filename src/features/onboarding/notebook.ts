// Lo que lleva la libreta de la vista previa. Sale del plan de verdad (`planFromProfile`) y de su plantilla: si aquí hay
// un renglón, en el espacio habrá una cuenta o un fijo.
import { planFromProfile, type AccountType, type FixedSuggestion, type PlanModule, type Profile, type TemplateFile } from '../../core';

export type NotebookLine =
  | { key: string; kind: 'account'; name: string; type: AccountType }
  | { key: string; kind: 'fixed'; fixed: FixedSuggestion };
export interface NotebookContent {
  lines: NotebookLine[];
  /** Separadores: lo que esta libreta lleva además de lo de siempre. */
  tabs: PlanModule[];
  /** Color de cada categoría que nace, en su orden. */
  categories: Array<{ key: string; label: string; color: string | null }>;
  fourth: 'people' | 'analysis';
}

export function notebookOf(profile: Profile, templates: readonly TemplateFile[]): NotebookContent {
  const plan = planFromProfile(profile);
  const file = templates.find((t) => t.id === plan.templateId);
  const without = new Set(plan.without);
  return {
    lines: [
      ...(file?.accounts ?? []).filter((a) => plan.accounts.includes(a.key)).map((a): NotebookLine => ({ key: `a:${a.key}`, kind: 'account', name: a.name, type: a.type })),
      ...plan.fixed.map((fixed): NotebookLine => ({ key: `f:${fixed.key}`, kind: 'fixed', fixed })),
    ],
    tabs: plan.modules,
    categories: (file?.fields.find((f) => f.role === 'category')?.options ?? []).filter((o) => !without.has(o.key)).map((o) => ({ key: o.key, label: o.label, color: o.color ?? null })),
    fourth: plan.fourth,
  };
}
