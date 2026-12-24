// /e/:wsId/senales — cuántas quedan por mirar y cada una con lo que vio. «Está bien» la contesta y se deshace; las ya
// contestadas quedan a un lado, por si hay que volver.
import { useState, type ReactNode } from 'react';
import type { Signal, SignalRule } from '../../../core';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useReviewSignal, useSignalWords } from '../../../app/data/signals';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { RestPanel, useOpenDetail } from '../../../app/registry/inspector';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useListKeys } from '../../../app/state/useListKeys';
import { useT } from '../../../i18n';
import { formatDate, formatShortDate } from '../../../i18n/format';
import { Banner, Button, Chip, CountHead, EmptyState, List, ListItem, PageHeader, Skeleton } from '../../../ui';
import { SignalCard } from '../components/SignalCard';
import { signalDefs } from '../data';
import { ruleCounts } from '../logic';
import '../signals.css';

/** De una vez no se pintan más: se piden. */
const PAGE = 30;
/** Las contestadas que se ven sin pedir más. */
const DONE_SHOWN = 6;

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const list = useCuadraQuery(signalDefs.list(ws));
  const [rule, setRule] = useState<SignalRule | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const { review } = useReviewSignal();
  const all = list.data ?? [];
  const pending = all.filter((s) => s.reviewed === null);
  const rules = ruleCounts(pending);
  // Contestada la última de una regla, se vuelve a ver todo.
  const only = rule !== null && rules.some((r) => r.rule === rule) ? rule : null;
  const shown = pending.filter((s) => only === null || s.rule === only);
  const opened = useOpenDetail()?.split('/senales/')[1]?.split('?')[0];
  const current = opened === undefined ? null : decodeURIComponent(opened);
  const keys = useListKeys({ rows: shown.map((s) => s.key), accept: '[data-accept]' });

  // La cabecera se pinta siempre en el mismo sitio: quien va con teclado no pierde el foco al llegar los datos.
  const page = (body: ReactNode) => (
    <div className="sig">
      <PageHeader title={t('signals.title')} />
      {body}
    </div>
  );
  const ok = (s: Signal) => {
    const at = shown.findIndex((x) => x.key === s.key);
    const next = shown[at + 1] ?? shown[at - 1];
    review.mutate({ key: s.key }, { onSuccess: () => next !== undefined && keys.focus(next.key) });
  };
  const done = all.filter((s) => s.reviewed !== null).sort((a, b) => (a.reviewed!.at < b.reviewed!.at ? 1 : -1));
  return page(
    list.error !== null ? (
      <Banner tone="error" title={errorMessage(list.error, t)} />
    ) : list.data === undefined ? (
      <Skeleton rows={6} />
    ) : (
    <>
      {pending.length === 0 ? (
        <EmptyState kind="clear" message={t('signals.clear')}>
          <p className="t-body">{t('signals.asOf', { date: formatDate(today) })}</p>
        </EmptyState>
      ) : (
        <>
          <CountHead n={pending.length} label={t('signals.toReview', { n: pending.length })} name={t('signals.summary')}>
            {rules.length > 1 ? (
              <div className="sig-head__rules" role="group" aria-label={t('signals.filter')}>
                <Chip selected={only === null} onClick={() => setRule(null)}>
                  {t('signals.all')}
                </Chip>
                {rules.map((r) => (
                  <Chip key={r.rule} selected={only === r.rule} value={String(r.n)} onClick={() => setRule(only === r.rule ? null : r.rule)}>
                    {t(`signals.rule.${r.rule}`)}
                  </Chip>
                ))}
              </div>
            ) : null}
          </CountHead>
          <div ref={keys.ref} className="sig-list">
            {shown.slice(0, limit).map((s) => (
              <SignalCard key={s.key} s={s} selected={current === s.key} onOk={ok} />
            ))}
          </div>
          {shown.length > limit ? (
            <Button variant="secondary" onClick={() => setLimit((n) => n + PAGE)}>
              {t('signals.more', { n: shown.length - limit })}
            </Button>
          ) : null}
        </>
      )}
      {done.length === 0 ? null : (
        <RestPanel title={t('signals.done')} inline="sig-done" fit>
          <Done signals={done} current={current} />
        </RestPanel>
      )}
    </>
    ),
  );
}

function Done({ signals, current }: { signals: readonly Signal[]; current: string | null }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const today = useToday();
  const words = useSignalWords();
  const { unreview } = useReviewSignal();
  const [all, setAll] = useState(false);
  return (
    <div className="sig-done__body">
      <List label={t('signals.done')}>
        {signals.slice(0, all ? signals.length : DONE_SHOWN).map((s) => {
          const w = words(s);
          const to = hrefFor({ type: 'signal', id: s.key }, ws);
          const note = s.reviewed!.note;
          return (
            <ListItem
              key={s.key}
              wrap
              stacked
              selected={current === s.key}
              title={w.title}
              name={w.title}
              meta={[w.rule, formatShortDate(s.reviewed!.at.slice(0, 10), today), ...(note === '' ? [] : [note])].join(' · ')}
              control={
                <Button size="sm" variant="ghost" aria-label={t('signals.backName', { name: w.title })} onClick={() => unreview.mutate(s.key)}>
                  {t('signals.back')}
                </Button>
              }
              href={hrefOf(to)}
              onOpen={() => go(to)}
            />
          );
        })}
      </List>
      {signals.length > DONE_SHOWN && !all ? (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          {t('signals.more', { n: signals.length - DONE_SHOWN })}
        </Button>
      ) : null}
    </div>
  );
}
