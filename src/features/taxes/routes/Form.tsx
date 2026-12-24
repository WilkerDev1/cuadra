// /e/:ws/impuestos/606 (y 607, 608, 609, it1, ir17): el documento tal como sale, y a su lado los pasos para presentarlo.
import { useParams } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import type { FiscalMonth, MonthObligation, ObligationKey, StoredFiscalProfile } from '../../../core';
import { formatTaxId, shiftMonth } from '../../../core';
import { useT } from '../../../i18n';
import { EmptyState, MonthStepper, PageHeader, Skeleton } from '../../../ui';
import { BackToMonth, Before, ClosedNote, Failed } from '../components/bits';
import { Boxes, Bridge } from '../components/Boxes';
import { Consumers, Lines } from '../components/Lines';
import { Steps } from '../components/Steps';
import { taxDefs, useFiscalMonth, useTax } from '../data';
import { isFileForm, isForm, type FormId } from '../model';
import { monthText, useTaxWords } from '../words';
import '../taxes.css';

export function Component() {
  const t = useT();
  const { form } = useParams();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const { month, last, setMonth } = useFiscalMonth();
  const q = useTax(taxDefs.month(ws, month ?? last), month !== undefined);
  const header = (
    <PageHeader
      className="tx-formhead"
      title={isForm(form) ? words.name({ key: form }) : t('taxes.title')}
      {...(month === undefined ? {} : { lead: <BackToMonth month={month} />, tools: <MonthStepper label={monthText(month)} onStep={(by) => setMonth(shiftMonth(month, by))} nextDisabled={month >= last} /> })}
    />
  );
  if (!isForm(form)) return <div className="tx">{header}<EmptyState message={t('taxes.form.unknown')} /></div>;
  if (q.isError) return <div className="tx">{header}<Failed retry={() => void q.refetch()} /></div>;
  if (q.data === undefined) return <div className="tx">{header}<Skeleton rows={6} /></div>;
  const since = q.data.profile?.since;
  return (
    <div className="tx" data-loading={q.isPlaceholderData || undefined}>
      {header}
      {since !== undefined && q.data.month < since ? (
        <Before since={since} onGo={() => setMonth(since)} />
      ) : (
        <>
          <ClosedNote m={q.data} />
          <Sheet key={form} form={form} m={q.data} o={q.data.obligations.find((x) => x.key === form)} />
        </>
      )}
    </div>
  );
}

function Sheet({ form, m, o }: { form: FormId; m: FiscalMonth; o: MonthObligation | undefined }) {
  const t = useT();
  const exempt = m.exemptions.find((e) => e.key === form);
  if (o === undefined && exempt !== undefined) return <EmptyState message={t(`taxes.exempt.${exempt.reason}`)} />;
  return (
    <div className="tx-form">
      <Steps form={form} m={m} o={o} />
      <article className="tx-doc">
        <Head form={form} month={m.month} profile={m.profile} />
        {isFileForm(form) ? <Lines form={form} month={m.month} /> : <Boxes form={form} m={m} />}
      </article>
      {form === '607' ? <Consumers month={m.month} /> : null}
      {form === 'it1' ? <Bridge m={m} /> : null}
    </div>
  );
}

/** El membrete: de quién es, de qué mes y qué formulario. */
function Head({ form, month, profile }: { form: ObligationKey; month: string; profile: StoredFiscalProfile | null }) {
  const t = useT();
  return (
    <header className="tx-doc__head">
      <h2>{t(`taxes.doc.${form}`)}</h2>
      <p>
        {profile === null || profile.legalName === '' ? null : <span>{profile.legalName}</span>}
        <span className="num">{profile?.taxId == null ? t('taxes.settings.none') : formatTaxId(profile.taxId)}</span>
        <span className="tx-cap">{monthText(month)}</span>
      </p>
    </header>
  );
}
