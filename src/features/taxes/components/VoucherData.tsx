// Lo que dice el papel y no se sabe solo con el monto: a qué casilla va lo retenido, lo del pago al exterior y lo que la
// tarjeta se quedó. Los mismos campos sirven en «Por arreglar» y en los datos del comprobante de un movimiento.
import { useMemo, useState } from 'react';
import { abroadConcept, countryNumeric, COUNTRY_CODES, SERVICE_DETAILS, type AbroadConcept, type ContactDetail, type VoucherExtra } from '../../../core';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { Field, FieldGroup, Input, Segmented, Select } from '../../../ui';
import type { ForeignInput } from '../actions';

/** Las casillas en que puede caer un ITBIS retenido entero, según quién lo facturó. La del comprobante de compras sale sola. */
const boxesFor = (kind: string | null): readonly string[] => (kind === 'cedula' ? ['39', '44'] : kind === 'rnc' ? ['42', '40', '44'] : ['39', '40', '42', '44']);

export function BoxField({ kind, value, onChange, error }: { kind: string | null; value: string; onChange: (box: string) => void; error?: boolean }) {
  const t = useT();
  return (
    <Field label={t('taxes.boxOf')} {...(error === true ? { error: t('taxes.boxOf.pick') } : {})}>
      <Select value={value} onChange={onChange} options={boxesFor(kind).map((box) => ({ value: box, label: t(`taxes.boxOf.${box}`) }))} placeholder={t('taxes.boxOf.pick')} />
    </Field>
  );
}

type Foreign = NonNullable<VoucherExtra['foreign']>;
export interface ForeignEntry {
  value: Foreign;
  set: (patch: Partial<Foreign>) => void;
  taxId: string;
  setTaxId: (text: string) => void;
  /** Lo que se guarda, o `null` si falta algo. */
  input: ForeignInput | null;
}

/** El concepto del IR-17, si ya se sabe: lo contestado o, por el detalle del 609, las regalías. Lo demás se pregunta. */
const conceptOf = (v: Foreign): AbroadConcept | '' => v.concept ?? (abroadConcept(v) === 'royalties' ? 'royalties' : '');

export function useForeign(foreign: VoucherExtra['foreign'], contact: ContactDetail | null, /** Se le retuvo ISR. */ withheld: boolean): ForeignEntry {
  const [value, setValue] = useState<Foreign>(() => ({ country: '', serviceDetail: null, related: false, person: 'company', ...foreign }));
  const [taxId, setTaxId] = useState(contact?.taxId?.value ?? '');
  const text = taxId.trim();
  const missing = value.country === '' || value.serviceDetail === null || (contact !== null && text === '') || (withheld && conceptOf(value) === '');
  return {
    value,
    set: (patch) => setValue((v) => ({ ...v, ...patch })),
    taxId,
    setTaxId,
    input: missing ? null : { foreign: value, taxId: contact === null || text === (contact.taxId?.value ?? '') ? null : { contactId: contact.id, value: text } },
  };
}

/** Lo que pide el 609 y, si se le retuvo, a qué casilla del IR-17 va. */
export function ForeignFields({ entry, contact, withheld, tried }: { entry: ForeignEntry; contact: ContactDetail | null; /** Se le retuvo ISR. */ withheld: boolean; tried: boolean }) {
  const t = useT();
  const countries = useMemo(() => {
    const names = new Intl.DisplayNames([getLocale()], { type: 'region' });
    return COUNTRY_CODES.filter((c) => c !== 'DO')
      .map((c) => ({ value: countryNumeric(c)!, label: names.of(c) ?? c }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, []);
  const services = useMemo(() => [...SERVICE_DETAILS].map((n) => ({ value: String(n), label: t(`taxes.service.${n}`) })), [t]);
  const { value, set } = entry;
  const concept = conceptOf(value);
  return (
    <FieldGroup>
      <Field label={t('taxes.foreign.country')} {...(tried && value.country === '' ? { error: t('taxes.foreign.bad.country') } : {})}>
        <Select value={value.country} onChange={(country) => set({ country })} options={countries} placeholder={t('taxes.foreign.pickCountry')} />
      </Field>
      <Field label={t('taxes.foreign.service')} {...(tried && value.serviceDetail === null ? { error: t('taxes.foreign.bad.service') } : {})}>
        <Select value={value.serviceDetail === null ? '' : String(value.serviceDetail)} onChange={(v) => set({ serviceDetail: Number(v) })} options={services} placeholder={t('taxes.foreign.pickService')} />
      </Field>
      {contact === null ? null : (
        <Field label={t('taxes.foreign.taxId', { name: contact.name })} {...(tried && entry.taxId.trim() === '' ? { error: t('taxes.foreign.bad.taxId') } : {})}>
          <Input value={entry.taxId} onChange={(e) => entry.setTaxId(e.currentTarget.value)} autoComplete="off" spellCheck={false} maxLength={50} className="num" />
        </Field>
      )}
      <Field label={t('taxes.foreign.person')}>
        <Segmented label={t('taxes.foreign.person')} fullWidth value={value.person ?? 'company'} onChange={(person) => set({ person })} options={(['company', 'natural'] as const).map((v) => ({ value: v, label: t(`taxes.person.${v}`) }))} />
      </Field>
      <Field label={t('taxes.foreign.related')}>
        <Segmented label={t('taxes.foreign.related')} fullWidth value={value.related ? 'yes' : 'no'} onChange={(v) => set({ related: v === 'yes' })} options={(['yes', 'no'] as const).map((v) => ({ value: v, label: t(`taxes.yes.${v}`) }))} />
      </Field>
      {withheld ? (
        <Field label={t('taxes.foreign.concept')} {...(tried && concept === '' ? { error: t('taxes.foreign.bad.concept') } : {})}>
          <Select value={concept} onChange={(v) => set({ concept: v as AbroadConcept })} options={(['other', 'royalties', 'digital'] as const).map((v) => ({ value: v, label: t(`taxes.foreign.concept.${v}`) }))} placeholder={t('taxes.foreign.pickConcept')} />
        </Field>
      ) : null}
    </FieldGroup>
  );
}
