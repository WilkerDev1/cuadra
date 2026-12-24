// /e/:wsId/preguntas — lo que falta por aclarar. En el teléfono de quien lleva el negocio se contesta de un toque; quien
// revisa el libro las comparte por mensaje y cierra las contestadas.
import { Check, Share2 } from 'lucide-react';
import { useState } from 'react';
import { questionState } from '../../../core';
import { shareText } from '../../../app/data/download';
import { errorMessage } from '../../../app/data/errorMessage';
import { usePushToast, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Banner, Button, DEFAULT_CURRENCY, EmptyState, PageHeader, Skeleton } from '../../../ui';
import { AnsweredList, QuestionCard } from '../components/QuestionCard';
import { useBook, useQuestions } from '../data';
import { questionsText } from '../logic/questionText';
import '../review.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const workspace = useWorkspace();
  const book = useBook(ws);
  const query = useQuestions(ws);
  const toast = usePushToast();
  const compact = useBreakpoint() === 'compact';
  const [editing, setEditing] = useState<string | null>(null);
  const close = useCuadraMutation((c, ids: string[]) => c.questions.close(ids), { successToast: (r) => ({ key: 'review.questions.closed', params: { n: r.closed } }) });

  const bare = <PageHeader title={t('review.questions.title')} />;
  if (query.isError) return <div className="rev rev--narrow">{bare}<Banner tone="error" title={errorMessage(query.error, t)} action={<Button onClick={() => void query.refetch()}>{t('review.retry')}</Button>} /></div>;
  if (query.data === undefined || !book.ready) return <div className="rev rev--narrow">{bare}<Skeleton rows={5} /></div>;
  const open = query.data.filter((q) => questionState(q) === 'open' || q.id === editing);
  const answered = query.data.filter((q) => questionState(q) === 'answered' && q.id !== editing);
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

  // En el teléfono manda contestar: mandarlas por mensaje queda al final.
  const shareButton =
    open.length === 0 ? null : (
      <Button icon={Share2} variant={compact ? 'ghost' : 'secondary'} onClick={() => void share()}>
        {t('review.share')}
      </Button>
    );
  return (
    <div className="rev rev--narrow">
      <PageHeader title={t('review.questions.title')} actions={compact ? undefined : shareButton} />
      {query.data.length === 0 ? <EmptyState message={t('review.questions.none')} /> : open.length === 0 ? <EmptyState kind="clear" message={t('review.questions.empty')} /> : null}
      {open.map((q) => (
        <QuestionCard key={q.id} question={q} book={book} currency={currency} onDone={() => setEditing(null)} />
      ))}
      {compact ? shareButton : null}
      {answered.length === 0 ? null : (
        <section className="rev-section" aria-labelledby="rev-answered">
          <div className="rev-section__head">
            <h2 id="rev-answered" className="rev-h2">
              {t('review.questions.answeredTitle')}
            </h2>
            <Button size="sm" variant="ghost" icon={Check} loading={close.isPending} onClick={() => close.mutate(answered.map((q) => q.id))}>
              {t('review.questions.closeAll', { n: answered.length })}
            </Button>
          </div>
          <AnsweredList questions={answered} onEdit={(q) => setEditing(q.id)} onClose={(ids) => close.mutate(ids)} />
        </section>
      )}
    </div>
  );
}
