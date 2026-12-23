// La persona del negocio decide sobre lo que le devolvió su contador. Todo viene marcado: aceptar es un toque, y quitar algo, otro.
import { useMemo, useState } from 'react';
import type { Id, ReviewOutcome, ReviewPreview } from '../../../core';
import { useWorkspace } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { errorMessage } from '../../../app/data/errorMessage';
import { DomainError } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, formatPeriod } from '../../../i18n/format';
import { Banner, Button, DEFAULT_CURRENCY, PageHeader, Radio, Skeleton } from '../../../ui';
import { useBook, useValueCtx } from '../data';
import { beforeAfter, groupProposals, lineLabel } from '../logic/proposals';
import { ProposalBody, ProposalGroupView, type Picker, type ProposalsCtx } from './Proposals';

export function ReviewAccept({ preview, onDone, onCancel }: { preview: ReviewPreview; onDone: (wsId: Id, outcome: ReviewOutcome) => void; onCancel: () => void }) {
  const t = useT();
  const { file, proposals, questions } = preview;
  const ws = file.workspaceId;
  const book = useBook(ws);
  const values = useValueCtx(book);
  const currency = useWorkspace(ws).data?.currency ?? DEFAULT_CURRENCY;
  const [rejected, setRejected] = useState<ReadonlySet<number>>(new Set());
  const [taken, setTaken] = useState<ReadonlySet<number>>(new Set());
  const ready = useMemo(() => proposals.filter((p) => p.state === 'ready'), [proposals]);
  const clashes = useMemo(() => proposals.filter((p) => p.state === 'conflict'), [proposals]);
  const blocked = useMemo(() => proposals.filter((p) => p.state === 'blocked'), [proposals]);
  const groups = useMemo(() => groupProposals(ready, values), [ready, book.fields]);
  const apply = useCuadraMutation((c, _: undefined) => c.reviews.apply(file, { reject: [...rejected], take: [...taken] }), {});

  if (!book.ready) return <Skeleton rows={6} />;
  const ctx: ProposalsCtx = { book, values, currency };
  const picker: Picker = {
    isOn: (i) => !rejected.has(i),
    set: (indexes, on) =>
      setRejected((old) => {
        const next = new Set(old);
        for (const i of indexes) if (on) next.delete(i);
        else next.add(i);
        return next;
      }),
  };
  const take = (index: number, on: boolean) =>
    setTaken((old) => {
      const next = new Set(old);
      if (on) next.add(index);
      else next.delete(index);
      return next;
    });
  const total = ready.length - rejected.size + taken.size;
  const changes = ready.length + clashes.length + blocked.length;
  const month = formatPeriod(`${file.period}-01`, 'month');
  const meta = [preview.workspaceName, month].join(' · ');

  if (preview.appliedAt !== null) {
    return (
      <>
        <PageHeader title={t('review.accept.title', { n: file.ops.length, from: file.from })} meta={meta} />
        <Banner title={t('review.accept.already', { date: formatDate(preview.appliedAt.slice(0, 10)) })} action={<Button onClick={onCancel}>{t('review.open.another')}</Button>} />
      </>
    );
  }
  return (
    <>
      <PageHeader title={changes === 0 ? t('review.accept.onlyQuestions', { n: questions.length, from: file.from }) : t('review.accept.title', { n: changes, from: file.from })} meta={meta} />

      {groups.length === 0 ? null : (
        <div className="rev-groups">
          {groups.map((g) => (
            <ProposalGroupView key={g.key} group={g} ctx={ctx} picker={picker} />
          ))}
        </div>
      )}

      {clashes.length === 0 ? null : (
        <section className="rev-section" aria-labelledby="rev-clash">
          <h2 id="rev-clash" className="rev-h2">
            {t('review.clash.title', { n: clashes.length })}
          </h2>
          <div className="rev-rows">
            {clashes.map((p) => {
              const text = (side: 'before' | 'after') =>
                p.op === 'void'
                  ? t(side === 'before' ? 'review.clash.keep' : 'review.group.void', { n: 1 })
                  : p.lines.map((l) => `${lineLabel(l, values)}: ${beforeAfter(l, values)[side] ?? t('review.empty')}`).join(' · ');
              return (
                <fieldset key={p.index} className="rev-row rev-row--clash">
                  <legend className="rev-row__legend">
                    <ProposalBody proposal={{ ...p, lines: [] }} ctx={ctx} named />
                  </legend>
                  <Radio name={`clash-${p.index}`} label={text('before')} description={t('review.clash.mine')} checked={!taken.has(p.index)} onSelect={() => take(p.index, false)} />
                  <Radio name={`clash-${p.index}`} label={text('after')} description={file.from} checked={taken.has(p.index)} onSelect={() => take(p.index, true)} />
                </fieldset>
              );
            })}
          </div>
        </section>
      )}

      {blocked.length === 0 ? null : (
        <section className="rev-section" aria-labelledby="rev-blocked">
          <h2 id="rev-blocked" className="rev-h2">
            {t('review.blocked.title', { n: blocked.length })}
          </h2>
          <div className="rev-rows">
            {blocked.map((p) => (
              <div key={p.index} className="rev-row">
                <ProposalBody
                  proposal={p}
                  ctx={ctx}
                  named
                  after={
                    <span className="rev-line__why">
                      {errorMessage(new DomainError(p.reason ?? 'not_found', p.reason === 'split_mismatch' ? { reason: 'whole_purchase' } : undefined), t)}
                    </span>
                  }
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {questions.length === 0 || changes === 0 ? null : <p className="rev-note">{t('review.accept.questions', { n: questions.length })}</p>}
      {changes > 0 ? null : (
        <ul className="rev-asks" role="list">
          {questions.map((q) => (
            <li key={q.id}>{q.text}</li>
          ))}
        </ul>
      )}

      <div className="rev-foot">
        <Button variant="ghost" onClick={onCancel}>
          {t('ui.cancel')}
        </Button>
        <Button
          variant="primary"
          size="lg"
          loading={apply.isPending}
          onClick={() => apply.mutate(undefined, { onSuccess: (r) => onDone(ws, r.value) })}
        >
          {total > 0 ? t('review.accept.apply', { n: total }) : questions.length > 0 ? t('review.accept.saveQuestions') : t('review.accept.none')}
        </Button>
      </div>
    </>
  );
}
