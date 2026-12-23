// /e/:wsId/devolver — quien revisa el libro de otra persona arma el archivo con lo que cambió. Se ve entero antes de salir.
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { isCryptoAvailable, type ReviewDraft, type ReviewExport } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { saveFileOrWarn } from '../../../app/data/download';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAuth, usePushToast, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Banner, Button, Checkbox, DEFAULT_CURRENCY, EmptyState, Field, Input, List, ListItem, PageHeader, Skeleton, Switch } from '../../../ui';
import { ProposalGroupView } from '../components/Proposals';
import { useLeftText } from '../components/useLeftText';
import { useBook, useDraft, useValueCtx, type Book } from '../data';
import { groupProposals, reviewPeriod } from '../logic/proposals';
import '../review.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const draft = useDraft(ws);
  const book = useBook(ws);
  if (draft.isError) {
    const mine = draft.error.code === 'book_is_yours';
    return (
      <div className="rev">
        <PageHeader title={t('review.return.title')} />
        <EmptyState message={mine ? t('review.return.notCopy') : errorMessage(draft.error, t)} action={mine ? <Button onClick={() => go('/abrir')}>{t('review.open.title')}</Button> : undefined} />
      </div>
    );
  }
  if (draft.data === undefined || !book.ready) return <Skeleton rows={6} />;
  return <Loaded draft={draft.data} book={book} />;
}

const FROM_KEY = 'cuadra.review.from';
const savedFrom = (): string => {
  try {
    return localStorage.getItem(FROM_KEY) ?? '';
  } catch {
    return '';
  }
};

function Loaded({ draft, book }: { draft: ReviewDraft; book: Book }) {
  const t = useT();
  const values = useValueCtx(book);
  const leftText = useLeftText();
  const currency = useWorkspace().data?.currency ?? DEFAULT_CURRENCY;
  const groups = useMemo(() => groupProposals(draft.proposals, values), [draft.proposals, book.fields]);
  const n = draft.proposals.length + draft.questions.length;
  const empty = n === 0 && draft.closeThrough === null;
  const last = draft.copy.returns.at(-1);
  return (
    <div className="rev">
      <PageHeader
        title={t('review.return.title')}
        meta={last === undefined ? t('review.return.received', { date: formatDate(draft.copy.receivedAt.slice(0, 10)) }) : t('review.return.last', { date: formatDate(last.at.slice(0, 10)) })}
      />
      {empty ? (
        <EmptyState message={t('review.return.empty')} />
      ) : (
        <div className="rev-split">
          <div className="rev-split__main">
            <div className="rev-groups">
              {groups.map((g) => (
                <ProposalGroupView key={g.key} group={g} ctx={{ book, values, currency }} />
              ))}
            </div>
            {draft.questions.length === 0 ? null : (
              <section className="rev-section" aria-labelledby="rev-q">
                <h2 id="rev-q" className="rev-h2">
                  {t('review.return.questions', { n: draft.questions.length })}
                </h2>
                <List>
                  {draft.questions.map((q) => (
                    <ListItem key={q.id} title={q.text} meta={t('review.movements', { n: q.transactionIds.length })} />
                  ))}
                </List>
              </section>
            )}
          </div>
          <SendForm draft={draft} />
        </div>
      )}
      {draft.left.length === 0 ? null : (
        <Banner tone="warn" title={t('review.return.left')}>
          {leftText(draft.left).join('. ')}
        </Banner>
      )}
    </div>
  );
}

function SendForm({ draft }: { draft: ReviewDraft }) {
  const t = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const toast = usePushToast();
  const today = useToday();
  const auth = useAuth();
  const canLock = isCryptoAvailable();
  const [from, setFrom] = useState(() => savedFrom() || (auth.status?.profileName ?? ''));
  const [locked, setLocked] = useState(canLock);
  const [close, setClose] = useState(true);
  const [missing, setMissing] = useState<{ from?: boolean; password?: boolean }>({});
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState<ReviewExport | null>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const blobOf = (e: ReviewExport) => new Blob([e.text], { type: 'application/json' });
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const password = passwordRef.current?.value ?? '';
    const gaps = { from: from.trim() === '', password: locked && password.length < 8 };
    setMissing(gaps);
    if (gaps.from) return fromRef.current?.focus();
    if (gaps.password) return passwordRef.current?.focus();
    setBusy(true);
    try {
      const made = await cuadra.reviews.export(ws, {
        from,
        period: reviewPeriod(draft.proposals, draft.closeThrough, today),
        ...(close ? {} : { closeThrough: null }),
        ...(locked ? { password } : {}),
      });
      try {
        localStorage.setItem(FROM_KEY, from.trim());
      } catch {
        // Sin almacenamiento solo hay que volver a escribirlo.
      }
      if ((await saveFileOrWarn(blobOf(made), made.suggestedName)) === 'saved') setReady(made);
    } catch (error) {
      toast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  const shareable = ready === null ? null : new File([blobOf(ready)], ready.suggestedName, { type: 'application/json' });
  const canShare = shareable !== null && typeof navigator.canShare === 'function' && navigator.canShare({ files: [shareable] });
  return (
    <form className="rev-form rev-send" onSubmit={(e) => void send(e)} aria-label={t('review.return.form')} noValidate>
      <Field label={t('review.return.from')} error={missing.from === true ? t('review.return.fromMissing') : undefined}>
        <Input ref={fromRef} name="from" value={from} autoComplete="name" maxLength={80} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      {canLock ? <Switch layout="row" label={t('review.return.lock')} checked={locked} onChange={setLocked} /> : null}
      {locked ? (
        <Field label={t('review.open.password')} help={t('review.return.passwordHelp')} error={missing.password === true ? t('errors.password_too_short') : undefined}>
          {/* Se la tiene que decir a otra persona: a la vista se copia sin errores. */}
          <Input ref={passwordRef} type="text" name="file-password" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} defaultValue="" />
        </Field>
      ) : null}
      {draft.closeThrough === null ? null : <Checkbox label={t('review.return.close', { date: formatDate(draft.closeThrough) })} checked={close} onChange={setClose} />}
      <Button type="submit" variant="filled" size="lg" fullWidth loading={busy}>
        {t('review.return.save')}
      </Button>
      {ready === null ? null : (
        <div className="rev-sent" role="status">
          <p>{t('review.return.saved', { name: ready.suggestedName })}</p>
          {canShare ? (
            <Button fullWidth onClick={() => void navigator.share({ files: [shareable] }).catch(() => undefined)}>
              {t('review.share')}
            </Button>
          ) : null}
        </div>
      )}
    </form>
  );
}
