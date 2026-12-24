// Una pregunta sin contestar: qué movimiento, qué quiere saber y las respuestas a un toque.
import { Camera, ListFilter, MessageSquareText } from 'lucide-react';
import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { MAX_ANSWER_LENGTH, type Currency, type Field, type Question, type QuestionAnswer } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { usePushToast, useWorkspaceId } from '../../../app/data/hooks';
import { prepareAttachment } from '../../../app/data/photo';
import { TX_TABLES } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Button, Card, Chip, Combobox, Field as FormField, FieldGroup, List, ListItem, Textarea } from '../../../ui';
import type { Book } from '../data';

const QUICK = 5;
const MOVEMENTS = 3;

/** Las opciones que valen para esos movimientos, las más usadas delante. */
function useChoices(field: Field | undefined, q: Question) {
  const ws = useWorkspaceId();
  const directions = new Set(q.movements.map((m) => m.direction));
  const plain = q.movements.every((m) => m.kind === 'income' || m.kind === 'expense');
  const direction = plain && directions.size === 1 ? q.movements[0]?.direction : undefined;
  const kind = direction === 'in' ? ('income' as const) : ('expense' as const);
  const used = useCuadraQuery({
    key: ['review.usedOptions', ws, field?.id ?? '', kind],
    tables: TX_TABLES,
    fn: (c) => c.queries.summarize(ws, { filter: { period: { preset: 'last_12_months' }, kinds: [kind] }, groupBy: { by: 'field', fieldId: field!.id } }),
    enabled: field !== undefined && direction !== undefined,
  });
  return useMemo(() => {
    if (field === undefined || direction === undefined) return [];
    const count = new Map((used.data?.groups ?? []).map((g) => [g.key, g.count]));
    return field.options
      .filter((o) => o.active && (o.appliesTo === 'both' || o.appliesTo === direction))
      .sort((a, b) => (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0) || a.sortOrder - b.sortOrder);
  }, [field, direction, used.data]);
}

export function QuestionCard({ question: q, book, currency, onDone }: { question: Question; book: Book; currency: Currency; onDone?: () => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const cuadra = useCuadra();
  const toast = usePushToast();
  const titleId = useId();
  const [open, setOpen] = useState<'none' | 'other' | 'text'>('none');
  const [missing, setMissing] = useState(false);
  const [sending, setSending] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const field = book.fields.find((f) => f.active && f.role === 'category');
  const choices = useChoices(field, q);
  const answer = useCuadraMutation((c, a: QuestionAnswer) => c.questions.answer(q.id, a), {
    successToast: (r) => (r.skipped > 0 ? { key: 'review.questions.skipped', params: { n: r.skipped } } : 'review.questions.answered'),
  });
  // `isPending` llega un instante tarde: dos Enter seguidos contestarían dos veces.
  const replying = useRef(false);
  const reply = (a: QuestionAnswer) => {
    if (replying.current) return;
    replying.current = true;
    answer.mutate(a, { onSuccess: () => onDone?.(), onSettled: () => (replying.current = false) });
  };

  const onPhoto = async (file: File | undefined) => {
    const first = q.movements[0];
    if (file === undefined || first === undefined) return;
    setSending(true);
    try {
      await cuadra.attachments.add(first.id, [await prepareAttachment(file)]);
      reply({ text: t('review.questions.photoAnswer') });
    } catch (error) {
      toast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    } finally {
      setSending(false);
    }
  };
  const busy = answer.isPending || sending;
  const onText = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const value = text.current?.value.trim() ?? '';
    setMissing(value === '');
    if (value === '') text.current?.focus();
    else reply({ text: value });
  };
  const rest = q.movements.length - MOVEMENTS;

  return (
    <Card as="article" className="rev-ask" aria-labelledby={titleId}>
      <h2 id={titleId} className="rev-ask__text">
        {q.text}
      </h2>
      <ul className="rev-ask__movs" role="list">
        {q.movements.slice(0, MOVEMENTS).map((m) => (
          <li key={m.id}>
            <a
              className="rev-ask__mov"
              href={hrefOf(`/e/${ws}/movimientos/${m.id}`)}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                go(`/e/${ws}/movimientos/${m.id}`);
              }}
            >
              <span className="rev-line__top">
                <span className="rev-line__name">{m.description.trim() || t(`review.kind.${m.kind}`)}</span>
                <AmountText minor={m.amountMinor} currency={currency} {...(m.kind === 'opening' ? { neutral: true } : { kind: m.kind })} />
              </span>
              <span className="rev-line__meta">{[formatDate(m.date), book.accounts.find((a) => a.id === m.accountId)?.name].filter(Boolean).join(' · ')}</span>
            </a>
          </li>
        ))}
        {rest > 0 ? <li className="rev-line__meta">{t('review.andMore', { n: rest })}</li> : null}
      </ul>

      {choices.length === 0 || field === undefined ? null : (
        <div className="rev-ask__chips" role="group" aria-label={field.label}>
          {choices.slice(0, QUICK).map((o) => (
            <Chip key={o.id} disabled={busy} onClick={() => reply({ fieldId: field.id, optionId: o.id })}>
              {o.label}
            </Chip>
          ))}
        </div>
      )}
      <div className="rev-ask__other">
        {choices.length > QUICK ? (
          <Button size="sm" variant="ghost" icon={ListFilter} aria-expanded={open === 'other'} onClick={() => setOpen(open === 'other' ? 'none' : 'other')}>
            {t('review.questions.other')}
          </Button>
        ) : null}
        {q.movements.length === 1 ? (
          <>
            <input ref={camera} type="file" accept="image/*,application/pdf" className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={(e) => void onPhoto(e.target.files?.[0])} />
            <Button size="sm" variant="ghost" icon={Camera} loading={sending} onClick={() => camera.current?.click()}>
              {t('review.questions.photo')}
            </Button>
          </>
        ) : null}
        <Button size="sm" variant="ghost" icon={MessageSquareText} aria-expanded={open === 'text'} onClick={() => setOpen(open === 'text' ? 'none' : 'text')}>
          {t('review.questions.write')}
        </Button>
      </div>
      {open === 'other' && field !== undefined ? (
        <FieldGroup>
          <FormField label={field.label}>
            <Combobox options={choices.map((o) => ({ value: o.id, label: o.label }))} value={null} onChange={(optionId) => reply({ fieldId: field.id, optionId })} />
          </FormField>
        </FieldGroup>
      ) : null}
      {open === 'text' ? (
        <form className="rev-form" onSubmit={onText} noValidate>
          <FieldGroup>
            <FormField label={t('review.questions.answer')} error={missing ? t('review.questions.answerMissing') : undefined}>
              <Textarea
                ref={text}
                rows={2}
                maxLength={MAX_ANSWER_LENGTH}
                defaultValue={q.answer ?? ''}
                autoFocus
                enterKeyHint="send"
                onChange={() => setMissing(false)}
                // Enter manda, como dice el teclado; con Mayús baja de línea.
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }}
              />
            </FormField>
          </FieldGroup>
          <Button type="submit" variant="filled" loading={busy}>
            {t('review.questions.send')}
          </Button>
        </form>
      ) : null}
    </Card>
  );
}

/** Las contestadas: qué se preguntó y qué se dijo. */
export function AnsweredList({ questions, onEdit, onClose }: { questions: readonly Question[]; onEdit: (q: Question) => void; onClose: (ids: string[]) => void }) {
  const t = useT();
  return (
    <List label={t('review.questions.answeredTitle')}>
      {questions.map((q) => (
        <ListItem
          key={q.id}
          title={q.answer ?? ''}
          name={q.text}
          meta={[q.text, q.movements[0] === undefined ? null : `${formatDate(q.movements[0].date)}, ${q.movements[0].description || t(`review.kind.${q.movements[0].kind}`)}`].filter(Boolean).join(' · ')}
          onOpen={() => onEdit(q)}
          actions={[{ id: 'close', label: t('review.questions.close'), onSelect: () => onClose([q.id]) }]}
        />
      ))}
    </List>
  );
}
