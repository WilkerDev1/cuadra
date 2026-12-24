// /e/:wsId/preguntas — las conversaciones sobre movimientos. Quien lleva el libro contesta las que le faltan ahí mismo;
// quien revisa el de otro ve primero lo que le contestaron y lo cierra. Las cerradas quedan a un lado y se reabren.
import { Share2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { questionState, type Question } from '../../../core';
import { shareText } from '../../../app/data/download';
import { errorMessage } from '../../../app/data/errorMessage';
import { usePushToast, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useAsks } from '../../../app/data/useAsks';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { RestPanel } from '../../../app/registry/inspector';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { useListKeys } from '../../../app/state/useListKeys';
import { useT } from '../../../i18n';
import { formatDate, formatShortDate } from '../../../i18n/format';
import { Banner, Button, CountHead, DEFAULT_CURRENCY, EmptyState, List, ListItem, PageHeader, Skeleton } from '../../../ui';
import { QuestionCard } from '../components/QuestionCard';
import { useBook, useQuestions } from '../data';
import { questionsText } from '../logic/questionText';
import '../review.css';

/** De una vez no se pintan más: se piden. */
const PAGE = 20;
/** Las cerradas que se ven sin pedir más. */
const CLOSED_SHOWN = 6;

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const workspace = useWorkspace();
  const book = useBook(ws);
  const query = useQuestions(ws);
  const copy = useCuadraQuery(queryDefs.bookCopy(ws));
  const toast = usePushToast();
  const go = useGo();
  const asks = useAsks();
  const compact = useBreakpoint() === 'compact';
  const [search] = useSearchParams();
  const asked = search.get('pregunta');
  // `undefined`: la que toca; `null`: ninguna.
  const [chosen, setChosen] = useState<string | null | undefined>(asked ?? undefined);
  const [limit, setLimit] = useState(PAGE);
  // A dónde tiene que ir el foco en cuanto la tarjeta esté como se espera.
  const wanted = useRef<{ id: string; state: 'open' | 'any' | 'answered' } | null>(asked === null ? null : { id: asked, state: 'any' });

  const all = query.data ?? [];
  const open = all.filter((q) => questionState(q) === 'open');
  const answered = all.filter((q) => questionState(q) === 'answered');
  const closed = all.filter((q) => questionState(q) === 'closed').sort((a, b) => (a.closedAt! < b.closedAt! ? 1 : -1));
  const asker = copy.data !== undefined && copy.data !== null;
  const current = chosen === undefined ? (asker ? null : (open[0]?.id ?? null)) : chosen;

  // Quien revisa mira primero lo contestado; quien lleva el libro, lo que le falta por contestar.
  const groups: Array<{ id: 'open' | 'answered'; items: Question[] }> = asker
    ? [{ id: 'answered', items: answered }, { id: 'open', items: open }]
    : [{ id: 'open', items: open }, { id: 'answered', items: answered }];
  const head = asker ? groups.find((g) => g.items.length > 0) : open.length > 0 ? groups[0] : undefined;
  const rows = groups.flatMap((g) => g.items.map((q) => q.id));
  const keys = useListKeys({ rows, accept: '[data-accept]' });

  useEffect(() => {
    const to = wanted.current;
    if (to === null) return;
    const card = keys.ref.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(to.id)}"]`);
    if (card == null) return;
    if (to.state === 'open' && card.dataset['open'] === undefined) return;
    if (to.state === 'answered' && card.querySelector('.rev-q__bubble--answer') === null) return;
    // En el teléfono no se saca el teclado encima de las respuestas de un toque.
    const field = compact ? null : card.querySelector<HTMLElement>('textarea');
    const target = field ?? card.querySelector<HTMLElement>('.rev-q__reply button, [data-accept]');
    if (target === null) return;
    wanted.current = null;
    target.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'nearest' });
  });

  const close = useCuadraMutation((c, ids: string[]) => c.questions.close(ids), {
    successToast: (r) => ({ key: 'review.questions.closed', params: { n: r.closed } }),
    undo: async (c) => {
      for (const id of lastClosed.current) await c.questions.reopen(id);
    },
  });
  const lastClosed = useRef<string[]>([]);
  const reopen = useCuadraMutation((c, id: string) => c.questions.reopen(id), {
    successToast: 'review.questions.reopened',
    undo: (c, q) => c.questions.close([q.id]),
  });
  const closeSome = (ids: string[]) => {
    lastClosed.current = ids;
    const next = rows.slice(rows.indexOf(ids.at(-1)!) + 1).find((id) => !ids.includes(id)) ?? rows.find((id) => !ids.includes(id));
    close.mutate(ids, { onSuccess: () => next !== undefined && keys.focus(next) });
  };

  const currency = workspace.data?.currency ?? DEFAULT_CURRENCY;
  const share = async () => {
    const text = questionsText(t('review.questions.shareTitle', { name: workspace.data?.name ?? '' }), open, {
      date: (d) => formatDate(d), currency, more: (n) => t('review.andMore', { n }), untitled: t('review.untitled'),
    });
    try {
      if ((await shareText(text)) === 'copied') toast({ message: 'review.questions.copied' });
    } catch {
      toast({ message: 'review.questions.shareFailed', tone: 'warn' });
    }
  };

  const cards = (items: readonly Question[]) => (
    <div className="rev-qs">
      {items.map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          book={book}
          currency={currency}
          asker={asker}
          open={current === q.id && q.closedAt === null}
          closing={close.isPending && (close.variables?.includes(q.id) ?? false)}
          onOpen={() => {
            wanted.current = { id: q.id, state: 'open' };
            setChosen(q.id);
          }}
          onDone={() => {
            const next = open.find((x) => x.id !== q.id);
            wanted.current = next === undefined || asker ? { id: q.id, state: 'answered' } : { id: next.id, state: 'open' };
            setChosen(next === undefined || asker ? null : next.id);
          }}
          onClose={() => closeSome([q.id])}
        />
      ))}
    </div>
  );

  let body: ReactNode;
  if (query.isError) {
    body = <Banner tone="error" title={errorMessage(query.error, t)} action={<Button onClick={() => void query.refetch()}>{t('review.retry')}</Button>} />;
  } else if (query.data === undefined || copy.data === undefined || !book.ready) {
    body = <Skeleton rows={5} />;
  } else if (all.length === 0) {
    // Donde no se pregunta, ofrecerlo llevaría a una lista sin ese botón.
    const pick = <Button variant="filled" onClick={() => go(`/e/${ws}/movimientos`)}>{t('review.questions.pickMovement')}</Button>;
    body = <EmptyState message={t('review.questions.none')} {...(asks ? { action: pick } : {})} />;
  } else {
    body = (
      <>
        {head === undefined ? <EmptyState kind="clear" message={t(asker ? 'review.questions.clearAsker' : 'review.questions.empty')} /> : null}
        <div ref={keys.ref} className="rev-qgroups">
          {groups.map((g) => {
            if (g.items.length === 0) return null;
            // Detrás de la cifra va en minúscula; como título de su grupo, no.
            const label = t(g.id === 'open' ? (asker ? (g === head ? 'review.questions.waiting' : 'review.questions.waitingTitle') : 'review.questions.toAnswer') : asker ? 'review.questions.toReview' : 'review.questions.answeredTitle', { n: g.items.length });
            const closeAll =
              g.id === 'answered' && g.items.length > 1 ? (
                <Button size="sm" variant="ghost" loading={close.isPending} onClick={() => closeSome(g.items.map((q) => q.id))}>
                  {t('review.questions.closeAll', { n: g.items.length })}
                </Button>
              ) : null;
            return (
              <section key={g.id} className="rev-section" aria-labelledby={`rev-${g.id}`}>
                {g === head ? (
                  <div className="rev-section__head">
                    <h2 id={`rev-${g.id}`} className="visually-hidden">
                      {label}
                    </h2>
                    <CountHead n={g.items.length} label={label} name={t('review.questions.summary')} />
                    {closeAll}
                  </div>
                ) : (
                  <div className="rev-section__head">
                    <h2 id={`rev-${g.id}`} className="rev-h2">
                      {label}
                    </h2>
                    {closeAll}
                  </div>
                )}
                {cards(g.items.slice(0, limit))}
                {g.items.length > limit ? (
                  <Button variant="secondary" onClick={() => setLimit((n) => n + PAGE)}>
                    {t('review.more', { n: g.items.length - limit })}
                  </Button>
                ) : null}
              </section>
            );
          })}
        </div>
        {closed.length === 0 ? null : (
          <RestPanel title={t('review.questions.closedTitle')} inline="rev-section" fit>
            <Closed
              questions={closed}
              busy={reopen.isPending}
              // Su botón se va con la fila: el foco sigue a la pregunta hasta donde queda.
              onReopen={(id) => reopen.mutate(id, { onSuccess: () => (wanted.current = { id, state: 'any' }) })}
            />
          </RestPanel>
        )}
      </>
    );
  }

  const actions =
    open.length === 0 ? null : (
      <Button icon={Share2} variant="secondary" onClick={() => void share()}>
        {t('review.share')}
      </Button>
    );
  return (
    <div className="rev rev--questions">
      <PageHeader title={t('review.questions.title')} actions={actions} />
      {body}
    </div>
  );
}

/** Las cerradas: qué se preguntó y qué se dijo. Se abren en su movimiento y vuelven a abrirse. */
function Closed({ questions, busy, onReopen }: { questions: readonly Question[]; busy: boolean; onReopen: (id: string) => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const today = useToday();
  const [all, setAll] = useState(false);
  return (
    <div className="rev-closed">
      <List label={t('review.questions.closedTitle')}>
        {questions.slice(0, all ? questions.length : CLOSED_SHOWN).map((q) => {
          const first = q.movements[0];
          const to = first === undefined ? null : hrefFor({ type: 'movement', id: first.id }, ws);
          return (
            <ListItem
              key={q.id}
              // Sin cifra al lado: la pregunta corre las líneas que necesite, sin recortarse.
              flow
              title={q.text}
              name={q.text}
              meta={[q.answer ?? t('review.questions.unanswered'), formatShortDate(q.closedAt!.slice(0, 10), today)].join(' · ')}
              control={
                <Button size="sm" variant="ghost" disabled={busy} aria-label={t('review.questions.reopenName', { text: q.text })} onClick={() => onReopen(q.id)}>
                  {t('review.questions.reopen')}
                </Button>
              }
              {...(to === null ? {} : { href: hrefOf(to), onOpen: () => go(to) })}
            />
          );
        })}
      </List>
      {questions.length > CLOSED_SHOWN && !all ? (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          {t('review.more', { n: questions.length - CLOSED_SHOWN })}
        </Button>
      ) : null}
    </div>
  );
}
