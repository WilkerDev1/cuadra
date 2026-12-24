import { useState } from 'react';
import { useParams } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import type { CardView } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, ctrlEnterSaves, Field, FieldGroup, Select, SheetSave, Skeleton } from '../../../ui';
import '../accounts.css';

export function Component() {
  const t = useT();
  const { accountId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.card(useWorkspaceId(), accountId));
  if (q.isError) return <Banner tone="info">{t('accounts.card.notCard')}</Banner>;
  return q.data === undefined ? <Skeleton rows={3} /> : <Terms key={accountId} card={q.data} />;
}

function Terms({ card }: { card: CardView }) {
  const t = useT();
  const sheet = useSheet();
  const [closing, setClosing] = useState(String(card.terms?.closingDay ?? 20));
  const [due, setDue] = useState(String(card.terms?.dueDay ?? 14));
  const save = useCuadraMutation((c, on: boolean) => c.cards.setTerms(card.accountId, on ? { closingDay: Number(closing), dueDay: Number(due) } : null), {
    successToast: (_, on) => (on ? 'accounts.card.saved' : 'accounts.card.removed'),
    undo: (c) => c.cards.setTerms(card.accountId, card.terms),
  });
  // El mes, en rejilla como un calendario; «Último día» llena lo que queda de la última fila.
  const days = Array.from({ length: 31 }, (_, i) => (i === 30 ? { value: '31', label: t('accounts.card.lastDay'), span: 5 } : { value: String(i + 1), label: t('accounts.card.day', { n: i + 1 }), short: String(i + 1) }));
  const submit = (on: boolean) => save.mutate(on, { onSuccess: () => sheet.close() });
  const touched = (set: (v: string) => void) => (v: string) => {
    set(v);
    sheet.setDirty(true);
  };
  return (
    <form
      className="card-terms"
      onKeyDown={ctrlEnterSaves}
      onSubmit={(e) => {
        e.preventDefault();
        submit(true);
      }}
    >
      <FieldGroup>
        <Field label={t('accounts.card.closingDay')} half>
          <Select columns={7} value={closing} onChange={touched(setClosing)} options={days} />
        </Field>
        <Field label={t('accounts.card.dueDay')} half>
          <Select columns={7} value={due} onChange={touched(setDue)} options={days} />
        </Field>
      </FieldGroup>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={save.isPending}>
          {t('accounts.card.save')}
        </Button>
        {card.terms === null ? null : (
          <Button variant="ghost" fullWidth disabled={save.isPending} onClick={() => submit(false)}>
            {t('accounts.card.remove')}
          </Button>
        )}
      </SheetSave>
    </form>
  );
}
