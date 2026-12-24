// Una línea del banco sin resolver: lo que dice el banco, lo que propone Cuadra y un botón para aceptarlo.
import { ArrowLeftRight, CalendarPlus, Check, EyeOff, Handshake, Link2, ListPlus, Unlink } from 'lucide-react';
import { memo, useEffect, useRef, type ReactNode } from 'react';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { OptionPicker } from '../../../app/data/pickers';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { Id, StatementLineView, StatementMovement } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, EditableValue, KindBadge, ListItem, Menu, normalizeForSearch, type ListItemProps, type MenuItem } from '../../../ui';
import { categoryOf, dateOf, offerOf, shut, type Offer } from '../logic/desk';
import type { Desk } from './useDesk';
import { useRowName } from './useRowName';

/** Lo que pide una hoja aparte. */
export type Asking = { what: 'leave' | 'transfer' | 'debt'; line: StatementLineView };

export interface LineRowProps {
  desk: Desk;
  line: StatementLineView;
  editable: boolean;
  /** El movimiento del libro del que habla la fila: el que se le parece o el que se propone. */
  about: StatementMovement | undefined;
  /** Es la que se está emparejando al lado. */
  selected: boolean;
  onAccept: (line: StatementLineView) => void;
  onAsk: (asking: Asking) => void;
  onPair: (line: StatementLineView) => void;
  /** Lo hace y pasa a la siguiente. */
  onDo: (line: StatementLineView, act: () => Promise<boolean>) => void;
  place?: ListItemProps['place'];
}

/** De la mesa entera, cada fila mira lo suyo: marcar una casilla no repinta las demás. Las funciones no cambian. */
const same = (a: LineRowProps, b: LineRowProps): boolean =>
  a.line === b.line && a.about === b.about && a.selected === b.selected && a.editable === b.editable && a.place === b.place &&
  a.desk.ctx === b.desk.ctx && a.desk.failed === b.desk.failed && a.desk.category === b.desk.category && a.desk.taxes === b.desk.taxes &&
  a.desk.today === b.desk.today && a.desk.waiting(a.line.id) === b.desk.waiting(b.line.id);

export const LineRow = memo(function LineRow({ desk, line, editable, about, selected, onAccept, onAsk, onPair, onDo, place }: LineRowProps) {
  const t = useT();
  const go = useGo();
  const currency = useCurrency();
  const { offer, to, says } = useOffer(desk, line, about);
  const waiting = desk.waiting(line.id);
  const name = useRowName(desk.today)(line.description, line.date, line.amountMinor);
  const failed = desk.failed.get(line.id);
  const date = dateOf(line, desk.ctx);
  const records = offer === null || offer.do === 'record';
  /** No hay día en que anotarla: solo queda emparejarla o dejarla fuera. */
  const nowhere = shut(line, desk.ctx);
  const withCategory = desk.category !== null && (offer === null || (offer.do === 'record' && offer.proposal.as === 'movement'));

  const more: MenuItem[] = [
    { id: 'pair', label: t('reconciliation.do.pair'), icon: Link2, onSelect: () => onPair(line) },
    ...(offer?.do === 'changed' ? [{ id: 'release', label: t('reconciliation.do.release'), icon: Unlink, onSelect: () => onDo(line, () => desk.release(line)) }] : []),
    ...(line.state !== 'pending'
      ? []
      : [
          ...(nowhere
            ? []
            : [
                { id: 'transfer', label: t('reconciliation.do.transfer'), icon: ArrowLeftRight, onSelect: () => onAsk({ what: 'transfer', line }) },
                { id: 'debt', label: t('reconciliation.do.debt'), icon: Handshake, onSelect: () => onAsk({ what: 'debt', line }) },
                ...(offer !== null && !(offer.do === 'record' && offer.proposal.as === 'movement') ? [{ id: 'new', label: t('reconciliation.do.asNew'), icon: ListPlus, onSelect: () => onDo(line, () => desk.accept(line, { as: 'movement' })) }] : []),
              ]),
          ...(date !== line.date && records ? [{ id: 'today', label: t('reconciliation.do.today'), icon: CalendarPlus, onSelect: () => onDo(line, () => desk.accept(line, { date: desk.today })) }] : []),
          { id: 'leave', label: t('reconciliation.do.leave'), icon: EyeOff, onSelect: () => onAsk({ what: 'leave', line }) },
        ]),
  ];

  const act = () => (offer?.do === 'look' || offer?.do === 'changed' ? (to === null ? undefined : go(to)) : onAccept(line));
  const verb = offer?.do === 'look' || offer?.do === 'changed' ? 'look' : offer?.do === 'match' ? 'match' : 'record';

  return (
    <ListItem
      className="rec-line"
      rowId={line.id}
      name={name}
      selected={selected}
      lead={<KindBadge kind={offer?.do === 'record' && offer.proposal.as === 'transfer' ? 'transfer' : line.amountMinor < 0 ? 'expense' : 'income'} iconOnly size="mark" />}
      title={line.description}
      meta={
        <>
          {formatShortDate(line.date, desk.today)}
          {failed === undefined ? (
            says.map((s, i) => (
              <span key={i} className={s.warn === true ? 'rec-warn' : undefined}>
                {' · '}
                {s.text}
              </span>
            ))
          ) : (
            <span className="rec-warn" role="alert">
              {' · '}
              {failed}
            </span>
          )}
        </>
      }
      trailing={<AmountText minor={line.amountMinor} currency={currency} kind={line.amountMinor < 0 ? 'expense' : 'income'} />}
      wrap
      {...(to === null ? {} : { href: hrefOf(to), onOpen: () => go(to) })}
      {...(place === undefined ? {} : { place })}
      {...(!editable
        ? {}
        : {
            control: (
              <>
                {withCategory && desk.category !== null ? <CategoryCell desk={desk} line={line} /> : null}
                <Button data-accept="" loading={waiting} disabled={verb === 'record' && nowhere} aria-label={`${t(`reconciliation.do.${verb}`)}: ${name}`} onClick={act}>
                  {withCategory ? <Check className="rec-accept__mark" aria-hidden="true" /> : null}
                  <span className="rec-accept__word">{t(`reconciliation.do.${verb}`)}</span>
                </Button>
                <Menu label={t('reconciliation.do.more', { name })} items={more} />
              </>
            ),
          })}
    />
  );
}, same);

/** La categoría, en la propia fila: se toca, se elige y el foco vuelve al botón de aceptar. */
function CategoryCell({ desk, line }: { desk: Desk; line: StatementLineView }) {
  const t = useT();
  const { category } = desk;
  const root = useRef<HTMLSpanElement>(null);
  if (category === null) return null;
  const value = categoryOf(line, desk.ctx);
  const label = category.options.find((o) => o.id === value)?.label ?? '';
  return (
    <span ref={root} className="rec-cat">
      <EditableValue
        label={category.label}
        value={label}
        placeholder={t('reconciliation.category.add')}
        picks
        onSave={() => undefined}
        editor={({ cancel }) => (
          <OpenAtOnce>
            <OptionPicker
              field={category}
              label={category.label}
              value={value}
              kinds={[line.amountMinor < 0 ? 'expense' : 'income']}
              onChange={(optionId) => {
                desk.choose(line.id, optionId);
                cancel();
                const row = root.current?.closest('[data-row]');
                requestAnimationFrame(() => row?.querySelector<HTMLElement>('[data-accept]')?.focus());
              }}
              onClear={() => {
                desk.choose(line.id, null);
                cancel();
              }}
            />
          </OpenAtOnce>
        )}
      />
    </span>
  );
}

/** Tocar la categoría ya es pedir la lista: sin esto haría falta un segundo toque. */
function OpenAtOnce({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => ref.current?.querySelector('input')?.click(), []);
  return (
    <span ref={ref} className="rec-cat__open">
      {children}
    </span>
  );
}

interface Said {
  text: string;
  warn?: boolean;
}

/** Lo que propone la fila, dicho en una frase, y qué abre tocarla. */
function useOffer(desk: Desk, line: StatementLineView, about: StatementMovement | undefined): { offer: Offer | null; to: string | null; says: Said[] } {
  const t = useT();
  const ws = useWorkspaceId();
  const money = useMoneyFormat();
  const offer = offerOf(line);
  const { today } = desk;
  const movementPath = (id: Id) => hrefFor({ type: 'movement', id }, ws);
  const date = dateOf(line, desk.ctx);
  const closed: Said[] = shut(line, desk.ctx)
    ? [{ text: t('errors.period_closed'), warn: true }]
    : date === line.date
      ? []
      : [{ text: t('reconciliation.say.closed', { date: formatShortDate(date, today) }), warn: true }];

  if (offer === null) return { offer, to: null, says: closed };
  if (offer.do === 'changed') return { offer, to: movementPath(offer.movement.id), says: [{ text: t('reconciliation.say.changed', { amount: money(offer.movement.amountMinor), name: offer.movement.description }), warn: true }] };
  if (offer.do === 'look') {
    const why = t(`reconciliation.near.${offer.near.why}`);
    return { offer, to: movementPath(offer.near.movementId), says: [{ text: about === undefined ? why : t('reconciliation.say.near', { why, name: about.description, amount: money(Math.abs(about.amountMinor)) }), warn: true }] };
  }
  const p = offer.proposal;
  if (p.as === 'match') {
    const first = p.transactionIds[0];
    const doubt = p.reasons.find((r) => r.code === 'several_alike' || r.code === 'sum');
    return {
      offer,
      to: first === undefined ? null : movementPath(first),
      says: [
        { text: about === undefined ? t('reconciliation.propose.match') : t('reconciliation.say.match', { name: about.description, date: formatShortDate(about.date, today) }) },
        ...(doubt === undefined ? [] : [{ text: t(`reconciliation.reason.${doubt.code}`, { ...doubt } as Record<string, string | number>) }]),
      ],
    };
  }
  if (p.as === 'schedule') return { offer, to: hrefFor({ type: 'schedule', id: p.scheduleId, dueDate: p.dueDate }, ws), says: [{ text: t('reconciliation.propose.schedule', { description: p.description }) }, ...(p.sameAmount ? [] : [{ text: t('reconciliation.say.expected', { amount: money(p.expectedMinor) }) }]), ...closed] };
  if (p.as === 'debt') return { offer, to: hrefFor({ type: 'debt', id: p.debtId }, ws), says: [{ text: t('reconciliation.propose.debt', { name: p.name }) }, ...closed] };
  if (p.as === 'transfer') return { offer, to: hrefFor({ type: 'account', id: p.otherAccountId }, ws), says: [{ text: t('reconciliation.propose.transfer', { description: p.description }) }, ...closed] };
  // Lo que se anotaría se dice si no es lo mismo que ya pone el banco.
  const same = normalizeForSearch(p.description) === normalizeForSearch(line.description);
  const taxes = desk.ctx.taxes ? p.taxIds.flatMap((id) => desk.taxes.find((x) => x.id === id)?.name ?? []) : [];
  return {
    offer,
    to: null,
    says: [...(same ? [] : [{ text: t('reconciliation.propose.movement', { description: p.description }) }]), ...taxes.map((name) => ({ text: t('reconciliation.say.with', { name }) })), ...closed],
  };
}
