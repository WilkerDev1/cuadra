// Las propuestas del contador, juntas por lo que cambian: 30 movimientos que pasan a «Combustible» son una sola decisión.
import type { Field, Proposal, ProposalLine, ProposalValue } from '../../../core';

export type GroupKind = 'classify' | 'taxes' | 'note' | 'contact' | 'option' | 'add' | 'void' | 'journal';

export interface ProposalGroup {
  key: string;
  kind: GroupKind;
  /** Con un solo cambio común: de qué campo y a qué valor pasa. */
  common: { label: string; value: string | null } | null;
  items: Proposal[];
}

export interface ValueCtx {
  fields: readonly Field[];
  date: (iso: string) => string;
  money: (minor: number) => string;
  /** Rótulos fijos: sí, no, descripción, notas. */
  t: (key: string, params?: Record<string, string>) => string;
}

const KINDS: readonly GroupKind[] = ['classify', 'taxes', 'note', 'contact', 'option', 'add', 'void', 'journal'];

const fieldOf = (path: string, ctx: ValueCtx): Field | undefined => ctx.fields.find((f) => `field:${f.id}` === path);

/** Nombre de lo que cambia: el del campo o el del impuesto, o «Descripción». */
export function lineLabel(line: Pick<ProposalLine, 'path' | 'name'>, ctx: ValueCtx): string {
  if (line.path.startsWith('tax:')) return line.name || ctx.t('review.path.tax');
  if (line.path.startsWith('contact:')) return ctx.t(`review.sheet.${line.path.slice('contact:'.length)}`);
  if (!line.path.startsWith('field:')) return ctx.t(`review.path.${line.path}`);
  return fieldOf(line.path, ctx)?.label ?? ctx.t('review.path.field');
}

/** Un valor como se lee. null: vacío. */
export function valueText(value: ProposalValue, path: string, ctx: ValueCtx): string | null {
  if (value === null || value === '') return null;
  if (typeof value === 'string') return path === 'contact:kind' ? ctx.t(`review.contactKind.${value}`) : value;
  switch (value.type) {
    case 'text':
      return value.value === '' ? null : value.value;
    case 'number':
      return String(value.value);
    case 'date':
      return ctx.date(value.value);
    case 'bool':
      return ctx.t(value.value ? 'review.yes' : 'review.no');
    case 'list':
      return fieldOf(path, ctx)?.options.find((o) => o.id === value.optionId)?.label ?? null;
    case 'tax':
    case 'money':
      return ctx.money(value.amountMinor);
  }
}

const isTax = (v: ProposalValue): v is Extract<ProposalValue, { type: 'tax' }> => v !== null && typeof v === 'object' && v.type === 'tax';

/** Antes y después de una línea. Una opción que el contador creó aún no está en el libro: lleva su nombre puesto. */
export function beforeAfter(line: ProposalLine, ctx: ValueCtx): { before: string | null; after: string | null } {
  // El mismo impuesto sobre otra base: sin decir la base, el antes y el después se leerían iguales.
  if (isTax(line.old) && isTax(line.new) && line.old.amountMinor === line.new.amountMinor) {
    const [before, after] = [line.old, line.new].map((x) => ctx.t('review.taxOver', { amount: ctx.money(x.amountMinor), base: ctx.money(x.baseMinor) }));
    return { before: before!, after: after! };
  }
  return { before: valueText(line.old, line.path, ctx), after: line.label ?? valueText(line.new, line.path, ctx) };
}

const kindOf = (p: Proposal): GroupKind => (p.op !== 'option' ? p.op : p.option?.contact === false ? 'option' : 'contact');

export function groupProposals(proposals: readonly Proposal[], ctx: ValueCtx): ProposalGroup[] {
  const groups = new Map<string, ProposalGroup>();
  for (const p of proposals) {
    const only = p.op === 'classify' && p.lines.length === 1 ? p.lines[0] : undefined;
    const common = only === undefined ? null : { label: lineLabel(only, ctx), value: beforeAfter(only, ctx).after };
    const kind = kindOf(p);
    const key = only === undefined ? kind : `classify|${only.path}|${common?.value ?? ''}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { key, kind, common, items: [p] });
    else group.items.push(p);
  }
  return [...groups.values()].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || b.items.length - a.items.length);
}

/** Mes de la devolución: el que se propone cerrar o, si no, el del último movimiento que toca. */
export function reviewPeriod(proposals: readonly Proposal[], closeThrough: string | null, today: string): string {
  if (closeThrough !== null) return closeThrough.slice(0, 7);
  const dates = proposals.flatMap((p) => p.entry?.date ?? p.movement?.date ?? []);
  return (dates.sort().at(-1) ?? today).slice(0, 7);
}
