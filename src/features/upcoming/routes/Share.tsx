// Repartir lo que llegó: fijos hasta el próximo cobro, apartados y ahorros, en una hoja y con un botón.
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import { afterSharing, type AllocationInput, type AllocationView, type Id } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, DetailData, Field, Input, Skeleton, SheetSave, Total } from '../../../ui';
import { withAction } from '../../../app/data/answers';
import { useAmountField, useWords } from '../components/words';
import '../upcoming.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const [params] = useSearchParams();
  const from = params.get('de') ?? undefined;
  const q = useCuadraQuery(queryDefs.allocation(ws, from));
  if (q.isPending) return <Skeleton rows={6} />;
  if (q.isError) return <Banner tone="error">{errorMessage(q.error, t)}</Banner>;
  const a = q.data;
  if (a.fromAccountId === null || a.goals.length + a.savings.length === 0) return <Banner tone="info">{t('upcoming.share.none')}</Banner>;
  return <Form key={a.arrival?.transactionId ?? 'libre'} a={a} fromAccountId={a.fromAccountId} />;
}

function Form({ a, fromAccountId }: { a: AllocationView; fromAccountId: Id }) {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const words = useWords();
  const currency = useCurrency();
  const amount = useAmountField();
  const parts = [...a.goals.map((g) => ({ id: g.goalId, name: g.name, amountMinor: g.amountMinor })), ...a.savings.map((s) => ({ id: s.accountId, name: s.name, amountMinor: s.amountMinor }))];
  const [texts, setTexts] = useState<Record<Id, string>>(() => Object.fromEntries(parts.map((p) => [p.id, amount.text(p.amountMinor)])));
  const read = (id: Id) => amount.readOrZero(texts[id] ?? '');
  const amounts = parts.map((p) => read(p.id));
  const ok = amounts.every((m) => m !== null);
  const left = afterSharing(a.baseMinor, amounts.map((m) => m ?? 0));
  const apply = useCuadraMutation((c, input: AllocationInput) => withAction(c.allocation.apply(ws, input)), {
    successToast: (r) => ({ key: 'upcoming.toast.shared', params: { amount: words.money(r.value.totalMinor) } }),
    undo: (c, r) => (r.actionId === null ? Promise.resolve() : c.allocation.undo(r.actionId)),
    errorToast: false,
  });
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    apply.mutate(
      {
        fromAccountId,
        ...(a.arrival === null ? {} : { transactionId: a.arrival.transactionId }),
        goals: a.goals.map((g) => ({ goalId: g.goalId, amountMinor: read(g.goalId) ?? 0 })),
        savings: a.savings.map((s) => ({ accountId: s.accountId, amountMinor: read(s.accountId) ?? 0, description: t('upcoming.share.concept', { name: s.name }) })),
      },
      {
        onSuccess: () => {
          sheet.setDirty(false);
          sheet.back();
        },
      },
    );
  };
  const field = (id: Id, name: string) => (
    <Field key={id} label={name} {...(read(id) === null ? { error: t('upcoming.form.bad.amount') } : {})}>
      <Input
        inputMode="decimal" className="num" prefix={amount.prefix} value={texts[id] ?? ''} autoComplete="off"
        onChange={(e) => {
          setTexts({ ...texts, [id]: e.currentTarget.value });
          sheet.setDirty(true);
        }}
      />
    </Field>
  );
  const money = (minor: number) => <AmountText minor={minor} currency={currency} neutral />;
  return (
    <form className="up-form" onSubmit={save} noValidate>
      <div className="up-sum">
      <DetailData
        label={t('upcoming.share.from')}
        rows={[
          ...(a.arrival === null ? [] : [{ id: 'in', label: a.arrival.description, value: money(a.arrival.amountMinor) }]),
          { id: 'had', label: t(a.arrival === null ? 'upcoming.share.available' : 'upcoming.share.had'), value: money(a.beforeMinor) },
          ...(a.until === null ? [] : [{ id: 'out', label: t(a.approximate ? 'upcoming.share.fixedAbout' : 'upcoming.share.fixed', { date: words.short(a.until) }), value: money(-a.outMinor) }]),
        ]}
      />
      </div>
      {a.goals.length === 0 ? null : (
        <fieldset className="up-share">
          <legend className="t-title">{t('upcoming.goals')}</legend>
          {a.goals.map((g) => field(g.goalId, g.name))}
        </fieldset>
      )}
      {a.savings.length === 0 ? null : (
        <fieldset className="up-share">
          <legend className={a.goals.length === 0 ? 'visually-hidden' : 't-title'}>{t('upcoming.share.savings')}</legend>
          {a.savings.map((s) => field(s.accountId, s.name))}
        </fieldset>
      )}
      {apply.error === null ? null : <Banner tone="error">{errorMessage(apply.error, t)}</Banner>}
      <SheetSave>
        <output className="up-share__left" data-short={left < 0 || undefined}>
          <Total label={t(left < 0 ? 'upcoming.share.short' : 'upcoming.share.left')} minor={left} currency={currency} />
        </output>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={apply.isPending}>{t('upcoming.share.do')}</Button>
      </SheetSave>
    </form>
  );
}
