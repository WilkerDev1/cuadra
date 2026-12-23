// /e/:ws/impuestos/presentado/:key (hoja): anotar que ya lo presenté, con su fecha y su número. Cuadra no manda nada.
import { useEffect, useState, type FormEvent } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { useReversible } from '../../../app/data/useReversible';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import type { FileInput, Filing, FiscalMonth, Minor, MonthObligation, ObligationKey } from '../../../core';
import { useT } from '../../../i18n';
import { Button, DateField, DetailData, DoneMark, Field, FieldGroup, Input, SheetSave, Skeleton } from '../../../ui';
import { Failed, focusBad } from '../components/bits';
import { taxDefs, useFiscalMonth, useTax } from '../data';
import { firstOf } from '../model';
import { useTaxWords } from '../words';
import '../taxes.css';

export function Component() {
  const t = useT();
  const { key = '' } = useParams();
  const [search] = useSearchParams();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const { setTitle } = useSheet();
  const { month } = useFiscalMonth();
  const obligation = key as ObligationKey;
  const period = search.get('de') ?? month;
  const q = useTax(taxDefs.month(ws, month ?? ''), month !== undefined);
  const filings = useTax(taxDefs.filings(ws, obligation, period ?? ''), period !== undefined);
  // «Marcar otra vez» va directo al formulario.
  const [again, setAgain] = useState(search.get('otra') === '1');
  const when = period === undefined ? '' : period.length === 4 ? period : words.month(period);
  useEffect(() => {
    if (when !== '') setTitle(t('taxes.file.title', { name: words.name({ key: obligation }), month: when }));
  }, [setTitle, t, words, obligation, when]);
  if (q.isError || filings.isError) return <Failed retry={() => { void q.refetch(); void filings.refetch(); }} />;
  if (q.data === undefined || filings.data === undefined || period === undefined) return <Skeleton rows={3} />;
  const o = q.data.obligations.find((x) => x.key === obligation && x.period === period);
  const filing = filings.data[0];
  if (filing !== undefined && !again) return <Done filing={filing} redo={() => setAgain(true)} />;
  return <Mark obligation={obligation} period={period} {...(o === undefined ? {} : { o })} m={q.data} />;
}

function Mark({ obligation, period, o, m }: { obligation: ObligationKey; period: string; o?: MonthObligation; m: FiscalMonth }) {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const today = useToday();
  const words = useTaxWords();
  const act = useReversible();
  const zero = o?.figures?.['count'] === 0;
  const [date, setDate] = useState<string>(today);
  const [reference, setReference] = useState('');
  // El mes siguiente arrastra lo que se declaró, que puede no ser lo que da el libro.
  const asksCredit = obligation === 'it1' && m.vat.newCreditMinor > 0;
  const [credit, setCredit] = useState<{ minor: Minor | null; ok: boolean }>({ minor: m.vat.newCreditMinor, ok: true });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const min = firstOf(period.length === 4 ? `${period}-01` : period);
  const badDate = date === '' || date > today || date < min;
  const badCredit = asksCredit && (!credit.ok || credit.minor === null || credit.minor < 0);
  const save = async (status: NonNullable<FileInput['status']>) => {
    setTried(true);
    if (status !== 'not_applicable' && (badDate || badCredit)) return;
    setBusy(true);
    const ok = await act(
      async () => {
        const { value } = await cuadra.fiscal.file(ws, {
          obligation, period, status, reference: reference.trim(),
          ...(status === 'not_applicable' ? {} : { filedAt: date }),
          ...(asksCredit && status !== 'not_applicable' && credit.minor !== null && credit.minor !== m.vat.newCreditMinor ? { newCreditMinor: credit.minor } : {}),
        });
        return () => cuadra.fiscal.unfile(value.id, t('taxes.undo.reason'));
      },
      { key: status === 'not_applicable' ? 'taxes.toast.skipped' : 'taxes.toast.filed', params: { name: words.name({ key: obligation }) } },
    );
    setBusy(false);
    if (ok) {
      sheet.setDirty(false);
      sheet.back();
    }
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    focusBad(e.currentTarget);
    void save(zero ? 'filed_zero' : 'filed');
  };
  return (
    <form className="tx-step" onSubmit={submit} noValidate>
      <FieldGroup>
        <Field label={t('taxes.file.date')} {...(tried && badDate ? { error: t('taxes.file.bad.date') } : {})}>
          <DateField value={date} onChange={(v) => { setDate(v); sheet.setDirty(true); }} today={today} min={min} max={today} />
        </Field>
        <Field label={t('taxes.file.reference')} aside={t('upcoming.optional')}>
          <Input value={reference} onChange={(e) => { setReference(e.currentTarget.value); sheet.setDirty(true); }} maxLength={80} autoComplete="off" className="num" />
        </Field>
        {asksCredit ? (
          <Field label={t('taxes.file.credit')} {...(tried && badCredit ? { error: t('taxes.file.bad.credit') } : {})}>
            <MoneyInput value={credit.minor} onChange={(minor, ok) => setCredit({ minor, ok })} />
          </Field>
        ) : null}
      </FieldGroup>
      <p className="tx-note">{t('taxes.file.note')}</p>
      <SheetSave>
        <div className="tx-do">
          <Button type="submit" variant="primary" size="lg" fullWidth loading={busy}>{t(zero ? 'taxes.file.markZero' : 'taxes.file.mark')}</Button>
          {o?.figures === null || o === undefined ? <Button variant="ghost" fullWidth disabled={busy} onClick={() => void save('not_applicable')}>{t('taxes.file.skip')}</Button> : null}
        </div>
      </SheetSave>
    </form>
  );
}

function Done({ filing, redo }: { filing: Filing; redo: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const words = useTaxWords();
  const act = useReversible();
  const [busy, setBusy] = useState(false);
  const skipped = filing.status === 'not_applicable';
  const remove = async () => {
    setBusy(true);
    const ok = await act(
      async () => {
        await cuadra.fiscal.unfile(filing.id, t('taxes.undo.reason'));
        const { obligation, period, status, filedAt, reference } = filing;
        const credit = filing.figures?.['newCreditMinor'];
        return () => cuadra.fiscal.file(ws, { obligation, period, status, filedAt, reference, ...(obligation === 'it1' && credit !== undefined ? { newCreditMinor: credit } : {}) });
      },
      { key: 'taxes.toast.unfiled', params: { name: words.name({ key: filing.obligation }) } },
    );
    setBusy(false);
    if (ok) sheet.back();
  };
  return (
    <div className="tx-step">
      <p className="tx-alldone"><DoneMark size="3rem" /><strong className="t-title-lg">{t(skipped ? 'taxes.filed.skipped' : filing.status === 'filed_zero' ? 'taxes.filed.zero' : 'taxes.filed')}</strong></p>
      <DetailData
        rows={[
          { id: 'date', label: t('taxes.file.date'), value: words.fullDate(filing.filedAt) },
          ...(filing.reference === '' ? [] : [{ id: 'reference', label: t('taxes.file.reference'), value: <span className="num">{filing.reference}</span> }]),
        ]}
      />
      <SheetSave>
        <div className="tx-do">
          <Button size="lg" fullWidth onClick={redo}>{t('taxes.file.again')}</Button>
          <Button variant="ghost" fullWidth loading={busy} onClick={() => void remove()}>{t('taxes.file.remove')}</Button>
        </div>
      </SheetSave>
    </div>
  );
}
