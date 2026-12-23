// ajustes/documentos: lo que llevan los papeles del negocio (logotipo, RNC, cómo pagar) y por qué número empiezan.
import { useMemo, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useCurrency } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { prepareLogo } from '../../../app/paper/images';
import { PaperView } from '../../../app/paper/PaperView';
import { AutoText, ControlRow, SettingGroup, SettingsPage, useSettingsSpace, useSpaceSetting } from '../../../app/settings';
import { useToday } from '../../../app/state/day';
import { formatTaxId, guessTaxId, paperOf, type Id, type InvoiceIssuerSettings, type InvoiceKind } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Field, Input, Skeleton } from '../../../ui';
import { invoicePaper } from '../paper/invoicePaper';
import { pushToast, usePaperWords } from '../use';
import '../people.css';

export function Component() {
  const ws = useSettingsSpace()?.id;
  return (
    <SettingsPage section="documents" wide>
      {ws === undefined ? <Skeleton rows={6} /> : <Panel ws={ws} />}
    </SettingsPage>
  );
}

const KINDS = ['invoice', 'quote', 'credit_note'] as const satisfies readonly InvoiceKind[];
const NO_TAXES = new Map();

function Panel({ ws }: { ws: Id }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const words = usePaperWords();
  const [typed, save] = useSpaceSetting(ws, 'invoices.issuer');
  const next = useCuadraQuery({ ...queryDefs.invoiceDefaults(ws, { kind: 'invoice', date: today }), keepPrevious: true }).data;
  const issuer = next?.issuer;
  const paper = useMemo(
    () => (issuer === undefined || next === undefined ? null : invoicePaper(paperOf({ id: 'muestra', kind: 'invoice', number: next.nextNumber, state: 'open', issueDate: next.issueDate, dueDate: next.dueDate, issuer, contact: null, currency, lines: [], taxes: NO_TAXES, fiscalNumber: null, notes: '', original: null }), words)),
    [issuer, next, currency, words],
  );
  if (typed === undefined || issuer === undefined) return <Skeleton rows={6} />;

  const put = (key: keyof InvoiceIssuerSettings) => (value: string) => save({ ...typed, [key]: value }, { key: 'invoices.settings.saved' });
  // Lo que dice el perfil fiscal manda: se enseña y se cambia allí.
  const fiscal = (key: 'legalName' | 'taxId') => issuer[key] !== typed[key];
  const doc = guessTaxId(issuer.taxId);
  const taxId = doc === null ? issuer.taxId : formatTaxId(doc);
  return (
    <div className="ppl-docs">
      <div className="ppl-docs__form">
        <SettingGroup><Logo ws={ws} src={issuer.logoDataUrl} /></SettingGroup>
        <div className="ppl-form">
          {fiscal('legalName') ? (
            <Field label={t('contacts.legalName')} help={t('invoices.settings.fromFiscal')}><Input value={issuer.legalName} readOnly /></Field>
          ) : (
            <AutoText label={t('contacts.legalName')} value={typed.legalName} maxLength={200} autoComplete="organization" onSave={put('legalName')} />
          )}
          {fiscal('taxId') ? (
            <Field label={t('contacts.taxId')} help={t('invoices.settings.fromFiscal')}><Input value={taxId} readOnly /></Field>
          ) : (
            <AutoText
              label={t('contacts.taxId')} value={taxId} maxLength={20} inputMode="numeric"
              check={(v) => (v === '' || guessTaxId(v) !== null ? null : t('contacts.taxId.length'))}
              onSave={(v) => put('taxId')(guessTaxId(v)?.value ?? v)}
            />
          )}
          <AutoText label={t('contacts.address')} value={typed.address} maxLength={300} autoComplete="street-address" onSave={put('address')} />
          <div className="ppl-two">
            <AutoText label={t('contacts.phone')} type="tel" value={typed.phone} maxLength={60} autoComplete="tel" onSave={put('phone')} />
            <AutoText label={t('contacts.email')} type="email" value={typed.email} maxLength={120} autoComplete="email" onSave={put('email')} />
          </div>
          <AutoText label={t('invoices.settings.footer')} help={t('invoices.settings.footer.help')} value={typed.footer} maxLength={1000} onSave={put('footer')} />
          <StartNumbers ws={ws} />
        </div>
      </div>
      {paper === null ? null : <PaperView paper={paper} label={t('invoices.settings.preview')} />}
    </div>
  );
}

function Logo({ ws, src }: { ws: Id; src: string | null }) {
  const t = useT();
  const cuadra = useCuadra();
  const reversible = useReversible();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const set = (logoDataUrl: string | null) =>
    reversible(
      async () => {
        await cuadra.workspaces.update(ws, { logoDataUrl });
        return () => cuadra.workspaces.update(ws, { logoDataUrl: src });
      },
      { key: logoDataUrl === null ? 'invoices.settings.logoGone' : 'invoices.settings.logoSaved' },
    );
  const pick = async (chosen: File | undefined) => {
    if (chosen === undefined) return;
    setBusy(true);
    try {
      await set(await prepareLogo(chosen));
    } catch {
      pushToast({ message: 'invoices.settings.logo.bad', tone: 'warn' });
    }
    setBusy(false);
  };
  return (
    <ControlRow title={t('invoices.settings.logo')}>
      {src === null ? null : <img className="ppl-logo" src={src} alt="" />}
      <Button size="sm" loading={busy} {...(src === null ? { icon: ImagePlus } : {})} onClick={() => file.current?.click()}>{t(src === null ? 'invoices.settings.logo.put' : 'invoices.settings.logo.change')}</Button>
      {src === null ? null : <Button size="sm" variant="ghost" onClick={() => void set(null)}>{t('invoices.settings.logo.drop')}</Button>}
      <input ref={file} type="file" accept="image/*" hidden aria-label={t('invoices.settings.logo')} onChange={(e) => { void pick(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
    </ControlRow>
  );
}

/** Por qué número se empieza, para quien viene de un talonario. Con uno emitido, sigue de ese y ya no se elige. */
function StartNumbers({ ws }: { ws: Id }) {
  const t = useT();
  const today = useToday();
  const [start, save] = useSpaceSetting(ws, 'invoices.start');
  const next = {
    invoice: useCuadraQuery(queryDefs.invoiceDefaults(ws, { kind: 'invoice', date: today })).data?.nextNumber,
    quote: useCuadraQuery(queryDefs.invoiceDefaults(ws, { kind: 'quote', date: today })).data?.nextNumber,
    credit_note: useCuadraQuery(queryDefs.invoiceDefaults(ws, { kind: 'credit_note', date: today })).data?.nextNumber,
  };
  if (start === undefined) return null;
  const free = KINDS.filter((k) => next[k] === (start[k] ?? 1));
  if (free.length === 0) return null;
  return (
    <fieldset className="ppl-start">
      <legend>{t('invoices.settings.start')}</legend>
      {free.map((k) => (
        <AutoText
          key={k} label={t(`invoices.settings.start.${k}`)} className="num" inputMode="numeric" maxLength={9} value={String(start[k] ?? 1)}
          check={(v) => (/^[1-9]\d{0,8}$/.test(v) ? null : t('invoices.settings.start.bad'))}
          onSave={(v) => save({ ...start, [k]: Number(v) }, { key: 'invoices.settings.saved' })}
        />
      ))}
    </fieldset>
  );
}
