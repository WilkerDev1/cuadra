// Lo que falta, cada cosa con su botón: se hace aquí o se abre donde se resuelve. Las señales, una a una, con su «Está bien».
import { Check } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { MonthClose, Signal } from '../../../core';
import { usePost } from '../../../app/data/answers';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useReviewSignal, useSignalWords } from '../../../app/data/signals';
import { usePostable } from '../../../app/data/useAttentionLines';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { thingMark, type ThingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { formatDayMonth } from '../../../i18n/format';
import { AmountText, Button, List, ListItem, TintMark } from '../../../ui';
import { lineAction, type PendingLine } from '../logic';

/** Cuántas señales se contestan aquí; las demás, en su pantalla. */
const HERE = 3;

const MARK: Record<string, ThingMark | undefined> = {
  account_unreconciled: thingMark('account'),
  statement_open: thingMark('statement'),
  cash_uncounted: thingMark('cash_count'),
  schedule_due: thingMark('schedule'),
  schedule_held: thingMark('schedule'),
  movement_unclassified: { ...thingMark('field'), tint: 6 },
  receipt_missing: thingMark('transaction'),
  question_open: thingMark('question'),
  filing_due: thingMark('filing'),
  book_missing: thingMark('batch'),
};

export function Pending({ lines, signals, count, steps }: { lines: readonly PendingLine[]; signals: readonly (Pick<Signal, 'key' | 'rule' | 'facts'>)[]; count: number; steps: MonthClose['steps'] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const postable = usePostable();
  const post = usePost();
  const words = useSignalWords();
  const currency = useCurrency();
  const { review } = useReviewSignal();
  const done = steps.filter((s) => s.done);
  const box = useRef<HTMLElement>(null);
  const next = useRef<number | null>(null);
  const keys = [...lines.map((l) => l.line.id), ...signals.map((s) => s.key)].join(' ');
  // Lo resuelto desaparece: el foco pasa a lo siguiente, no a la nada.
  useEffect(() => {
    const at = next.current;
    if (at === null || box.current === null) return;
    next.current = null;
    const buttons = [...box.current.querySelectorAll<HTMLElement>('[data-act]')];
    (buttons[Math.min(at, buttons.length - 1)] ?? box.current.closest('.cls-month')?.querySelector<HTMLElement>('.cls-close'))?.focus();
  }, [keys]);
  const remember = (from: HTMLElement) => {
    next.current = [...(box.current?.querySelectorAll('[data-act]') ?? [])].indexOf(from);
  };

  return (
    <section ref={box} className="cls-pend" aria-labelledby="cls-pend">
      <h3 id="cls-pend" className="cls-h">
        {t('closing.missing', { n: count })}
      </h3>
      {lines.length === 0 ? null : (
        <List label={t('closing.steps')}>
          {lines.map(({ line }) => {
            const action = lineAction(line, ws);
            const dates = action.post ? postable(line) : null;
            const mark = MARK[line.kind] ?? thingMark('');
            const word = action.word === null ? line.step.word : t(`closing.do.${action.word}`);
            const answered = action.post && dates !== null && dates.length === 1;
            return (
              <ListItem
                key={line.id}
                rowId={line.id}
                wrap
                stacked
                lead={<TintMark {...mark} />}
                title={line.title}
                name={line.title}
                {...(line.detail === null ? {} : { meta: line.detail })}
                {...(line.minor === null ? {} : { trailing: <FixedAmount minor={line.minor} kind={line.flow ?? 'transfer'} estimate={line.estimate} /> })}
                control={
                  <Button
                    size="sm"
                    data-act=""
                    loading={answered && post.isPending}
                    aria-label={`${word}: ${line.title}`}
                    onClick={(e) => {
                      if (!answered) return go(action.href);
                      remember(e.currentTarget);
                      post.mutate(dates[0]!);
                    }}
                  >
                    {word}
                  </Button>
                }
                href={hrefOf(line.href)}
                onOpen={() => go(line.href)}
              />
            );
          })}
        </List>
      )}
      {signals.length === 0 ? null : (
        <div className="cls-signals">
          <div className="cls-signals__head">
            <h4 className="cls-h4">{t('attention.signal', { n: signals.length })}</h4>
            <Button size="sm" variant="ghost" onClick={() => go(`/e/${ws}/senales`)}>
              {signals.length > HERE ? t('closing.signals.all', { n: signals.length }) : t('closing.signals.open')}
            </Button>
          </div>
          <List label={t('closing.step.signals')}>
            {signals.slice(0, HERE).map((s) => {
              const w = words(s);
              const href = hrefFor({ type: 'signal', id: s.key }, ws);
              return (
                <ListItem
                  key={s.key}
                  rowId={s.key}
                  wrap
                  stacked
                  long
                  lead={<TintMark {...thingMark('signal')} />}
                  title={w.title}
                  name={w.title}
                  meta={w.why}
                  trailing={<AmountText minor={w.minor} currency={currency} neutral />}
                  {...(s.facts['on'] === undefined ? {} : { trailingMeta: formatDayMonth(String(s.facts['on'])) })}
                  control={
                    <Button
                      size="sm"
                      data-act=""
                      variant="secondary"
                      aria-label={t('signals.okName', { name: w.title })}
                      onClick={(e) => {
                        remember(e.currentTarget);
                        review.mutate({ key: s.key });
                      }}
                    >
                      {t('signals.ok')}
                    </Button>
                  }
                  href={hrefOf(href)}
                  onOpen={() => go(href)}
                />
              );
            })}
          </List>
        </div>
      )}
      {done.length === 0 ? null : (
        <p className="cls-ready">
          <Check aria-hidden="true" />
          <span>{t('closing.ready', { list: done.map((s) => t(`closing.step.${s.key}`)).join(' · ') })}</span>
        </p>
      )}
    </section>
  );
}
