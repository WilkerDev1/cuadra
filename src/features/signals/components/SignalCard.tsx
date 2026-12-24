// Una señal: qué vio, de qué movimiento, dibujado, y por qué. «Está bien» la contesta ahí mismo.
import type { Signal } from '../../../core';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useSignalWords } from '../../../app/data/signals';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, tap } from '../../../ui';
import { drawnTwice, isDated } from '../logic';
import { Drawing } from './Drawing';

export function SignalCard({ s, selected, onOk }: { s: Signal; selected: boolean; onOk: (s: Signal) => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const today = useToday();
  const currency = useCurrency();
  const words = useSignalWords()(s);
  const to = hrefFor({ type: 'signal', id: s.key }, ws);
  return (
    <article className="sig-card" data-row={s.key} data-selected={selected || undefined} aria-labelledby={`sig-${s.key}`}>
      {/* Toda la tarjeta abre su ficha; lo de dentro que abre otra cosa queda por encima. */}
      <header className="sig-card__head">
        <h2 id={`sig-${s.key}`} className="sig-card__what">
          <a className="sig-card__open" href={hrefOf(to)} onClick={tap(() => go(to))}>
            {words.title}
          </a>
        </h2>
        {isDated(s.rule) ? (
          <span className="sig-card__amount">
            <AmountText minor={words.minor} currency={currency} size="m" neutral />
          </span>
        ) : null}
        <p className="sig-card__rule">
          {drawnTwice(s) ? words.rule : `${words.rule} · ${formatShortDate(s.date, today)}`}
        </p>
      </header>
      <Drawing s={s} />
      <footer className="sig-card__foot">
        {drawnTwice(s) ? null : <p>{words.why}</p>}
        <Button variant="secondary" data-accept="" aria-label={t('signals.okName', { name: words.title })} onClick={() => onOk(s)}>
          {t('signals.ok')}
        </Button>
      </footer>
    </article>
  );
}
