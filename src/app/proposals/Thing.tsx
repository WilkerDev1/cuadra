// Una cosa que una IA quiere cambiar, con su distintivo, su cuenta y su persona ya buscados. Entera (`ThingEntry`) o en un
// renglón (`ThingRow`): la misma pinta que tendrá en el libro.
import type { ReactNode } from 'react';
import { useCategoryIn } from '../data/categories';
import { useAccounts, useCurrency, useFields, useMoneyFormat, useTransaction } from '../data/hooks';
import { thingMark } from '../registry/marks';
import { useToday } from '../state/day';
import { hrefOf } from '../registry/links';
import { useT } from '../../i18n';
import { formatRelativeDay } from '../../i18n/format';
import { AmountText, CategoryMark, KindBadge, PencilEntry, PencilRow, PersonMark, TintMark, type AmountSize, type PencilChange } from '../../ui';
import type { ProposedThing } from './read';

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** `brief`: en un renglón, la fecha solo si no es de hoy. */
function useLook(t: ProposedThing, brief = false) {
  const accounts = useAccounts({ includeArchived: true }).data;
  const fields = useFields({ includeInactive: true }).data ?? [];
  const today = useToday();
  const categoryIn = useCategoryIn();
  // De lo que ya estaba solo llega lo que cambia: su categoría y su persona se leen de donde está.
  const old = useTransaction(t.deed !== 'add' && t.entityType === 'transaction' ? t.entityId : null).data;
  const values = { ...(old?.values ?? {}), ...t.values };
  const contact = fields.flatMap((f) => { const v = f.role === 'contact' ? values[f.id] : undefined; return v?.type === 'list' ? f.options.filter((o) => o.id === v.optionId) : []; })[0];
  const category = t.parts.length > 0 ? null : categoryIn(values);
  const name = (id: string | null) => accounts?.find((a) => a.id === id)?.name;
  const [from, to] = [name(t.accountId ?? old?.accountId ?? null), name(t.toAccountId)];
  const m = thingMark(t.entityType);
  const mark = (large: boolean): ReactNode => {
    const size = large ? { size: 'lg' as const } : {};
    if (t.contact || t.debt !== null) return <PersonMark id={contact?.id ?? t.entityId ?? t.id} name={contact?.label ?? t.title} {...size} />;
    if (t.parts.length > 0 && contact !== undefined) return <PersonMark id={contact.id} name={contact.label} {...size} />;
    if (category !== null) return <CategoryMark category={category} {...size} />;
    return t.kind !== null ? <KindBadge kind={t.kind} iconOnly size="mark" /> : <TintMark icon={m.icon} tint={m.tint} />;
  };
  const date = t.date ?? old?.date ?? null;
  return {
    mark,
    meta: [
      t.kind === null && t.lines.length === 0 ? t.did : null,
      contact === undefined || contact.label === t.title || t.debt !== null ? null : contact.label,
      category?.label,
      from !== undefined && to !== undefined ? `${from} → ${to}` : from,
      date === null || (brief && date === today) ? null : cap(formatRelativeDay(date, today)).replaceAll(' ', '\u00a0'),
    ].filter((x): x is string => x != null && x !== ''),
  };
}

/** Lo que mueve dinero lleva su signo y su color; el monto de un fijo o de un tope es un dato. */
function Figure({ thing, minor, size, old = false, rule = false }: { thing: ProposedThing; minor: number; size: AmountSize; old?: boolean; rule?: boolean }) {
  const currency = useCurrency();
  const plain = old || thing.kind === null;
  return <AmountText minor={minor} currency={currency} size={size} voided={old || thing.deed === 'void'} {...(plain ? { neutral: true } : { kind: thing.kind! })} {...(rule ? { rule: 'double' } : {})} />;
}

/** El punto se queda con lo de delante: nunca empieza un renglón. */
const DOT = '\u00a0· ';
const TITLE = new Set(['description', 'name', 'contact:name', 'label']);

/** Si lo que cambia es el nombre, el viejo va tachado en su mismo sitio y no se repite debajo. */
const renameIn = (x: ProposedThing) => (x.deed === 'edit' ? x.lines.find((l) => TITLE.has(l.path) && l.new === x.title) : undefined);

export function ThingEntry({ thing: x, open }: { thing: ProposedThing; open?: ReactNode }) {
  const t = useT('assistant');
  const money = useMoneyFormat();
  const currency = useCurrency();
  const categoryIn = useCategoryIn();
  const { mark, meta } = useLook(x);
  const renamed = renameIn(x);
  const lines = x.lines.filter((l) => l !== renamed);
  // Sin dinero de por medio, manda el dato que cambia.
  const lead = x.minor === null && x.deed === 'edit' && lines.length === 1 ? lines[0] : undefined;
  const changes: PencilChange[] = [
    ...(x.debt === null || x.debt.beforeMinor === null ? [] : [{ key: 'debt', label: t(`debt.${x.debt.side}`), old: money(x.debt.beforeMinor), now: money(x.debt.afterMinor) }]),
    ...(lead === undefined ? lines : []).map((l, i) => ({ key: `${l.path} ${i}`, label: l.label, old: l.old, now: l.new })),
  ];
  return (
    <PencilEntry
      mark={mark(true)}
      title={x.title}
      struck={x.deed === 'void'}
      {...(renamed?.old == null ? {} : { was: renamed.old })}
      {...(lead !== undefined ? { meta: lead.label } : meta.length === 0 ? {} : { meta: meta.join(DOT) })}
      {...(x.minor !== null
        ? { figure: <Figure thing={x} minor={x.minor} size="l" />, ...(x.wasMinor === null ? {} : { figureWas: <Figure thing={x} minor={x.wasMinor} size="m" old /> }) }
        : lead !== undefined
          ? { figure: <span className="ui-pencil__text">{lead.new ?? t('remove')}</span>, ...(lead.old === null ? {} : { figureWas: <span className="ui-pencil__text">{lead.old}</span> }) }
          : {})}
      parts={x.parts.map((p) => {
        const c = categoryIn(p.values);
        return { key: p.id, label: c?.label ?? t('noCategory'), ...(c === null ? {} : { mark: <CategoryMark category={c} size="sm" /> }), amount: <AmountText minor={p.minor} currency={currency} neutral /> };
      })}
      changes={changes}
      quote={x.reason}
      open={open}
    />
  );
}

export function ThingRow({ thing: x, to = null, undone = false }: { thing: ProposedThing; to?: string | null; undone?: boolean }) {
  const { mark, meta } = useLook(x, true);
  const renamed = renameIn(x);
  const lines = x.deed === 'edit' ? x.lines.filter((l) => l !== renamed) : [];
  const shown = undone ? { ...x, deed: 'void' as const } : x;
  return (
    <PencilRow
      mark={mark(false)}
      title={to === null ? x.title : <a className="ui-pencil__link" href={hrefOf(to)}>{x.title}</a>}
      struck={shown.deed === 'void'}
      {...(renamed?.old == null ? {} : { was: renamed.old })}
      {...(meta.length === 0 ? {} : { meta: meta.join(DOT) })}
      changes={lines.map((l, i) => ({ key: `${l.path} ${i}`, label: l.label, old: l.old, now: l.new }))}
      {...(x.minor === null ? {} : { amount: <Figure thing={shown} minor={x.minor} size="m" />, ...(x.wasMinor === null ? {} : { amountWas: <Figure thing={x} minor={x.wasMinor} size="row" old /> }) })}
    />
  );
}
