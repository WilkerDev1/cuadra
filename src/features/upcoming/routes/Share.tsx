// Repartir lo que llegó: fijos hasta el próximo cobro, apartados y ahorros, en una hoja y con un botón.
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import { afterSharing, type AllocationInput, type AllocationView, type Id, type Minor } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, ctrlEnterSaves, DetailData, Field, FieldGroup, focusFirstInvalid, Skeleton, SheetSave, Total } from '../../../ui';
import { withAction } from '../../../app/data/answers';
import { useWords } from '../components/words';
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
  const parts = [...a.goals.map((g) => ({ id: g.goalId, amountMinor: g.amountMinor })), ...a.savings.map((s) => ({ id: s.accountId, amountMinor: s.amountMinor }))];
  // Vacío vale cero: no poner nada en un apartado es una respuesta.
  const [typed, setTyped] = useState<Record<Id, { minor: Minor | null; ok: boolean }>>(() => Object.fromEntries(parts.map((p) => [p.id, { minor: p.amountMinor || null, ok: true }])));
  const [tried, setTried] = useState(false);
  const read = (id: Id): Minor => typed[id]?.minor ?? 0;
  const wrong = (id: Id) => typed[id]?.ok === false || read(id) < 0;
  const total = parts.reduce((sum, p) => sum + (wrong(p.id) ? 0 : read(p.id)), 0);
  const nothing = tried && total === 0 && !parts.some((p) => wrong(p.id));
  const left = afterSharing(a.baseMinor, parts.map((p) => (wrong(p.id) ? 0 : read(p.id))));
  const apply = useCuadraMutation((c, input: AllocationInput) => withAction(c.allocation.apply(ws, input)), {
    successToast: (r) => ({ key: 'upcoming.toast.shared', params: { amount: words.money(r.value.totalMinor) } }),
    undo: (c, r) => (r.actionId === null ? Promise.resolve() : c.allocation.undo(r.actionId)),
    errorToast: false,
  });
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTried(true);
    if (parts.some((p) => wrong(p.id))) return focusFirstInvalid(e.currentTarget);
    if (total === 0) return focusFirstInvalid(e.currentTarget);
    apply.mutate(
      {
        fromAccountId,
        ...(a.arrival === null ? {} : { transactionId: a.arrival.transactionId }),
        goals: a.goals.map((g) => ({ goalId: g.goalId, amountMinor: read(g.goalId) })),
        savings: a.savings.map((s) => ({ accountId: s.accountId, amountMinor: read(s.accountId), description: t('upcoming.share.concept', { name: s.name }) })),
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
    <Field key={id} label={name} {...(wrong(id) ? { error: t('upcoming.form.bad.amount') } : nothing && id === parts[0]?.id ? { error: t('upcoming.share.nothing') } : {})}>
      <MoneyInput
        value={typed[id]?.minor ?? null}
        onChange={(minor, ok) => {
          setTyped((now) => ({ ...now, [id]: { minor, ok } }));
          sheet.setDirty(true);
        }}
      />
    </Field>
  );
  // Con las dos clases, cada bloque dice cuál es; con una sola no hace falta.
  const both = a.goals.length > 0 && a.savings.length > 0;
  const money = (minor: number) => <AmountText minor={minor} currency={currency} neutral />;
  return (
    <form className="up-form" onSubmit={save} onKeyDown={ctrlEnterSaves} noValidate>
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
        <FieldGroup {...(both ? { title: t('upcoming.goals') } : {})}>{a.goals.map((g) => field(g.goalId, g.name))}</FieldGroup>
      )}
      {a.savings.length === 0 ? null : (
        <FieldGroup {...(both ? { title: t('upcoming.share.savings') } : {})}>{a.savings.map((s) => field(s.accountId, s.name))}</FieldGroup>
      )}
      {apply.error === null ? null : <Banner tone="error">{errorMessage(apply.error, t)}</Banner>}
      <SheetSave>
        <output className="up-share__left" data-short={left < 0 || undefined}>
          <Total label={t(left < 0 ? 'upcoming.share.short' : 'upcoming.share.left')} minor={left} currency={currency} />
        </output>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={apply.isPending}>{total > 0 ? t('upcoming.share.doAmount', { amount: words.money(total) }) : t('upcoming.share.do')}</Button>
      </SheetSave>
    </form>
  );
}
