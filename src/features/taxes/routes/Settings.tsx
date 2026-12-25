// /e/:ws/ajustes/impuestos: quién declara y cómo. Cada dato se guarda solo, y «no sé» es una respuesta.
import { useEffect, useRef, useState } from 'react';
import { FileStack, Tags } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { AutoText, ChoiceRow, ControlRow, SettingGroup, SettingsPage } from '../../../app/settings';
import { formatTaxId, guessTaxId, type FiscalProfileInput, type Minor, type ProfileQuestion, type StoredFiscalProfile } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { Button, EmptyState, Field, FieldGroup, ListItem, Select, Skeleton } from '../../../ui';
import { useToday } from '../../../app/state/day';
import { Failed } from '../components/bits';
import { taxDefs, useTax } from '../data';
import { sinceClosed, sinceMonths, typeOf, typeRows } from '../model';
import { monthText } from '../words';
import '../taxes.css';

type Save = (input: FiscalProfileInput) => Promise<boolean>;

export function Component() {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const go = useGo();
  const today = useToday();
  const act = useReversible();
  const q = useTax(taxDefs.profile(ws));
  const p = q.data;
  const closedThrough = useCuadraQuery(queryDefs.closing(ws)).data?.closing?.throughDate ?? null;
  const save: Save = (input) => {
    const toast: { key: string; params?: { date: string } } = { key: 'taxes.toast.profile' };
    return act(async () => {
      const before = Object.fromEntries((Object.keys(input) as Array<keyof FiscalProfileInput>).map((k) => [k, wasOf(p ?? null, k)])) as FiscalProfileInput;
      const { value } = await cuadra.fiscal.saveProfile(ws, input);
      // Con meses cerrados, lo nuevo empieza después: se dice, porque el mes que se mire puede no haber cambiado.
      if (value.from !== null && value.from !== (p?.from ?? null)) Object.assign(toast, { key: 'taxes.toast.profileFrom', params: { date: formatShortDate(value.from, today) } });
      return () => cuadra.fiscal.saveProfile(ws, before);
    }, toast);
  };
  return (
    <SettingsPage section="taxes">
      {q.isError ? <Failed retry={() => void q.refetch()} /> : p === undefined ? <Skeleton rows={6} /> : p === null ? (
        <EmptyState message={t('taxes.settings.empty')} action={<Button variant="filled" onClick={() => go(resolveTo('workspace', 'impuestos', ws))}>{t('taxes.settings.start')}</Button>} />
      ) : (
        <Profile p={p} save={save} closedThrough={closedThrough} />
      )}
      <Lists />
    </SettingsPage>
  );
}

/** Lo que había, tal como se vuelve a guardar. */
function wasOf(p: StoredFiscalProfile | null, k: keyof FiscalProfileInput): unknown {
  if (p === null) return null;
  if (p.unknown?.includes(k as ProfileQuestion) === true) return 'unknown';
  return p[k] ?? null;
}

function Profile({ p, save, closedThrough }: { p: StoredFiscalProfile; save: Save; closedThrough: string | null }) {
  const t = useT();
  const today = useToday();
  const go = useGo();
  const ws = useWorkspaceId();
  // Uno cuyo último dígito no cuadra se avisa una vez y, si se insiste, se guarda: hay documentos así.
  const warned = useRef('');
  // Con el primer mes declarado ya cerrado, ni él ni el saldo con el que se empezó se cambian: se dice antes de tocarlos.
  const lock = sinceClosed(p.since, closedThrough) ? { lock: t('taxes.settings.sinceClosed', { month: monthText(p.since!) }) } : {};
  const unsure = (k: ProfileQuestion) => p.unknown?.includes(k) === true;
  const options = <V extends string>(name: string, values: readonly V[]) => [...values, 'unknown' as const].map((v) => ({ value: v, label: t(`${name}.${v}`) }));
  const pick = <K extends ProfileQuestion>(k: K, title: string, name: string, values: readonly string[]) => (
    <ChoiceRow title={t(title)} options={options(name, values)} value={unsure(k) ? 'unknown' : p[k] == null ? undefined : String(p[k])} onChange={(v) => void save({ [k]: v } as FiscalProfileInput)} />
  );
  // Cinco respuestas largas no caben en una fila del teléfono: van en su lista.
  const long = (k: ProfileQuestion, title: string, name: string, values: readonly string[]) => (
    <ControlRow title={t(title)} className="tx-long">
      <Select aria-label={t(title)} options={options(name, values)} value={unsure(k) ? 'unknown' : p[k] == null ? '' : String(p[k])} onChange={(v) => void save({ [k]: v } as FiscalProfileInput)} />
    </ControlRow>
  );
  const bool = (k: 'hasEmployees' | 'paysAbroad' | 'vatPayer' | 'soleProprietor' | 'commercialActivity', fallback: boolean) => (
    <ChoiceRow title={t(`taxes.profile.${k}`)} options={options('taxes.yes', ['yes', 'no'])} value={unsure(k) ? 'unknown' : (p[k] ?? fallback) ? 'yes' : 'no'} onChange={(v) => void save({ [k]: v === 'unknown' ? 'unknown' : v === 'yes' })} />
  );
  const company = p.person === 'company';
  const rst = p.regime === 'rst_income' || p.regime === 'rst_purchases';
  return (
    <>
      <FieldGroup>
        <AutoText
          label={t('taxes.profile.taxId')}
          value={p.taxId === null ? '' : formatTaxId(p.taxId)}
          format="taxId"
          className="num"
          check={(v) => {
            if (v === '') return null;
            const id = guessTaxId(v);
            if (id === null) return t('contacts.taxId.length');
            if (id.problem !== 'digit' || warned.current === id.value) return null;
            warned.current = id.value;
            return t('contacts.taxId.digitField');
          }}
          onSave={(v) => {
            const id = guessTaxId(v);
            return save({ taxId: id === null ? null : { kind: id.kind, value: id.value } });
          }}
        />
        <AutoText label={t('taxes.profile.name')} value={p.legalName} maxLength={120} onSave={(legalName) => save({ legalName })} />
      </FieldGroup>
      <SettingGroup title={t('taxes.settings.declare')}>
        {pick('person', 'taxes.profile.person', 'taxes.person', ['natural', 'company'])}
        {long('regime', 'taxes.profile.regime', 'taxes.regime', ['ordinary', 'rst_income', 'rst_purchases', 'none'])}
        {company || p.soleProprietor === true ? pick('size', 'taxes.profile.size', 'taxes.size', ['micro', 'small', 'medium', 'large']) : null}
        {company ? null : bool('soleProprietor', false)}
        {company || rst ? null : bool('commercialActivity', false)}
      </SettingGroup>
      <SettingGroup title={t('taxes.settings.how')}>
        {bool('hasEmployees', false)}
        {rst ? null : long('billing', 'taxes.profile.billing', 'taxes.billing', ['none', 'paper', 'electronic', 'mixed'])}
        {rst ? null : bool('vatPayer', true)}
        {bool('paysAbroad', false)}
        {rst ? null : <ChoiceRow title={t('taxes.profile.sells')} options={(['goods', 'services', 'both'] as const).map((v) => ({ value: v, label: t(`taxes.sells.${v}`) }))} value={p.sells ?? 'goods'} onChange={(sells) => void save({ sells })} />}
        {company ? long('fiscalYearEnd', 'taxes.profile.yearEnd', 'taxes.yearEnd', ['12-31', '03-31', '06-30', '09-30']) : null}
      </SettingGroup>
      <FieldGroup title={t('taxes.settings.since')}>
        <Field label={t('taxes.profile.since')} {...lock} {...(rst ? {} : { half: 'wide' as const })}>
          <Select
            value={p.since ?? ''}
            placeholder={t('taxes.profile.since.none')}
            options={sinceMonths(today.slice(0, 7), p.since ?? null).map((m) => ({ value: m, label: monthText(m) }))}
            onChange={(v) => void save({ since: v === '' ? null : v })}
          />
        </Field>
        {rst ? null : <Credit p={p} save={save} locked={'lock' in lock} />}
      </FieldGroup>
      {'lock' in lock ? <Button variant="secondary" className="tx-closings" onClick={() => go(resolveTo('workspace', 'cierres', ws))}>{t('taxes.voucher.closings')}</Button> : null}
    </>
  );
}

/** El saldo a favor del ITBIS que ya traía. */
function Credit({ p, save, locked }: { p: StoredFiscalProfile; save: Save; locked: boolean }) {
  const t = useT();
  const kept = p.openingCreditMinor ?? null;
  const [draft, setDraft] = useState<{ minor: Minor | null; ok: boolean }>({ minor: kept, ok: true });
  const writing = useRef(false);
  useEffect(() => {
    if (!writing.current) setDraft({ minor: kept, ok: true });
  }, [kept]);
  return (
    <Field label={t('taxes.profile.credit')} half="wide" {...(locked ? { lock: t('taxes.settings.sinceClosed.credit') } : {})} {...(draft.ok ? {} : { error: t('taxes.file.bad.credit') })}>
      <MoneyInput
        value={draft.minor ?? (locked ? 0 : null)}
        onChange={(minor, ok) => { writing.current = true; setDraft({ minor, ok }); }}
        onBlur={() => {
          writing.current = false;
          if (draft.ok && draft.minor !== kept && (draft.minor ?? 0) >= 0) void save({ openingCreditMinor: draft.minor });
        }}
      />
    </Field>
  );
}

function Lists() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const categories = useTax(taxDefs.categories(ws)).data;
  const sequences = useTax(taxDefs.sequences(ws)).data;
  const without = typeRows(categories ?? []).filter(({ c, side }) => typeOf(c, side) === null).length;
  const active = (sequences ?? []).filter((s) => s.state === 'active').length;
  const row = (path: string) => {
    const to = resolveTo('workspace', `ajustes/impuestos/${path}`, ws);
    return { href: hrefOf(to), onOpen: () => go(to), chevron: true };
  };
  return (
    <SettingGroup title={t('taxes.settings.lists')}>
      <ListItem icon={Tags} title={t('taxes.types.title')} {...(categories === undefined ? {} : { trailing: t(without === 0 ? 'taxes.types.allSet' : 'taxes.types.without', { n: without }) })} {...row('tipos')} />
      <ListItem icon={FileStack} title={t('taxes.seq.title')} {...(sequences === undefined ? {} : { trailing: t('taxes.seq.active', { n: active }) })} {...row('comprobantes')} />
    </SettingGroup>
  );
}
