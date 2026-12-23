// Lo que hay en la gaveta: cuántos de cada billete, o solo el total. Enter baja a la siguiente pieza.
import { Minus, Plus } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';
import { useCurrency } from '../../../app/data/hooks';
import type { Denomination } from '../../../core';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { AmountText, Field, IconButton, Input } from '../../../ui';
import { pieceText, quantityOf, stepQuantity, type CountDraft } from '../logic/count';

export interface CountPiecesProps {
  draft: CountDraft;
  patch: (part: Partial<CountDraft>) => void;
  denominations: readonly Denomination[] | null;
  error: string | null;
  /** Enter en la última pieza. */
  onDone: () => void;
}

export function CountPieces({ draft, patch, denominations, error, onDone }: CountPiecesProps) {
  const t = useT();
  const currency = useCurrency();
  const host = useRef<HTMLDivElement>(null);
  if (draft.by === 'total' || denominations === null)
    return (
      <Field id="count-total" label={t('cash.total')} error={error ?? undefined}>
        <Input
          className="count-total"
          value={draft.total}
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          autoFocus
          prefix={currency.symbol ?? currency.code}
          onChange={(e) => patch({ total: e.currentTarget.value })}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            onDone();
          }}
        />
      </Field>
    );
  const focus = (index: number) => {
    const input = host.current?.querySelectorAll<HTMLInputElement>('input')[index];
    input?.focus();
    return input !== undefined;
  };
  const set = (d: Denomination, text: string) => patch({ pieces: { ...draft.pieces, [d.valueMinor]: text } });
  const onKeyDown = (e: KeyboardEvent, d: Denomination, index: number) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!focus(index + 1)) onDone();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      set(d, stepQuantity(draft.pieces[d.valueMinor] ?? '', e.key === 'ArrowUp' ? 1 : -1));
    }
  };
  return (
    <div ref={host} className="count-pieces">
      {error === null ? null : (
        <p className="count-error" role="alert">
          {error}
        </p>
      )}
      {(['bill', 'coin'] as const).map((kind) => (
        <section key={kind} aria-labelledby={`count-${kind}`}>
          <h3 id={`count-${kind}`} className="t-title-sm">
            {t(kind === 'bill' ? 'cash.bills' : 'cash.coins')}
          </h3>
          <div className="count-list">
            {denominations.map((d, i) => (d.kind === kind ? <Piece key={d.valueMinor} piece={d} index={i} text={draft.pieces[d.valueMinor] ?? ''} last={i === denominations.length - 1} onText={(text) => set(d, text)} onKeyDown={(e) => onKeyDown(e, d, i)} /> : null))}
          </div>
        </section>
      ))}
    </div>
  );
}

function Piece({ piece, index, text, last, onText, onKeyDown }: { piece: Denomination; index: number; text: string; last: boolean; onText: (text: string) => void; onKeyDown: (e: KeyboardEvent) => void }) {
  const t = useT();
  const currency = useCurrency();
  const quantity = quantityOf(text);
  const value = pieceText(piece, currency, getLocale());
  return (
    <div className="count-piece">
      <span className="count-piece__value num" aria-hidden="true">
        {value}
      </span>
      <span className="count-piece__qty">
        <IconButton icon={Minus} label={t('cash.piece.less', { value })} tabIndex={-1} disabled={quantity === 0} onClick={() => onText(stepQuantity(text, -1))} />
        <input
          className="count-piece__input num"
          value={text}
          inputMode="numeric"
          enterKeyHint={last ? 'done' : 'next'}
          autoComplete="off"
          autoFocus={index === 0}
          data-autofocus={index === 0 ? '' : undefined}
          maxLength={5}
          placeholder="0"
          aria-label={t(`cash.piece.${piece.kind}`, { value })}
          aria-describedby={`count-sum-${piece.valueMinor}`}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => onText(e.currentTarget.value.replace(/\D/g, ''))}
          onKeyDown={onKeyDown}
        />
        <IconButton icon={Plus} label={t('cash.piece.more', { value })} tabIndex={-1} onClick={() => onText(stepQuantity(text, 1))} />
      </span>
      <span id={`count-sum-${piece.valueMinor}`} className="count-piece__sum">
        {quantity === 0 ? null : (
          <>
            <span className="visually-hidden">{t('cash.piece.sum', { amount: '' })}</span>
            <AmountText minor={piece.valueMinor * quantity} currency={currency} neutral symbol={false} size="table" />
          </>
        )}
      </span>
    </div>
  );
}
