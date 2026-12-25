// Una persona nueva: con el nombre basta. Lo demás se completa después en su ficha, en el sitio.
import { useRef, useState, type FormEvent } from 'react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useSheet } from '../../../app/registry/sheet';
import { DomainError, type Id } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Field, FieldGroup, Input, SheetSave } from '../../../ui';
import { usePlace } from '../use';
import '../people.css';

type Wrong = { field: 'name' | 'taxId'; text: string; other: Id | null };

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const { go } = usePlace();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [taxId, setTaxId] = useState('');
  const [wrong, setWrong] = useState<Wrong | null>(null);
  /** El documento cuyo último dígito no cuadra y ya se avisó: hay documentos reales así, y a la segunda se guarda. Sin
   *  guiones, porque el campo los pone solo al salir de él. */
  const warned = useRef<string | null>(null);
  const bare = taxId.replace(/[\s.-]/g, '');
  const nameField = useRef<HTMLInputElement>(null);
  const taxField = useRef<HTMLInputElement>(null);
  const create = useCuadraMutation(
    (c) => c.contacts.create({ workspaceId: ws, name: name.trim(), phone: phone.trim(), ...(taxId.trim() === '' ? {} : { taxId: taxId.trim() }) }, { acceptTaxId: warned.current === bare }),
    { successToast: (c) => ({ key: 'contacts.toast.created', params: { name: c.name } }), errorToast: false },
  );
  const edit = (set: (v: string) => void) => (e: { currentTarget: { value: string } }) => {
    set(e.currentTarget.value);
    setWrong(null);
    sheet.setDirty(true);
  };
  const fail = (w: Wrong) => {
    setWrong(w);
    (w.field === 'name' ? nameField : taxField).current?.focus();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() === '') return fail({ field: 'name', text: t('contacts.name.missing'), other: null });
    create.mutate(undefined, {
      onSuccess: (r) => {
        sheet.setDirty(false);
        go(`personas/${r.value.id}`, true);
      },
      onError: (error) => {
        const code = error instanceof DomainError ? error.code : null;
        const reason = error instanceof DomainError ? error.details?.reason : undefined;
        const other = error instanceof DomainError && typeof error.details?.contactId === 'string' ? error.details.contactId : null;
        if (code === 'tax_id_invalid' && reason === 'digit') warned.current = bare;
        fail({ field: code === 'tax_id_invalid' || reason === 'same_tax_id' ? 'taxId' : 'name', text: warned.current === bare && code === 'tax_id_invalid' && reason === 'digit' ? t('contacts.taxId.digit', { button: t('contacts.create') }) : errorMessage(error, t), other });
      },
    });
  };
  const said = (field: Wrong['field']) =>
    wrong?.field !== field
      ? {}
      : { error: wrong.other === null ? wrong.text : <>{wrong.text} <a href={hrefOf(hrefFor({ type: 'contact', id: wrong.other }, ws))}>{t('contacts.seeThem')}</a></> };
  return (
    <form className="ppl-form" noValidate onSubmit={submit}>
      <FieldGroup>
        <Field lead label={t('contacts.name')} {...said('name')}>
          <Input ref={nameField} value={name} maxLength={80} autoFocus autoComplete="off" onChange={edit(setName)} />
        </Field>
        <Field label={t('contacts.phone')} half="wide">
          <Input type="tel" value={phone} maxLength={40} autoComplete="off" onChange={edit(setPhone)} />
        </Field>
        <Field label={t('contacts.taxId')} half="wide" {...said('taxId')}>
          <Input ref={taxField} format="taxId" value={taxId} maxLength={40} onChange={edit(setTaxId)} />
        </Field>
      </FieldGroup>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={create.isPending}>{t('contacts.create')}</Button>
      </SheetSave>
    </form>
  );
}
