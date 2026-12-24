// Una conversación sobre un movimiento: de qué se habla, qué se preguntó y qué se contestó, y debajo lo que toca hacer.
import { Camera } from 'lucide-react';
import { useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { MAX_ANSWER_LENGTH, type Currency, type Field, type Question, type QuestionAnswer } from '../../../core';
import { optionMark } from '../../../app/data/categories';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { usePushToast, useWorkspaceId } from '../../../app/data/hooks';
import { prepareAttachment } from '../../../app/data/photo';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useBackMovement } from '../../../app/record/useBackMovement';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, Chip, Combobox, Field as FormField, FieldGroup, KindBadge, tap, Textarea } from '../../../ui';
import { reviewDefs, type Book } from '../data';

const QUICK = 4;
const MOVEMENTS = 3;

/** Las opciones que valen para esos movimientos, las más usadas delante. */
function useChoices(field: Field | undefined, q: Question) {
  const ws = useWorkspaceId();
  const directions = new Set(q.movements.map((m) => m.direction));
  const plain = q.movements.every((m) => m.kind === 'income' || m.kind === 'expense');
  const direction = plain && directions.size === 1 ? q.movements[0]?.direction : undefined;
  const kind = direction === 'in' ? ('income' as const) : ('expense' as const);
  const used = useCuadraQuery({ ...reviewDefs.usedOptions(ws, field?.id, kind), enabled: field !== undefined && direction !== undefined });
  return useMemo(() => {
    if (field === undefined || direction === undefined) return [];
    const count = new Map((used.data?.groups ?? []).map((g) => [g.key, g.count]));
    return field.options
      .filter((o) => o.active && (o.appliesTo === 'both' || o.appliesTo === direction))
      .sort((a, b) => (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0) || a.sortOrder - b.sortOrder);
  }, [field, direction, used.data]);
}

/** De qué movimientos se habla: cada uno abre su ficha. */
function Movements({ q, book, currency }: { q: Question; book: Book; currency: Currency }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const today = useToday();
  const [all, setAll] = useState(false);
  const shown = all ? q.movements : q.movements.slice(0, MOVEMENTS);
  const rest = q.movements.length - shown.length;
  return (
    <ul className="rev-q__movs" role="list">
      {shown.map((m) => {
        const to = hrefFor({ type: 'movement', id: m.id }, ws)!;
        return (
          <li key={m.id}>
            <a className="rev-q__mov ui-state" href={hrefOf(to)} onClick={tap(() => go(to))}>
              <KindBadge kind={m.kind} iconOnly size="mark" />
              <span className="rev-q__what">
                <span className="rev-q__name">{m.description.trim() || t(`review.kind.${m.kind}`)}</span>
                <span className="rev-q__where">{[formatShortDate(m.date, today), book.accounts.find((a) => a.id === m.accountId)?.name].filter(Boolean).join(' · ')}</span>
              </span>
              <AmountText minor={m.amountMinor} currency={currency} {...(m.kind === 'opening' ? { neutral: true } : { kind: m.kind })} />
            </a>
          </li>
        );
      })}
      {rest > 0 ? (
        <li>
          <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
            {t('review.more', { n: rest })}
          </Button>
        </li>
      ) : null}
    </ul>
  );
}

export interface QuestionCardProps {
  question: Question;
  book: Book;
  currency: Currency;
  /** Con lo que se contesta a la vista. */
  open: boolean;
  /** Quien abrió la libreta es quien revisa la de otro: anota lo que le dijeron, no contesta. */
  asker: boolean;
  onOpen: () => void;
  /** Contestada o dejada como estaba: la pantalla pasa a la siguiente. */
  onDone: () => void;
  onClose: () => void;
  closing: boolean;
}

export function QuestionCard({ question: q, book, currency, open, asker, onOpen, onDone, onClose, closing }: QuestionCardProps) {
  const t = useT();
  const today = useToday();
  const titleId = useId();
  const answered = q.answer !== null;
  const reply = asker ? t('review.questions.note') : t('review.questions.send');
  let foot: ReactNode;
  if (open) foot = <Reply question={q} book={book} reply={reply} onDone={onDone} />;
  else if (answered) {
    foot = (
      <div className="rev-q__foot">
        <Button size="sm" variant="ghost" onClick={onOpen}>
          {t('review.questions.change')}
        </Button>
        <Button variant="secondary" data-accept="" loading={closing} aria-label={t('review.questions.closeName', { text: q.text })} onClick={onClose}>
          {t('review.questions.close')}
        </Button>
      </div>
    );
  } else {
    foot = (
      <div className="rev-q__foot">
        <Button variant="secondary" data-accept="" aria-label={t('review.questions.replyName', { action: reply, text: q.text })} onClick={onOpen}>
          {reply}
        </Button>
      </div>
    );
  }
  return (
    <article className="rev-q" data-row={q.id} data-open={open || undefined} aria-labelledby={titleId}>
      <Movements q={q} book={book} currency={currency} />
      <div className="rev-q__talk">
        <div className="rev-q__bubble rev-q__bubble--ask">
          <h2 id={titleId} className="rev-q__text">
            {q.text}
          </h2>
          <span className="rev-q__when">{formatShortDate(q.askedAt.slice(0, 10), today)}</span>
        </div>
        {answered ? (
          <div className="rev-q__bubble rev-q__bubble--answer">
            <p className="rev-q__text">
              <span className="visually-hidden">{t('review.questions.answer')}: </span>
              {q.answer}
            </p>
            <span className="rev-q__when">{formatShortDate(q.answeredAt!.slice(0, 10), today)}</span>
          </div>
        ) : null}
      </div>
      {foot}
    </article>
  );
}

/** Contestar ahí mismo: la categoría de un toque, o con una frase o una foto. */
function Reply({ question: q, book, reply, onDone }: { question: Question; book: Book; reply: string; onDone: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const toast = usePushToast();
  const backWith = useBackMovement();
  const [other, setOther] = useState(false);
  const [missing, setMissing] = useState(false);
  const [sending, setSending] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const field = book.fields.find((f) => f.active && f.role === 'category');
  const choices = useChoices(field, q);
  // Lo adjuntado con la última respuesta: «Deshacer» también lo quita.
  const added = useRef<string[]>([]);
  const answer = useCuadraMutation((c, a: QuestionAnswer) => c.questions.answer(q.id, a), {
    successToast: (r) => (r.skipped > 0 ? { key: 'review.questions.skipped', params: { n: r.skipped } } : 'review.questions.answered'),
    undo: async (c) => {
      for (const id of added.current) await c.attachments.remove(id);
      await c.questions.retract(q.id);
    },
  });
  // `isPending` llega un instante tarde: dos Enter seguidos contestarían dos veces.
  const replying = useRef(false);
  const send = (a: QuestionAnswer) => {
    if (replying.current) return;
    replying.current = true;
    answer.mutate(a, { onSuccess: onDone, onSettled: () => (replying.current = false) });
  };

  const onPhoto = async (file: File | undefined) => {
    const first = q.movements[0];
    if (file === undefined || first === undefined) return;
    setSending(true);
    try {
      const saved = await cuadra.attachments.add(first.id, [await prepareAttachment(file)]);
      added.current = saved.value.map((a) => a.id);
      void backWith(first.id, [file]);
      send({ text: text.current?.value.trim() || t('review.questions.photoAnswer') });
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
    if (value === '') return text.current?.focus();
    added.current = [];
    send({ text: value });
  };
  const pick = (fieldId: string, optionId: string) => {
    added.current = [];
    send({ fieldId, optionId });
  };

  return (
    <div className="rev-q__reply">
      {choices.length === 0 || field === undefined ? null : (
        <div className="rev-q__chips" role="group" aria-label={field.label}>
          <span className="rev-q__label" aria-hidden="true">
            {field.label}
          </span>
          {choices.slice(0, QUICK).map((o) => (
            <Chip key={o.id} disabled={busy} selected={q.answer === o.label} mark={optionMark(field, o, 'sm')} onClick={() => pick(field.id, o.id)}>
              {o.label}
            </Chip>
          ))}
          {choices.length > QUICK ? (
            <Chip aria-expanded={other} selected={other} onClick={() => setOther(!other)}>
              {t('review.questions.other')}
            </Chip>
          ) : null}
        </div>
      )}
      {other && field !== undefined ? (
        <FieldGroup>
          <FormField label={field.label}>
            <Combobox autoFocus options={choices.map((o) => ({ value: o.id, label: o.label }))} value={null} onChange={(optionId) => pick(field.id, optionId)} />
          </FormField>
        </FieldGroup>
      ) : null}
      <form className="rev-q__write" onSubmit={onText} noValidate>
        <FieldGroup>
          <FormField label={t('review.questions.answer')} error={missing ? t('review.questions.answerMissing') : undefined}>
            <Textarea
              ref={text}
              rows={1}
              maxLength={MAX_ANSWER_LENGTH}
              defaultValue={q.answer ?? ''}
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
        <div className="rev-q__foot">
          {q.movements.length === 1 ? (
            <>
              <input ref={camera} type="file" accept="image/*,application/pdf" className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={(e) => void onPhoto(e.target.files?.[0])} />
              <Button variant="ghost" icon={Camera} loading={sending} onClick={() => camera.current?.click()}>
                {t('review.questions.photo')}
              </Button>
            </>
          ) : null}
          <Button type="submit" variant="filled" data-accept="" loading={answer.isPending}>
            {reply}
          </Button>
        </div>
      </form>
    </div>
  );
}
