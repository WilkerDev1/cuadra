// Cuánto falta o sobra para lo que suma el papel: la cifra por la que se abre la hoja. Sin filas, pide esa suma; sin papel,
// dice cuánto va. Al cuadrar delante de la persona, el sello.
import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { batchBalanced, playMoment, useMoment } from '../../../app/moments';
import { useT } from '../../../i18n';
import { AmountText, Input, Stamp, cx, formatExpression } from '../../../ui';
import { withThousands } from '../../../ui/domain/amountText';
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
  const { count, gap, paper, currency, data } = sheet;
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
  const left = sheet.live.count.lacks + sheet.live.count.bad;
  const sumName = t(data.mode === 'in' ? 'many.sum.in' : data.mode === 'out' ? 'many.sum.out' : count.oneSide ? 'many.sum.plain' : 'many.sum.left');
  const sum = <AmountText minor={count.sumMinor} currency={currency} neutral onForest reveal symbol={false} />;
  return (
    <section className={cx('bt-gap', square && 'is-square', slim && 'bt-gap--slim')} data-long={sheet.money(shown).length > 12 || undefined} aria-label={t('many.gap')}>
      {square ? <Stamp play={play} size="var(--bt-stamp)" label={t('tape.squareLabel')} /> : null}
      <div className="bt-gap__main" role="status" aria-live="polite">
        <span className="bt-gap__label">{label}</span>
        <span className="bt-gap__fig">
          <AmountText minor={shown} currency={currency} size="l" neutral onForest reveal animate highlight={gap.state === 'over' || gap.state === 'short'} highlightKey={gap.state} />
        </span>
        {gap.state !== 'square' && left + count.asks > 0 ? <span className="bt-gap__left">{count.asks > 0 ? t('many.asks', { n: count.asks }) : t('many.left', { n: left })}</span> : null}
      </div>
      <dl className="bt-gap__facts">
        {gap.state === 'over' || gap.state === 'short' ? (
          <div>
            <dt>{sumName}</dt>
            <dd className="num">{onParts === undefined ? sum : <button type="button" className="bt-gap__why" aria-label={t('many.why')} onClick={onParts}>{sum}</button>}</dd>
          </div>
        ) : null}
        <div>
          <PaperTotal sheet={sheet} {...(paperRef === undefined ? {} : { inputRef: paperRef })} />
        </div>
      </dl>
    </section>
  );
}

/** «El papel suma…»: un campo de verdad, también cuando va pequeño junto a la cifra. */
function PaperTotal({ sheet, big = false, inputRef }: { sheet: ManySheet; big?: boolean; inputRef?: RefObject<HTMLInputElement | null> }) {
  const t = useT('capture');
  const id = useId();
  const [touched, setTouched] = useState(false);
  const { paper, data, locale, currency } = sheet;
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
        {...(big ? { prefix: currency.symbol ?? currency.code } : {})}
        aria-invalid={bad}
        value={data.paper}
        onFocus={() => {
          sheet.mark();
          setTouched(false);
        }}
        onChange={(e) => sheet.set('paper', withThousands(e.currentTarget.value, locale), { quiet: true })}
        onBlur={() => {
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
