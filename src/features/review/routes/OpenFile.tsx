// /abrir — un solo sitio para los dos archivos que van y vienen: el libro de un cliente y la devolución del contador.
// El archivo dice qué es; nadie tiene que saberlo antes.
import { FolderOpen, KeyRound } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { DomainError, isDomainError, type BookCheck, type Id, type OpenedBook, type ReviewOutcome, type ReviewPreview } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { BACKUP_ACCEPT, MAX_BACKUP_BYTES } from '../../../app/data/backupFile';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAuth } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { takeFile } from '../../../app/state/openedFile';
import { useT } from '../../../i18n';
import { formatDate, formatPeriod } from '../../../i18n/format';
import { Banner, Button, DoneMark, EmptyState, Field, FieldGroup, Input, List, ListItem, PageHeader, Skeleton } from '../../../ui';
import { reviewHead, ReviewAccept } from '../components/ReviewAccept';
import { useLeftText } from '../components/useLeftText';
import '../review.css';

type View =
  | { kind: 'idle' }
  | { kind: 'reading' }
  | { kind: 'locked'; error: string | null }
  | { kind: 'choose'; spaces: Array<{ id: Id; name: string; transactions: number }> }
  | { kind: 'book'; check: BookCheck }
  | { kind: 'review'; preview: ReviewPreview }
  | { kind: 'opened'; book: OpenedBook }
  | { kind: 'applied'; wsId: Id; outcome: ReviewOutcome; closeThrough: string | null }
  | { kind: 'failed'; message: string; yours: boolean };

export function Component() {
  const t = useT();
  const cuadra = useCuadra();
  const auth = useAuth();
  const go = useGo();
  const leftText = useLeftText();
  const [view, setView] = useState<View>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  // Fuera del estado de React: el archivo y la contraseña no llegan al DOM ni a las herramientas de desarrollo.
  // El archivo va tal cual al núcleo, que lo lee por partes: un respaldo es un ZIP con las fotos dentro.
  const secret = useRef<{ file: File; password?: string } | null>(null);
  const attempt = useRef(0);

  const reset = () => {
    attempt.current += 1;
    secret.current = null;
    setView({ kind: 'idle' });
  };
  // Con la sesión bloqueada no queda nada abierto en memoria.
  useEffect(() => {
    if (auth.locked) reset();
  }, [auth.locked]);

  const fail = (error: unknown) =>
    setView({ kind: 'failed', message: errorMessage(error, t), yours: isDomainError(error) && error.code === 'book_is_yours' });

  const look = async (file: File, pass: string | undefined, workspaceId?: Id) => {
    const mine = attempt.current;
    const live = () => mine === attempt.current;
    const opts = pass === undefined ? {} : { password: pass };
    try {
      const kind = await cuadra.reviews.kindOf(file, opts);
      if (!live()) return;
      secret.current = { file, ...opts };
      if (kind === 'locked') return setView({ kind: 'locked', error: null });
      if (kind === 'unknown') throw new DomainError('review_invalid');
      if (kind === 'review') {
        const preview = await cuadra.reviews.read(file, opts);
        if (live()) setView({ kind: 'review', preview });
        return;
      }
      if (workspaceId === undefined) {
        const info = await cuadra.backup.inspect(file, opts);
        if (!live()) return;
        if (!info.ok) throw new DomainError(info.error ?? 'backup_invalid');
        if (info.workspaces.length > 1) return setView({ kind: 'choose', spaces: info.workspaces });
      }
      const check = await cuadra.reviews.checkBook(file, { ...opts, ...(workspaceId === undefined ? {} : { workspaceId }) });
      if (live()) setView({ kind: 'book', check });
    } catch (error) {
      if (!live()) return;
      if (isDomainError(error) && error.code === 'wrong_password') return setView({ kind: 'locked', error: errorMessage(error, t) });
      fail(error);
    }
  };

  const take = async (file: File | undefined) => {
    if (file === undefined) return;
    attempt.current += 1;
    if (file.size > MAX_BACKUP_BYTES) return fail(new DomainError('review_invalid'));
    setView({ kind: 'reading' });
    await look(file, undefined);
  };
  // El que ya se eligió en Traer datos o se compartió con Cuadra.
  useEffect(() => void take(takeFile() ?? undefined), []);
  const pick = () => {
    if (picker.current === null) return;
    picker.current.value = '';
    picker.current.click();
  };

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    const value = password.current?.value ?? '';
    if (secret.current === null || busy) return;
    if (value === '') {
      password.current?.focus();
      return setView({ kind: 'locked', error: t('review.open.passwordMissing') });
    }
    setBusy(true);
    await look(secret.current.file, value);
    setBusy(false);
  };

  const openBook = async (check: BookCheck) => {
    if (secret.current === null) return;
    setBusy(true);
    try {
      const { file, password: pass } = secret.current;
      const book = await cuadra.reviews.openBook(file, { workspaceId: check.workspaceId, ...(pass === undefined ? {} : { password: pass }) });
      secret.current = null;
      if (book.clashes.length === 0) go(`/e/${book.workspaceId}`, { replace: true });
      else setView({ kind: 'opened', book });
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const drop = (e: DragEvent) => {
    if (e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    void take(e.dataTransfer.files[0]);
  };

  return (
    <div className="rev rev--root" onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()} onDrop={drop}>
      <input ref={picker} type="file" accept={BACKUP_ACCEPT} className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={(e: ChangeEvent<HTMLInputElement>) => void take(e.target.files?.[0])} />
      {view.kind === 'applied' ? null : <PageHeader {...(view.kind === 'review' ? reviewHead(view.preview, t) : { title: t('review.open.title') })} />}
      {view.kind === 'review' ? (
        <ReviewAccept
          preview={view.preview}
          onCancel={reset}
          onDone={(wsId, outcome) => {
            const { closeThrough } = view.preview.file;
            secret.current = null;
            setView({ kind: 'applied', wsId, outcome, closeThrough });
          }}
        />
      ) : view.kind === 'applied' ? (
        <Applied {...view} />
      ) : (
        <>
          {view.kind === 'idle' ? (
            <EmptyState
              message={t('review.open.message')}
              action={
                <Button variant="filled" size="lg" icon={FolderOpen} onClick={pick}>
                  {t('review.open.pick')}
                </Button>
              }
            />
          ) : view.kind === 'reading' ? (
            <Skeleton rows={4} label={t('review.open.reading')} />
          ) : view.kind === 'locked' ? (
            <form className="rev-form" onSubmit={(e) => void unlock(e)}>
              <FieldGroup>
                <Field label={t('review.open.password')} error={view.error ?? undefined}>
                  <Input type="password"
                    ref={password}
                    name="file-password"
                    autoComplete="off"
                    autoFocus
                    enterKeyHint="go"
                    defaultValue=""
                    onInput={() => {
                      if (view.error !== null) setView({ kind: 'locked', error: null });
                    }}
                  />
                </Field>
              </FieldGroup>
              <div className="rev-actions">
                <Button type="submit" variant="filled" icon={KeyRound} loading={busy}>
                  {t('review.open.unlock')}
                </Button>
                <Button variant="ghost" onClick={reset}>
                  {t('ui.cancel')}
                </Button>
              </div>
            </form>
          ) : view.kind === 'choose' ? (
            <section className="rev-section" aria-labelledby="rev-choose">
              <h2 id="rev-choose" className="rev-h2">
                {t('review.open.choose')}
              </h2>
              <List>
                {view.spaces.map((s) => (
                  <ListItem
                    key={s.id}
                    title={s.name}
                    meta={t('review.book.movements', { n: s.transactions })}
                    chevron
                    onOpen={() => {
                      const now = secret.current;
                      if (now === null) return;
                      setView({ kind: 'reading' });
                      void look(now.file, now.password, s.id);
                    }}
                  />
                ))}
              </List>
            </section>
          ) : view.kind === 'book' ? (
            <section className="rev-book" aria-labelledby="rev-book">
              <h2 id="rev-book" className="rev-book__name">
                {view.check.name}
              </h2>
              <p className="rev-book__meta num">
                {t('review.book.movements', { n: view.check.transactions })} · {t('review.book.at', { date: formatDate(view.check.bookAt.slice(0, 10)) })}
              </p>
              {view.check.verified ? null : <Banner tone="warn" title={t('review.book.unverified')} />}
              {view.check.lost.length === 0 ? null : (
                <Banner tone="warn" title={t('review.book.lost')}>
                  {leftText(view.check.lost).join('. ')}
                </Banner>
              )}
              {view.check.pending === 0 ? null : <p className="rev-note">{t('review.book.pending', { n: view.check.pending })}</p>}
              <div className="rev-actions">
                {view.check.status === 'same' ? (
                  <Button variant="filled" size="lg" onClick={() => go(`/e/${view.check.workspaceId}`)}>
                    {t('review.book.same')}
                  </Button>
                ) : (
                  <Button variant="filled" size="lg" loading={busy} onClick={() => void openBook(view.check)}>
                    {t(view.check.status === 'new' ? 'review.book.open' : 'review.book.renew')}
                  </Button>
                )}
                <Button variant="ghost" onClick={reset}>
                  {t('ui.cancel')}
                </Button>
              </div>
            </section>
          ) : view.kind === 'opened' ? (
            <section className="rev-section" aria-labelledby="rev-kept">
              <h2 id="rev-kept" className="rev-h2">
                {t('review.book.clashes', { n: view.book.clashes.length })}
              </h2>
              <List>
                {view.book.clashes.map((p) => (
                  <ListItem
                    key={p.index}
                    title={p.entry?.memo ?? (p.movement?.description.trim() || t('review.untitled'))}
                    meta={[(p.entry ?? p.movement)?.date].flatMap((d) => (d === undefined ? [] : [formatDate(d)])).join('')}
                  />
                ))}
              </List>
              <div className="rev-actions">
                <Button variant="filled" onClick={() => go(`/e/${view.book.workspaceId}`, { replace: true })}>
                  {t('review.book.go')}
                </Button>
              </div>
            </section>
          ) : (
            <Banner
              tone="error"
              title={view.message}
              action={
                <>
                  {view.yours ? (
                    <Button variant="ghost" onClick={() => go('/respaldo')}>
                      {t('review.open.toBackup')}
                    </Button>
                  ) : null}
                  <Button onClick={pick}>{t('review.open.another')}</Button>
                </>
              }
            />
          )}
        </>
      )}
    </div>
  );
}

function Applied({ wsId, outcome, closeThrough }: { wsId: Id; outcome: ReviewOutcome; closeThrough: string | null }) {
  const t = useT();
  const go = useGo();
  return (
    <div className="rev-done" role="status">
      <DoneMark size="4rem" />
      <h1 className="rev-done__title">{outcome.applied > 0 ? t('review.done.applied', { n: outcome.applied }) : t('review.done.none')}</h1>
      <div className="rev-done__actions">
        {outcome.questions > 0 ? (
          <Button variant="primary" size="lg" onClick={() => go(`/e/${wsId}/preguntas`)}>
            {t('review.done.questions', { n: outcome.questions })}
          </Button>
        ) : closeThrough !== null ? (
          <Button variant="primary" size="lg" onClick={() => go(`/e/${wsId}/cierres`)}>
            {t('review.done.close', { month: formatPeriod(closeThrough, 'month') })}
          </Button>
        ) : null}
        <Button size="lg" onClick={() => go(`/e/${wsId}`)}>
          {t('review.book.go')}
        </Button>
      </div>
    </div>
  );
}
