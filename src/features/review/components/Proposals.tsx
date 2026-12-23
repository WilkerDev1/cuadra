// Propuestas por grupos, con su antes y su después. La misma vista para quien decide (con casilla) y para quien devuelve.
import { useState, type ReactNode } from 'react';
import type { Currency, Proposal } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Button, Checkbox } from '../../../ui';
import type { Book } from '../data';
import { beforeAfter, lineLabel, type ProposalGroup, type ValueCtx } from '../logic/proposals';

/** Filas a la vista de un grupo antes de pedir más: una pantalla de teléfono, no un rollo. */
const FIRST = 3;
const STEP = 50;

export interface Picker {
  isOn: (index: number) => boolean;
  set: (indexes: readonly number[], on: boolean) => void;
}

export interface ProposalsCtx {
  book: Book;
  values: ValueCtx;
  currency: Currency;
}

export function useGroupTitle() {
  const t = useT();
  return (g: ProposalGroup): string => {
    if (g.common === null) return t(`review.group.${g.kind}`, { n: g.items.length });
    return g.common.value === null ? t('review.group.clear', { field: g.common.label }) : g.common.value;
  };
}

export function ProposalGroupView({ group, ctx, picker }: { group: ProposalGroup; ctx: ProposalsCtx; picker?: Picker }) {
  const t = useT();
  const title = useGroupTitle()(group);
  const [shown, setShown] = useState(FIRST);
  // Esconder una sola fila tras un botón ocupa lo mismo que enseñarla.
  const visible = group.items.length <= shown + 1 ? group.items : group.items.slice(0, shown);
  const left = group.items.length - visible.length;
  const indexes = group.items.map((p) => p.index);
  const on = picker === undefined ? 0 : indexes.filter(picker.isOn).length;
  const count = t(group.kind === 'contact' || group.kind === 'option' ? 'review.countOptions' : 'review.count', { n: group.items.length });
  return (
    <fieldset className="rev-group">
      <legend className="visually-hidden">{`${title}, ${count}`}</legend>
      <div className="rev-group__head">
        {picker === undefined || group.items.length === 1 ? (
          <span className="rev-group__title">{title}</span>
        ) : (
          <Checkbox className="rev-group__all" label={<span className="rev-group__title">{title}</span>} checked={on === indexes.length} indeterminate={on > 0 && on < indexes.length} onChange={(v) => picker.set(indexes, v)} />
        )}
        {group.items.length === 1 ? null : <span className="rev-group__count num">{count}</span>}
      </div>
      <div className="rev-rows">
        {visible.map((p) => {
          const body = <ProposalBody proposal={p} ctx={ctx} named={group.common === null} />;
          return picker === undefined ? (
            <div key={p.index} className="rev-row">
              {body}
            </div>
          ) : (
            <Checkbox key={p.index} className="rev-row" label={body} checked={picker.isOn(p.index)} onChange={(v) => picker.set([p.index], v)} />
          );
        })}
      </div>
      {left > 0 ? (
        <Button variant="ghost" size="sm" className="rev-group__more" onClick={() => setShown(shown === FIRST ? STEP : shown + STEP)}>
          {t('review.more', { n: Math.min(left, shown === FIRST ? STEP - FIRST : STEP) })}
        </Button>
      ) : null}
    </fieldset>
  );
}

/** Movimiento (o asiento) y lo que cambia. `named`: dice qué dato es, porque el grupo no lo dice. */
export function ProposalBody({ proposal: p, ctx, named, after }: { proposal: Proposal; ctx: ProposalsCtx; named: boolean; after?: ReactNode }) {
  const t = useT();
  const account = (id: string) => ctx.book.accounts.find((a) => a.id === id)?.name ?? '';
  if (p.entry !== null) {
    return (
      <span className="rev-line">
        <span className="rev-line__top">
          <span className="rev-line__name">{p.entry.memo}</span>
          <AmountText minor={p.entry.totalMinor} currency={ctx.currency} neutral />
        </span>
        <span className="rev-line__meta">{formatDate(p.entry.date)}</span>
        {p.entry.lines.map((l, i) => (
          <span key={i} className="rev-line__meta rev-line__entry">
            <span>{l.name}</span>
            <span>{t(l.debitMinor > 0 ? 'review.debit' : 'review.credit')}</span>
            <AmountText minor={l.debitMinor > 0 ? l.debitMinor : l.creditMinor} currency={ctx.currency} symbol={false} neutral />
          </span>
        ))}
        {after}
      </span>
    );
  }
  if (p.option !== null) {
    const o = p.option;
    return (
      <span className="rev-line">
        <span className="rev-line__name">{o.label}</span>
        <span className="rev-line__meta">{t(o.isNew ? 'review.option.new' : o.contact ? 'review.option.contact' : 'review.option.of', { field: ctx.book.fields.find((f) => f.id === o.fieldId)?.label ?? '' })}</span>
        {p.lines.map((l) => (
          <Change key={l.path} line={l} ctx={ctx.values} named isNew={o.isNew} />
        ))}
        {after}
      </span>
    );
  }
  const m = p.movement;
  if (m === null) return <span className="rev-line__name">{t('review.gone')}</span>;
  const place = p.toAccountId === null ? account(m.accountId) : `${account(m.accountId)} → ${account(p.toAccountId)}`;
  return (
    <span className="rev-line">
      <span className="rev-line__top">
        <span className="rev-line__name">{m.description.trim() === '' ? t(`review.kind.${m.kind}`) : m.description}</span>
        <AmountText minor={m.amountMinor} currency={ctx.currency} {...(m.kind === 'opening' ? { neutral: true } : { kind: m.kind })} />
      </span>
      <span className="rev-line__meta">{[formatDate(m.date), place].filter((x) => x !== '').join(' · ')}</span>
      {p.op === 'void' ? null : p.lines.map((l) => <Change key={l.path} line={l} ctx={ctx.values} named={named} isNew={p.op === 'add'} />)}
      {after}
    </span>
  );
}

function Change({ line, ctx, named, isNew }: { line: Proposal['lines'][number]; ctx: ValueCtx; named: boolean; isNew: boolean }) {
  const t = useT();
  const { before, after } = beforeAfter(line, ctx);
  return (
    <span className="rev-change">
      {named ? <span className="rev-change__label">{lineLabel(line, ctx)}</span> : null}
      {isNew ? null : (
        <>
          <span className="visually-hidden">{t('review.before')} </span>
          {before === null ? <span className="rev-change__none">{t('review.empty')}</span> : <del>{before}</del>}
          <span aria-hidden="true">→</span>
          <span className="visually-hidden"> {t('review.after')} </span>
        </>
      )}
      {after === null ? <span className="rev-change__none">{t('review.empty')}</span> : <ins>{after}</ins>}
    </span>
  );
}
