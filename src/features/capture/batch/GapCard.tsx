// Cuánto falta o sobra para lo que suma el papel: la cifra por la que se abre la hoja. Sin filas, pide esa suma; sin papel,
// dice cuánto va. Al cuadrar delante de la persona, el sello.
import { Fragment, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { batchBalanced, playMoment, useMoment } from '../../../app/moments';
import { useT } from '../../../i18n';
import { AmountText, Button, Input, Stamp, cx, formatExpression } from '../../../ui';
import { withThousands } from '../../../ui/domain/typedAmount';
import { unfinished } from '../logic/count';
import { COL_AMOUNT } from '../logic/grid';
import { COL_ACCOUNT, routeText } from '../logic/sheet';
import type { ManySheet } from './useManySheet';

export interface GapCardProps {
  sheet: ManySheet;
  /** Poco sitio: el papel a la vista o el teclado abierto. */
  slim?: boolean;
  /** Abre de qué es la suma. Sin él, ya está a la vista. */
  onParts?: (() => void) | undefined;
  paperRef?: RefObject<HTMLInputElement | null>;
}

export function GapCard({ sheet, slim = false, onParts, paperRef }: GapCardProps) {
  const t = useT('capture');
  const { count, gap, paper, currency } = sheet;
  const id = useId();
  const square = gap.state === 'square';
  const before = useRef(square);
  useLayoutEffect(() => {
    const moment = square && !before.current ? batchBalanced(id, count.sumMinor, paper.minor ?? 0) : null;
    before.current = square;
    if (moment !== null) playMoment(moment);
  }, [square, id, count.sumMinor, paper.minor]);
  const play = useMoment('batch_balanced', id, { spoken: true }) === 'play';

  const written = sheet.results.some((r) => r.state !== 'blank');
  if (!written) {
    return (
      <section className={cx('bt-gap', 'bt-gap--ask', slim && 'bt-gap--slim')} aria-label={t('many.gap')}>
        <PaperTotal sheet={sheet} big {...(paperRef === undefined ? {} : { inputRef: paperRef })} />
      </section>
    );
  }
  const label = t(`many.state.${gap.state}`);
  const shown = gap.state === 'over' || gap.state === 'short' ? gap.minor : count.sumMinor;
  // La que se está escribiendo y ya se entiende no está «sin terminar».
  const { noAmount } = sheet.live.count;
  const left = unfinished(sheet.live.count) - noAmount;
  const waiting = [
    count.asks > 0 ? t('many.asks', { n: count.asks }) : null,
    noAmount > 0 ? t('many.noAmountN', { n: noAmount }) : null,
    left > 0 ? t('many.left', { n: left }) : null,
  ].filter((text) => text !== null);
  const sumName = t(sheet.mode === 'in' ? 'many.sum.in' : sheet.mode === 'out' ? 'many.sum.out' : count.oneSide ? 'many.sum.plain' : 'many.sum.left');
  const sum = <AmountText minor={count.sumMinor} currency={currency} neutral onForest reveal symbol={false} />;
  return (
    <section className={cx('bt-gap', square && 'is-square', slim && 'bt-gap--slim')} data-long={sheet.money(shown).length > 12 || undefined} aria-label={t('many.gap')}>
      {square ? <Stamp play={play} size="var(--bt-stamp)" label={t('tape.squareLabel')} /> : null}
      <div className="bt-gap__main" role="status" aria-live="polite">
        <span className="bt-gap__label">{label}</span>
        <span className="bt-gap__fig">
          <AmountText minor={shown} currency={currency} size="l" neutral onForest reveal animate highlight={gap.state === 'over' || gap.state === 'short'} highlightKey={gap.state} />
        </span>
        {gap.state !== 'square' && waiting.length > 0 ? <span className="bt-gap__left">{waiting.join(' · ')}</span> : null}
      </div>
      <dl className="bt-gap__facts">
        {/* Completando un lote guardado a medias se dice solo lo que falta por cuadrar: la suma mezclaba lo ya anotado. */}
        {!sheet.completing && (gap.state === 'over' || gap.state === 'short') ? (
          <div>
            <dt>{sumName}</dt>
            <dd className="num">{onParts === undefined ? sum : <button type="button" className="bt-gap__why" aria-label={t('many.why')} onClick={onParts}>{sum}</button>}</dd>
          </div>
        ) : null}
        <div>
          <PaperTotal sheet={sheet} {...(paperRef === undefined ? {} : { inputRef: paperRef })} />
        </div>
      </dl>
      <Hint sheet={sheet} />
    </section>
  );
}

/** Las piezas de una frase con sitio para resaltarlas: «Con {amount} en {name} cuadra». */
const pieces = (text: string, parts: Record<string, ReactNode>): ReactNode[] => text.split(/(\{\w+\})/).map((piece, i) => <Fragment key={i}>{parts[piece.slice(1, -1)] ?? piece}</Fragment>);

/** La única explicación de que no cuadre, cuando el libro la encuentra, y el arreglo a un toque (se puede deshacer). */
function Hint({ sheet }: { sheet: ManySheet }) {
  const t = useT('capture');
  const { hint, money } = sheet;
  if (hint === null) return null;
  const result = sheet.results.find((r) => r.id === hint.rowId);
  if (result === undefined) return null;
  const name = <b>{result.description}</b>;
  const moved = result.kind === 'transfer';
  const blanks = { name: '{name}', amount: '{amount}', now: '{now}' };
  const key = hint.kind === 'swap' ? 'many.hint.swap' : hint.kind === 'duplicate' ? 'many.hint.duplicate' : moved ? 'many.hint.signMove' : result.kind === 'income' ? 'many.hint.signOut' : 'many.hint.signIn';
  const fix = () => {
    if (hint.kind === 'swap') sheet.writeCell(hint.rowId, COL_AMOUNT, money(hint.suggestedMinor));
    else if (hint.kind === 'duplicate') sheet.remove([hint.rowId]);
    else if (!moved) sheet.writeKind([hint.rowId], result.kind === 'income' ? 'expense' : 'income');
    else {
      // La transferencia, al revés: la que recibía pasa a pagar. De la cuenta de todas no se escribe el nombre.
      const nameOf = (id: string | null) => sheet.accounts.find((a) => a.id === id)?.name ?? '';
      sheet.writeCell(hint.rowId, COL_ACCOUNT, routeText(result.toId === sheet.data.accountId ? '' : nameOf(result.toId), nameOf(result.accountId)));
    }
  };
  return (
    <div className="bt-hint">
      <p>{pieces(t(key, blanks), { name, amount: <b className="num">{hint.kind === 'swap' ? money(hint.suggestedMinor) : ''}</b>, now: <span className="num">{money(hint.amountMinor)}</span> })}</p>
      <Button variant="on-forest" size="sm" onClick={fix}>{t(hint.kind === 'duplicate' ? 'many.hint.remove' : 'many.hint.change')}</Button>
    </div>
  );
}

/** «El papel suma…»: un campo de verdad, también cuando va pequeño junto a la cifra. */
function PaperTotal({ sheet, big = false, inputRef }: { sheet: ManySheet; big?: boolean; inputRef?: RefObject<HTMLInputElement | null> }) {
  const t = useT('capture');
  const id = useId();
  const [touched, setTouched] = useState(false);
  const { paper, locale, currency } = sheet;
  const bad = touched && paper.status === 'invalid';
  return (
    <div className={cx('bt-paper', big && 'bt-paper--big', bad && 'is-bad')}>
      <label htmlFor={id}>{t(big ? 'many.paperSum' : 'many.paperShort')}</label>
      <Input
        id={id}
        {...(inputRef === undefined ? {} : { ref: inputRef })}
        className="num"
        data-paper-total=""
        inputMode="decimal"
        autoComplete="off"
        enterKeyHint="done"
        placeholder={big ? sheet.money(0) : t('many.paperPut')}
        readOnly={paper.locked}
        {...(big ? { prefix: currency.symbol ?? currency.code } : {})}
        aria-invalid={bad}
        value={paper.text}
        onFocus={() => {
          sheet.mark();
          setTouched(false);
        }}
        onChange={(e) => sheet.set('paper', withThousands(e.currentTarget.value, locale), { quiet: true })}
        onBlur={() => {
          if (paper.locked) return;
          setTouched(true);
          if (paper.minor !== null) sheet.set('paper', paper.minor === 0 ? '0' : sheet.money(paper.minor), { quiet: true });
          else if (paper.status === 'invalid' && paper.expr !== '') sheet.set('paper', formatExpression(paper.expr, locale), { quiet: true });
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.nativeEvent.isComposing) document.querySelector<HTMLInputElement>('[data-write]')?.focus();
        }}
      />
      {bad ? <span className="bt-paper__bad" role="alert">{t('amount.invalid')}</span> : null}
    </div>
  );
}
