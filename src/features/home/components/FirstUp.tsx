// Lo primero que hay que hacer, en la pieza de la pantalla: de quién o de qué es, cuánto y su botón. Al resolverlo, entra lo
// siguiente.
import type { AttentionLine } from '../../../app/data/attention';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { Button, Card, DoneMark, morphFrom } from '../../../ui';
import { LaterMenu } from './LaterMenu';
import { PendingMark } from './PendingMark';
import { hasButton, StepButton, useDoneWord, type PendingProps } from './PendingRow';

export function FirstUp({ line, dates, done = false, onSkip }: PendingProps & { onSkip: (id: string) => void }) {
  const t = useT();
  const doneWord = useDoneWord();
  return (
    <Card variant="forest" as="section" className="pend-first" aria-labelledby="pend-first">
      <h2 id="pend-first" className="visually-hidden">{t('attention.first')}</h2>
      <div className="pend-first__what" key={line.id}>
        {done ? <DoneMark size="3.5rem" play /> : <PendingMark line={line} large />}
        <What line={line} detail={done ? doneWord(line) : line.detail} />
        {done ? null : <span className="pend-first__later"><LaterMenu line={line} onSkip={onSkip} /></span>}
      </div>
      <div className="pend-first__do">
        {line.minor === null ? null : (
          <span className="pend-first__amount"><FixedAmount minor={line.minor} kind="transfer" estimate={line.estimate} size="l" highlight /></span>
        )}
        {done ? null : hasButton({ line, dates }) ? <StepButton line={line} dates={dates} variant="filled" /> : <Open line={line} />}
      </div>
    </Card>
  );
}

/** El nombre abre su ficha, salvo que el botón ya lleve ahí. Uno que anota no lleva: mirar la ficha antes sigue siendo posible. */
function What({ line, detail }: { line: AttentionLine; detail: string | null }) {
  const go = useGo();
  const text = (
    <>
      <span className="pend-first__title">{line.title}</span>
      {detail === null ? null : <span className="pend-first__detail">{detail}</span>}
    </>
  );
  if (line.step.does !== 'post' && line.step.href === line.href) return <span className="pend-first__text">{text}</span>;
  return (
    <a
      className="pend-first__text"
      href={hrefOf(line.href)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        morphFrom(e.currentTarget.closest('.pend-first'));
        go(line.href);
      }}
    >
      {text}
    </a>
  );
}

function Open({ line }: { line: AttentionLine }) {
  const t = useT();
  const go = useGo();
  const word = line.step.does === 'open' ? line.step.word : t('attention.step.review');
  return (
    <Button variant="filled" aria-label={`${word}: ${line.title}`} onClick={() => go(line.href)}>
      {word}
    </Button>
  );
}
