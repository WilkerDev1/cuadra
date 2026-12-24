// /e/:ws/impuestos/datos?como=company (hoja): lo mínimo para saber qué toca. Se ve cambiar mientras se contesta.
import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { guessTaxId, shiftMonth, type FiscalProfileInput } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, ButtonGroup, Field, FieldGroup, Input, Select, SheetSave, Skeleton } from '../../../ui';
import { focusBad } from '../components/bits';
import { taxDefs, useCurrent, useFiscalMonth, useTax } from '../data';
import { isWho, sinceMonths, startOf } from '../model';
import { monthText, useTaxWords } from '../words';
import '../taxes.css';

type Answer = Pick<FiscalProfileInput, 'person' | 'regime' | 'hasEmployees' | 'billing'>;

/** Con datos ya puestos aquí no se vuelve a empezar, que pisaría lo que se sabe: se va a sus ajustes. */
export function Component() {
  const ws = useWorkspaceId();
  const go = useGo();
  const stored = useCurrent(useTax(taxDefs.profile(ws)), ws);
  // Se decide al entrar: guardar desde aquí también los pone.
  const [had, setHad] = useState<boolean | null>(null);
  if (had === null && stored !== undefined) setHad(stored !== null);
  useEffect(() => {
    if (had === true) go(resolveTo('workspace', 'ajustes/impuestos', ws), { replace: true });
  }, [had, go, ws]);
  return had === false ? <NewProfile /> : <Skeleton rows={4} />;
}

function NewProfile() {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const { month } = useFiscalMonth();
  const [search] = useSearchParams();
  const asked = search.get('como');
  const who = isWho(asked) ? asked : 'unsure';
  const { setTitle } = sheet;
  useEffect(() => setTitle(t(`taxes.start.${who}`)), [setTitle, t, who]);
  const [taxId, setTaxId] = useState('');
  const [legalName, setLegalName] = useState('');
  // Sin tocar es lo mismo que «no sé»: se guarda como pregunta pendiente y nada de lo que dependa de ello va seguro.
  const [answers, setAnswers] = useState<Answer>({ hasEmployees: 'unknown', ...(who === 'rst' ? { regime: 'unknown' as const } : { billing: 'unknown' as const }) });
  const [error, setError] = useState<string | null>(null);
  // Sin preguntarlo, un espacio recién abierto sale con todo lo de antes vencido. Se propone el que se está presentando:
  // el pasado durante la primera quincena y este después.
  const today = useToday();
  const now = today.slice(0, 7);
  const [chosen, setChosen] = useState<string | null>(null);
  const since = chosen ?? (Number(today.slice(8)) <= 15 ? shiftMonth(now, -1) : now);
  const answer = (patch: Answer) => {
    setAnswers((a) => ({ ...a, ...patch }));
    sheet.setDirty(true);
  };
  const id = taxId.trim() === '' ? null : guessTaxId(taxId);
  const base = startOf(who);
  // En el RST sin saber cuál, se enseña el de ingresos, que es el de quien da servicios.
  const input: FiscalProfileInput = { ...base, ...answers, ...(who === 'rst' && answers.regime === 'unknown' ? { regime: 'rst_income' as const } : {}), since };
  // Sin las tasas no hay ITBIS que marcar al anotar, y el mes saldría en cero. Solo crea las que falten.
  const save = useCuadraMutation(async (c, i: FiscalProfileInput) => {
    await c.taxes.enable(ws);
    return c.fiscal.saveProfile(ws, i);
  }, { errorToast: false });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    focusBad(e.currentTarget);
    if (taxId.trim() !== '' && id === null) return setError(t('contacts.taxId.length'));
    if (id?.problem === 'digit' && error === null) return setError(t('contacts.taxId.digit'));
    save.mutate({ ...input, ...(id === null ? {} : { taxId: { kind: id.kind, value: id.value } }), ...(legalName.trim() === '' ? {} : { legalName: legalName.trim() }) }, {
      onSuccess: () => {
        sheet.setDirty(false);
        sheet.back();
      },
    });
  };
  const yes = (v: Answer['hasEmployees']) => (v === true ? 'yes' : v === false ? 'no' : 'unknown');
  return (
    <form className="tx-step" onSubmit={submit} noValidate>
      <FieldGroup>
        <Field label={t(who === 'company' ? 'taxes.profile.rnc' : who === 'natural' ? 'taxes.profile.cedula' : 'taxes.profile.taxId')} aside={t('upcoming.optional')} {...(error === null ? {} : { error })}>
          <Input format="taxId" value={taxId} onChange={(e) => { setTaxId(e.currentTarget.value); setError(null); sheet.setDirty(true); }} className="num" />
        </Field>
        <Field label={t('taxes.profile.name')} aside={t('upcoming.optional')}>
          <Input value={legalName} onChange={(e) => { setLegalName(e.currentTarget.value); sheet.setDirty(true); }} maxLength={120} autoComplete="organization" />
        </Field>
      </FieldGroup>
      <FieldGroup>
        {who === 'unsure' ? (
          <>
            <Ask label={t('taxes.profile.person')} value={answers.person ?? 'unknown'} options={['natural', 'company', 'unknown']} name="taxes.person" onChange={(v) => answer({ person: v })} />
            <Ask label={t('taxes.profile.regime')} value={answers.regime ?? 'unknown'} options={['ordinary', 'rst_income', 'unknown']} name="taxes.regime" onChange={(v) => answer({ regime: v })} />
          </>
        ) : null}
        {who === 'rst' ? <Ask label={t('taxes.profile.rst')} value={answers.regime ?? 'unknown'} options={['rst_income', 'rst_purchases', 'unknown']} name="taxes.rst" onChange={(v) => answer({ regime: v })} /> : null}
        <Ask label={t('taxes.profile.hasEmployees')} value={yes(answers.hasEmployees)} options={['yes', 'no', 'unknown']} name="taxes.yes" onChange={(v) => answer({ hasEmployees: v === 'unknown' ? 'unknown' : v === 'yes' })} />
        {who === 'rst' ? null : <Ask label={t('taxes.profile.billing')} value={(answers.billing ?? 'unknown') as string} options={['paper', 'electronic', 'none', 'unknown']} name="taxes.billing" onChange={(v) => answer({ billing: v as NonNullable<Answer['billing']> })} />}
      </FieldGroup>
      <FieldGroup>
        <Field label={t('taxes.profile.since')}>
          <Select value={since} onChange={(v) => { setChosen(v); sheet.setDirty(true); }} options={sinceMonths(now, since).map((m) => ({ value: m, label: monthText(m) }))} />
        </Field>
      </FieldGroup>
      {month === undefined ? null : <Outlook ws={ws} input={input} month={since > month ? since : month} />}
      {save.error === null ? null : <Banner tone="error">{errorMessage(save.error, t)}</Banner>}
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={save.isPending}>{t('taxes.profile.save')}</Button>
      </SheetSave>
    </form>
  );
}

function Ask<V extends string>({ label, value, options, name, onChange }: { label: string; value: V; options: readonly V[]; name: string; onChange: (v: V) => void }) {
  const t = useT();
  return (
    <Field label={label}>
      <ButtonGroup label={label} fullWidth value={value} onChange={onChange} options={options.map((v) => ({ value: v, label: t(`${name}.${v}`) }))} />
    </Field>
  );
}

/** Lo que tocaría con lo contestado hasta ahora. */
function Outlook({ ws, input, month }: { ws: string; input: FiscalProfileInput; month: string }) {
  const t = useT();
  const words = useTaxWords();
  const o = useTax(taxDefs.outlook(ws, input, month)).data;
  if (o === undefined) return null;
  const keys = [...new Set(o.obligations.map((x) => x.key))];
  const not = [...new Set(o.exemptions.map((x) => x.key))].filter((k) => !keys.includes(k));
  return (
    <section className="tx-outlook" aria-live="polite">
      <h3 className="t-title">{t(keys.length === 0 ? 'taxes.outlook.none' : 'taxes.outlook', { month: words.month(month), n: keys.length })}</h3>
      {keys.length === 0 ? null : <ul>{keys.map((k) => <li key={k}>{words.name({ key: k })}</li>)}</ul>}
      {not.length === 0 ? null : <p className="tx-note">{t('taxes.outlook.not', { list: not.map((k) => words.name({ key: k })).join(', ') })}</p>}
    </section>
  );
}
