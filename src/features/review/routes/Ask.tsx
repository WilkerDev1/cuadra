// /e/:wsId/preguntar?mov=id,id (hoja) — la pregunta ya viene escrita: se manda tal cual o se cambia.
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { MAX_QUESTION_LENGTH } from '../../../core';
import { useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Button, Chip, DEFAULT_CURRENCY, Field, Textarea } from '../../../ui';
import '../review.css';

const READY = ['what', 'receipt', 'personal'] as const;

/** De qué movimiento se habla: con el teclado se llega aquí desde una fila, sin haberlo abierto. */
function About({ id }: { id: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useWorkspace().data?.currency ?? DEFAULT_CURRENCY;
  const tx = useCuadraQuery({ ...queryDefs.transaction(ws, id), enabled: id !== '' }).data;
  if (tx === undefined || tx === null) return null;
  return (
    <p className="rev-about">
      <span className="rev-line__top">
        <span className="rev-line__name">{tx.description.trim() || t(`review.kind.${tx.kind}`)}</span>
        <AmountText minor={tx.amountMinor} currency={currency} {...(tx.kind === 'opening' ? { neutral: true } : { kind: tx.kind })} />
      </span>
      <span className="rev-line__meta">{formatDate(tx.date)}</span>
    </p>
  );
}

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { close, setDirty } = useSheet();
  const [search] = useSearchParams();
  const ids = useMemo(() => (search.get('mov') ?? '').split(',').filter((x) => x !== ''), [search]);
  const [text, setText] = useState(() => t('review.ask.what'));
  const [missing, setMissing] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const ask = useCuadraMutation((c, value: string) => c.questions.ask({ workspaceId: ws, transactionIds: ids, text: value }), { successToast: 'review.ask.done' });
  const change = (value: string) => {
    setText(value);
    setMissing(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() === '') {
      setMissing(true);
      return area.current?.focus();
    }
    ask.mutate(text, {
      onSuccess: () => {
        setDirty(false);
        close();
      },
    });
  };
  return (
    <form className="rev-form" onSubmit={submit} noValidate>
      {ids.length > 1 ? <p className="rev-note">{t('review.movements', { n: ids.length })}</p> : <About id={ids[0] ?? ''} />}
      <Field label={t('review.ask.label')} error={missing ? t('review.ask.missing') : undefined}>
        <Textarea
          ref={area}
          rows={3}
          value={text}
          maxLength={MAX_QUESTION_LENGTH}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => change(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit(e);
          }}
        />
      </Field>
      <div className="rev-ask__chips" role="group" aria-label={t('review.ask.ready')}>
        {READY.map((k) => (
          <Chip key={k} selected={text === t(`review.ask.${k}`)} onClick={() => change(t(`review.ask.${k}`))}>
            {t(`review.ask.${k}`)}
          </Chip>
        ))}
      </div>
      <Button type="submit" variant="primary" size="lg" fullWidth loading={ask.isPending}>
        {t('review.ask.send')}
      </Button>
    </form>
  );
}
