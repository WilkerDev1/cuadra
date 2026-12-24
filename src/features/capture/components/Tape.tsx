// La minicinta de «+ otro»: las tres últimas anotaciones de esta hoja y su suma.
import type { Minor, TxKind } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText } from '../../../ui';
import { useCurrency } from '../hooks';

export interface TapeLine {
  id: string;
  minor: Minor;
  kind: TxKind;
  description: string;
}

export function MiniTape({ lines }: { lines: readonly TapeLine[] }) {
  const t = useT('capture');
  const currency = useCurrency();
  let sum = 0;
  for (const l of lines) sum += l.minor;
  return (
    <section className="cap-mini" aria-label={t('tape.mini')}>
      <ol className="cap-mini__lines">
        {lines.slice(-3).reverse().map((line) => (
          <li key={line.id}>
            <span className="cap-mini__line">
              <span className="cap-mini__desc truncate">{line.description}</span>
              <AmountText reveal minor={line.minor} kind={line.kind} size="row" symbol={false} currency={currency} />
            </span>
          </li>
        ))}
      </ol>
      <div className="cap-tape__foot" role="status" aria-live="polite">
        <p className="cap-tape__total">
          <span>{t('tape.sum', { n: lines.length })}</span>
          <AmountText reveal minor={sum} size="m" currency={currency} neutral animate />
        </p>
      </div>
    </section>
  );
}
