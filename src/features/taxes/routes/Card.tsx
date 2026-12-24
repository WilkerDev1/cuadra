// /e/:ws/impuestos/tarjeta (hoja): lo que la tarjeta retuvo del ITBIS en el mes. No sale del libro: está en su estado de cuenta.
import { useState, type FormEvent } from 'react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { useSheet } from '../../../app/registry/sheet';
import type { FiscalMonth, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Field, FieldGroup, SheetSave, Skeleton } from '../../../ui';
import { useFixes } from '../actions';
import { Failed, focusBad } from '../components/bits';
import { taxDefs, useCurrent, useFiscalMonth, useTax } from '../data';
import { useTaxWords } from '../words';
import '../taxes.css';

export function Component() {
  const ws = useWorkspaceId();
  const { month } = useFiscalMonth();
  const q = useTax(taxDefs.month(ws, month ?? ''), month !== undefined);
  const m = useCurrent(q, month);
  if (q.isError) return <Failed retry={() => void q.refetch()} />;
  if (m === undefined || m.month !== month) return <Skeleton rows={3} />;
  return <Form key={month} m={m} />;
}

function Form({ m }: { m: FiscalMonth }) {
  const t = useT();
  const sheet = useSheet();
  const words = useTaxWords();
  const fixes = useFixes();
  const collected = m.vat.sheet.annex.find((b) => b.box === 'A14')?.amountMinor ?? 0;
  const issue = m.issues.find((i) => i.fix.do === 'card_withheld');
  const start = m.cardWithheldMinor ?? (issue?.fix.do === 'card_withheld' ? issue.fix.suggestedMinor : null);
  const [amount, setAmount] = useState<{ minor: Minor | null; ok: boolean }>({ minor: start, ok: true });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const bad = !amount.ok || amount.minor === null || amount.minor < 0;
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    focusBad(e.currentTarget);
    setTried(true);
    if (bad) return;
    setBusy(true);
    const ok = await fixes.card(m.month, amount.minor!);
    setBusy(false);
    if (ok) {
      sheet.setDirty(false);
      sheet.back();
    }
  };
  return (
    <form className="tx-step" onSubmit={(e) => void submit(e)} noValidate>
      <p>{collected > 0 ? t('taxes.card.why', { collected: words.money(collected) }) : t('taxes.card.none', { month: words.month(m.month) })}</p>
      <FieldGroup>
        <Field label={t('taxes.card.amount')} {...(tried && bad ? { error: t('taxes.card.bad') } : {})}>
          <MoneyInput value={amount.minor} onChange={(minor, ok) => { setAmount({ minor, ok }); sheet.setDirty(true); }} />
        </Field>
      </FieldGroup>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={busy}>{t('taxes.card.save')}</Button>
      </SheetSave>
    </form>
  );
}
