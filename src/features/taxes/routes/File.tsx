// /e/:ws/impuestos/presentado/:key (hoja): anotar que ya lo presenté, con su fecha y su número. Cuadra no manda nada.
import { useEffect, useState, type FormEvent } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { useReversible } from '../../../app/data/useReversible';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { OBLIGATION_KEYS, type FileInput, type Filing, type FiscalMonth, type Minor, type MonthObligation, type ObligationKey } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, DateField, DetailData, DoneMark, EmptyState, Field, FieldGroup, Input, SheetSave, Skeleton } from '../../../ui';
import { Failed, focusBad, useFocusWhenLost } from '../components/bits';
import { taxDefs, taxHref, useCurrent, useFiscalMonth, useTax } from '../data';
import { firstOf, isEmpty, markStart, skipsMonth } from '../model';
import { useTaxWords } from '../words';
import '../taxes.css';

/** Otra obligación u otro periodo es otra hoja: lo escrito en la anterior no pasa a esta. */
export function Component() {
  const { key = '' } = useParams();
  const [search] = useSearchParams();
  return <Of key={`${key}?${search.toString()}`} />;
}

function Of() {
  const t = useT();
  const { key = '' } = useParams();
  const [search] = useSearchParams();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const { setTitle } = useSheet();
  const { month } = useFiscalMonth();
  const today = useToday();
  const obligation = key as ObligationKey;
  const asked = search.get('de');
  // La dirección se puede escribir a mano: lo que no sea una obligación o un periodo no se anota.
  const known = (OBLIGATION_KEYS as readonly string[]).includes(key) && (asked === null || /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(asked));
  const period = asked ?? month;
  // De un mes anterior, sus cifras y no las del que se está mirando: el saldo a favor que se pide es el de ese.
  const of = period?.length === 7 ? period : month;
  const q = useTax(taxDefs.month(ws, of ?? ''), known && of !== undefined);
  const filings = useTax(taxDefs.filings(ws, obligation, period ?? ''), known && period !== undefined);
  // El formulario arranca con lo declarado: lo de antes del último cambio no vale.
  const m = useCurrent(q);
  const filed = useCurrent(filings);
  // «Marcar otra vez» va directo al formulario.
  const [again, setAgain] = useState(search.get('otra') === '1');
  const when = !known || period === undefined ? '' : period.length === 4 ? period : words.month(period);
  useEffect(() => {
    if (when !== '') setTitle(t('taxes.file.title', { name: words.name({ key: obligation }), month: when }));
  }, [setTitle, t, words, obligation, when]);
  if (!known) return <EmptyState variant="no-results" message={t('taxes.form.unknown')} />;
  if (q.isError || filings.isError) return <Failed retry={() => { void q.refetch(); void filings.refetch(); }} />;
  if (m === undefined || filed === undefined || period === undefined || of === undefined) return <Skeleton rows={3} />;
  const o = m.obligations.find((x) => x.key === obligation && x.period === period);
  const filing = filed[0];
  if (filing !== undefined && !again) return <Done filing={filing} redo={() => setAgain(true)} />;
  // Sin datos fiscales no se sabe si toca: primero eso.
  if (m.profile === null) return <NoProfile month={of} />;
  if (period > today.slice(0, period.length)) return <EmptyState variant="no-results" message={t('taxes.file.future')} />;
  return <Mark obligation={obligation} period={period} {...(o === undefined ? {} : { o })} {...(filing === undefined ? {} : { filing })} m={m} />;
}

function NoProfile({ month }: { month: string }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  return <EmptyState message={t('taxes.steps.noProfile')} action={<Button variant="filled" onClick={() => go(taxHref(ws, '', month))}>{t('taxes.settings.start')}</Button>} />;
}

function Mark({ obligation, period, o, filing, m }: { obligation: ObligationKey; period: string; o?: MonthObligation; filing?: Filing; m: FiscalMonth }) {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const today = useToday();
  const words = useTaxWords();
  const act = useReversible();
  const zero = o !== undefined && isEmpty(o);
  const canSkip = o === undefined || o.figures === null || skipsMonth(o);
  // Al volver a marcarlo se empieza por lo declarado, no por lo que da hoy el libro: eso se ve al lado.
  const [start] = useState(() => markStart(filing, m.vat.newCreditMinor, today));
  const [date, setDate] = useState<string>(start.date);
  const [reference, setReference] = useState(start.reference);
  // El mes siguiente arrastra lo que se declaró, que puede no ser lo que da el libro: tampoco cuando el libro no da nada.
  const asksCredit = obligation === 'it1';
  // Sin escribir nada, lo que se enseña sigue al libro (o a lo declarado): con la hoja abierta puede cambiar.
  const [typedCredit, setCredit] = useState<{ minor: Minor | null; ok: boolean } | null>(null);
  const credit = typedCredit ?? { minor: markStart(filing, m.vat.newCreditMinor, today).creditMinor, ok: true };
  const todays = asksCredit && filing !== undefined && credit.minor !== m.vat.newCreditMinor;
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
  // Al pasar de lo anotado al formulario, el botón que se pulsó ya no está.
  const form = useFocusWhenLost<HTMLFormElement>(null, true);
  return (
    <form ref={form} className="tx-step" onSubmit={submit} noValidate>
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
      {todays ? (
        <div className="tx-today">
          <p className="num">{t('taxes.file.today', { amount: words.money(m.vat.newCreditMinor) })}</p>
          <Button variant="ghost" size="sm" onClick={() => { setCredit({ minor: m.vat.newCreditMinor, ok: true }); sheet.setDirty(true); }}>{t('taxes.file.useToday')}</Button>
        </div>
      ) : null}
      <p className="tx-note">{t('taxes.file.note')}</p>
      <SheetSave>
        <div className="tx-do">
          <Button type="submit" variant="primary" size="lg" fullWidth loading={busy}>{t(zero ? 'taxes.file.markZero' : 'taxes.file.mark')}</Button>
          {canSkip ? <Button variant="ghost" fullWidth disabled={busy} onClick={() => void save('not_applicable')}>{t('taxes.file.skip')}</Button> : null}
        </div>
      </SheetSave>
    </form>
  );
}

function Done({ filing, redo }: { filing: Filing; redo: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const sheet = useSheet();
  const words = useTaxWords();
  const act = useReversible();
  const [busy, setBusy] = useState(false);
  const skipped = filing.status === 'not_applicable';
  const currency = useCurrency();
  // El del IR-17 sale de su hoja; el del IT-1 es el que se declaró, y es el que arrastra el mes siguiente.
  const credit = filing.obligation === 'it1' ? filing.figures?.['newCreditMinor'] : undefined;
  const remove = async () => {
    setBusy(true);
    const ok = await act(
      async () => {
        await cuadra.fiscal.unfile(filing.id, t('taxes.undo.reason'));
        return () => cuadra.fiscal.restoreFiling(filing.id);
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
          ...(skipped || credit === undefined || credit === 0 ? [] : [{ id: 'credit', label: t('taxes.file.credit'), value: <AmountText minor={credit} currency={currency} neutral /> }]),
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
